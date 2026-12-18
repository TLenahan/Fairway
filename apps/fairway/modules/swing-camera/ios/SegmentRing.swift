import AVFoundation

/// The pre-roll: the camera's stream written into back-to-back segment files,
/// the newest few seconds kept, older ones deleted.
///
/// Why segments rather than frames in memory: 1080p at 240 fps is about 3 MB
/// a frame raw, so even three seconds would not fit. Encoded segments cost a
/// few MB a second. A new writer starts each segment, so every segment opens
/// on a keyframe and can be cut and joined without re-encoding.
///
/// No stalls at the switch: the next writer (and its encoder) is built on a
/// separate queue ahead of time, so a rotation on the capture queue is a swap.
///
/// Audio: microphone samples arrive a little behind video. A rotated-out
/// writer stays open ("retiring") until audio has caught up to its end, so
/// each segment's sound covers its whole picture.
///
/// Gaps: if frames stop (an interruption) the segment is closed at its last
/// frame and the next one starts at the next frame. Segments are therefore
/// contiguous unless something was really lost, and a save checks that.
///
/// Everything here runs on the capture queue (`queue`), including each
/// finished file's completion; the class is not thread-safe.
final class SegmentRing {
  struct Segment {
    let url: URL
    /// capture-clock time of the segment's first frame; file time 0
    let start: CMTime
    /// capture-clock time the segment's session ended at
    let end: CMTime
  }

  private final class Writer {
    let url: URL
    let writer: AVAssetWriter
    let video: AVAssetWriterInput
    let audio: AVAssetWriterInput?
    var start: CMTime = .invalid
    var end: CMTime = .invalid

    init(url: URL, writer: AVAssetWriter, video: AVAssetWriterInput, audio: AVAssetWriterInput?) {
      self.url = url
      self.writer = writer
      self.video = video
      self.audio = audio
    }
  }

  private let queue: DispatchQueue
  /// Builds writers off the capture queue: starting an HEVC encoder can take
  /// tens of milliseconds, several frames at 240 fps.
  private let builder = DispatchQueue(label: "golf.fairway.swing-camera.writers")
  private let directory: URL
  private let videoSettings: [String: Any]
  private let audioSettings: [String: Any]?
  private let transform: CGAffineTransform
  private let segmentDuration: CMTime
  private let keepDuration: CMTime
  private let frameDuration: CMTime
  /// a pause in frames this long is an interruption, not a few drops
  private let interruptionGap: CMTime
  /// how long a retiring writer waits for late audio before finishing anyway
  private let audioGrace = CMTime(value: 1, timescale: 4)

  private var current: Writer?
  private var retiring: Writer?
  private var next: Writer?
  private var building = false
  private(set) var segments: [Segment] = []
  /// Files a save is reading; pruning skips them until released.
  private var pinned = Set<URL>()
  private(set) var newestVideoTime: CMTime = .invalid
  /// frames the writer could not take (encoder behind)
  private(set) var writerDroppedFrames = 0
  /// Set by close(): a segment that finishes afterwards is deleted, not kept.
  private var closed = false

  init(
    queue: DispatchQueue,
    directory: URL,
    videoSettings: [String: Any],
    audioSettings: [String: Any]?,
    transform: CGAffineTransform,
    fps: Int,
    segmentSeconds: Double,
    keepSeconds: Double
  ) {
    self.queue = queue
    self.directory = directory
    self.videoSettings = videoSettings
    self.audioSettings = audioSettings
    self.transform = transform
    self.frameDuration = CMTime(value: 1, timescale: CMTimeScale(max(fps, 1)))
    self.interruptionGap = CMTimeMaximum(
      CMTime(value: 1, timescale: 10), CMTimeMultiply(frameDuration, multiplier: 10))
    self.segmentDuration = CMTime(seconds: segmentSeconds, preferredTimescale: 600)
    self.keepDuration = CMTime(seconds: keepSeconds, preferredTimescale: 600)
  }

  /// Starts building the first writer. Call on the capture queue.
  func prime() { prepareNext() }

  func appendVideo(_ sample: CMSampleBuffer) {
    let time = CMSampleBufferGetPresentationTimeStamp(sample)
    if let writer = current {
      // Frames stopped for a while (an interruption): end the segment at its
      // last frame so the gap is a gap, not a frozen frame. A few dropped
      // frames are not this; they stay inside the segment at their times.
      let gapped =
        newestVideoTime.isValid && CMTimeSubtract(time, newestVideoTime) > interruptionGap
      if gapped {
        // No writer ready: drop frames until one is, so the gap stays real.
        guard rotate(endingAt: CMTimeAdd(newestVideoTime, frameDuration), startingAt: time) else {
          return
        }
      } else if CMTimeSubtract(time, writer.start) >= segmentDuration {
        rotate(endingAt: time, startingAt: time)
      }
    } else if let writer = takeNext() {
      begin(writer, at: time)
    }
    guard let writer = current else { return }
    if writer.video.isReadyForMoreMediaData {
      writer.video.append(sample)
    } else {
      writerDroppedFrames += 1
    }
    newestVideoTime = time
    if let old = retiring, CMTimeSubtract(time, old.end) > audioGrace {
      retire(old)
    }
  }

  func appendAudio(_ sample: CMSampleBuffer) {
    let time = CMSampleBufferGetPresentationTimeStamp(sample)
    let end = CMTimeAdd(time, CMSampleBufferGetDuration(sample))
    if let old = retiring, time < old.end {
      if time >= old.start, let audio = old.audio, audio.isReadyForMoreMediaData {
        audio.append(sample)
      }
      // A buffer straddling the join goes to both: each writer keeps only
      // its own session's part, so the new segment's sound starts with its
      // picture and the strike lands on the right frame (§12).
      if end <= old.end { return }
    } else if let old = retiring {
      // Audio has reached past the retiring segment's end: nothing more for it.
      retire(old)
    }
    guard let writer = current, let audio = writer.audio, end > writer.start,
      audio.isReadyForMoreMediaData
    else { return }
    audio.append(sample)
  }

  /// Stops writing and deletes every file, finished or not.
  func close() {
    closed = true
    for writer in [current, retiring, next].compactMap({ $0 }) {
      writer.writer.cancelWriting()
      try? FileManager.default.removeItem(at: writer.url)
    }
    current = nil
    retiring = nil
    next = nil
    for segment in segments {
      try? FileManager.default.removeItem(at: segment.url)
    }
    segments = []
    pinned = []
  }

  func pin(_ urls: [URL]) { pinned.formUnion(urls) }

  func release(_ urls: [URL]) {
    pinned.subtract(urls)
    prune()
  }

  private func takeNext() -> Writer? {
    let writer = next
    next = nil
    prepareNext()
    return writer
  }

  /// Builds the next writer off the capture queue and hands it back.
  private func prepareNext() {
    guard next == nil, !building, !closed else { return }
    building = true
    builder.async { [weak self] in
      guard let self else { return }
      let writer = self.makeWriter()
      self.queue.async {
        self.building = false
        if self.closed {
          if let writer {
            writer.writer.cancelWriting()
            try? FileManager.default.removeItem(at: writer.url)
          }
        } else {
          self.next = writer
          // Could not build one (disk full?): try again shortly, not in a spin.
          if writer == nil {
            self.queue.asyncAfter(deadline: .now() + 0.5) { self.prepareNext() }
          }
        }
      }
    }
  }

  private func begin(_ writer: Writer, at time: CMTime) {
    guard writer.writer.status == .writing else {
      try? FileManager.default.removeItem(at: writer.url)
      return
    }
    writer.writer.startSession(atSourceTime: time)
    writer.start = time
    current = writer
  }

  /// False when no writer is ready yet. For a timed switch the segment then
  /// simply runs long and the next frame tries again.
  @discardableResult
  private func rotate(endingAt end: CMTime, startingAt time: CMTime) -> Bool {
    guard let old = current else { return false }
    guard let fresh = takeNext() else { return false }
    if let previous = retiring { retire(previous) }
    old.end = end
    old.video.markAsFinished()
    current = nil
    if old.audio == nil {
      finish(old)
    } else {
      retiring = old
    }
    begin(fresh, at: time)
    return true
  }

  private func retire(_ old: Writer) {
    if retiring === old { retiring = nil }
    old.audio?.markAsFinished()
    finish(old)
  }

  private func finish(_ old: Writer) {
    guard old.writer.status == .writing else {
      try? FileManager.default.removeItem(at: old.url)
      return
    }
    let end = old.end
    old.writer.endSession(atSourceTime: end)
    old.writer.finishWriting { [weak self, queue] in
      queue.async {
        guard let self else {
          try? FileManager.default.removeItem(at: old.url)
          return
        }
        if old.writer.status == .completed && !self.closed {
          self.segments.append(Segment(url: old.url, start: old.start, end: end))
          self.segments.sort { $0.start < $1.start }
          self.prune()
        } else {
          try? FileManager.default.removeItem(at: old.url)
        }
      }
    }
  }

  private func prune() {
    guard newestVideoTime.isValid else { return }
    let cutoff = CMTimeSubtract(newestVideoTime, keepDuration)
    segments.removeAll { segment in
      guard segment.end < cutoff, !pinned.contains(segment.url) else { return false }
      try? FileManager.default.removeItem(at: segment.url)
      return true
    }
  }

  /// Runs on the builder queue; reads only immutable settings.
  private func makeWriter() -> Writer? {
    let url = directory.appendingPathComponent("\(UUID().uuidString).mp4")
    guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mp4) else { return nil }
    let video = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
    video.expectsMediaDataInRealTime = true
    video.transform = transform
    guard writer.canAdd(video) else { return nil }
    writer.add(video)
    var audio: AVAssetWriterInput?
    if let audioSettings {
      let input = AVAssetWriterInput(mediaType: .audio, outputSettings: audioSettings)
      input.expectsMediaDataInRealTime = true
      if writer.canAdd(input) {
        writer.add(input)
        audio = input
      }
    }
    guard writer.startWriting() else { return nil }
    return Writer(url: url, writer: writer, video: video, audio: audio)
  }
}
