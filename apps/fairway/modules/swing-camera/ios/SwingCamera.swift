import AVFoundation
import ExpoModulesCore

final class NoCameraException: Exception, @unchecked Sendable {
  override var reason: String { "This device has no back camera" }
}

final class CameraAccessException: Exception, @unchecked Sendable {
  override var reason: String { "Camera access is off. Turn it on in Settings › Fairway" }
}

final class CameraSetupException: GenericException<String>, @unchecked Sendable {
  override var reason: String { "The camera could not be set up: \(param)" }
}

final class NotFilmingException: Exception, @unchecked Sendable {
  override var reason: String { "The camera is not filming" }
}

final class WindowNotRecordedException: GenericException<String>, @unchecked Sendable {
  override var reason: String { "That stretch of video is not in the buffer: \(param)" }
}

final class ClipExportException: GenericException<String>, @unchecked Sendable {
  override var reason: String { "The clip could not be saved: \(param)" }
}

/// What the camera is filming at. The size is for the device held upright;
/// each saved clip carries its own, for the way the device was held then.
struct FilmingFormat {
  let fps: Int
  /// display size with the device upright
  let width: Int
  let height: Int
}

/// A clip cut from the buffer.
struct SavedClip {
  let url: URL
  /// wall-clock milliseconds (Unix epoch) of the clip's first frame
  let startMs: Double
  let durationMs: Double
  /// display size, the way the device was held
  let width: Int
  let height: Int
}

/// The phone's swing camera: one back-camera session filming at the highest
/// frame rate 1080p allows up to the asked one (240 fps for Fairway), feeding the
/// segment ring, plus the cut-and-join that turns a time window into a clip.
///
/// Times cross the JavaScript boundary as wall-clock milliseconds, because
/// that is what the hub request (once corrected for the hub's clock) gives.
/// Frames carry capture-clock times; `wallOffset` converts between them.
/// Health of the running camera, for the screen to show.
struct CameraHealth {
  /// frames the camera or the encoder dropped since filming started
  let droppedFrames: Int
  /// the system paused the camera (another app took it, the app went to the background)
  let interrupted: Bool
  /// the session failed and stopped; restart filming
  let error: String?
  /// nominal, fair, serious, critical or shutdown — heat
  let pressure: String
}

/// `@unchecked Sendable`: mutable state is touched only on `queue`, except
/// the session configuration, which start/stop own.
final class SwingCamera: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate,
  AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable
{
  static let shared = SwingCamera()

  let session = AVCaptureSession()
  private let queue = DispatchQueue(label: "golf.fairway.swing-camera", qos: .userInitiated)
  private let videoOutput = AVCaptureVideoDataOutput()
  private let audioOutput = AVCaptureAudioDataOutput()
  private var ring: SegmentRing?
  private var format: FilmingFormat?
  /// seconds to add to a capture-clock time to get Unix time; refreshed
  /// every few seconds on `queue` so a slewing wall clock is followed
  private var wallOffset: Double = 0
  private var wallOffsetAt: Double = 0
  private var clock: CMClock = CMClockGetHostTimeClock()
  private var cameraDroppedFrames = 0
  private var interrupted = false
  private var sessionError: String?
  private var device: AVCaptureDevice?
  private var observers: [NSObjectProtocol] = []
  private let directory = FileManager.default.temporaryDirectory
    .appendingPathComponent("swing-camera", isDirectory: true)
  private var exports: URL { directory.appendingPathComponent("exports", isDirectory: true) }
  /// Which way up the device is held. The app's screen stays portrait, but
  /// clips follow the device, so a phone or iPad turned on its side or upside
  /// down still films the golfer upright. iOS updates it on the main queue;
  /// `angle` is its copy for `queue`.
  private var rotation: AnyObject?
  private var angleWatch: NSKeyValueObservation?
  /// On `queue`: degrees the sensor's picture turns to be level.
  private var angle: CGFloat = 90
  /// the sensor's own (landscape) size
  private var sensorSize = CGSize(width: 1920, height: 1080)

  /// Follows the device's rotation into `angle`. Upright (90) when iOS
  /// cannot tell, such as before iOS 17. Called on the main queue.
  private func followRotation(of camera: AVCaptureDevice) {
    guard #available(iOS 17.0, *) else { return }
    let coordinator = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: nil)
    rotation = coordinator
    angleWatch = coordinator.observe(\.videoRotationAngleForHorizonLevelCapture, options: [.initial, .new]) {
      [weak self] coordinator, _ in
      let next = coordinator.videoRotationAngleForHorizonLevelCapture
      guard [0, 90, 180, 270].contains(next) else { return }
      self?.queue.async { self?.angle = next }
    }
  }

  /// The track transform that turns the sensor's picture by `angle`, kept
  /// inside the positive quadrant so every player draws it in place.
  private static func transform(_ angle: CGFloat, sensor: CGSize) -> CGAffineTransform {
    switch angle {
    case 0: return .identity
    case 180: return CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: sensor.width, ty: sensor.height)
    case 270: return CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: sensor.width)
    default: return CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: sensor.height, ty: 0)
    }
  }

  /// Starts filming, or returns the running format. Throws when there is no
  /// camera (the simulator) or no access.
  func start(maxFps: Int, segmentSeconds: Double, keepSeconds: Double) throws -> FilmingFormat {
    if session.isRunning, let format { return format }
    guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else {
      throw CameraAccessException()
    }
    guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
    else {
      throw NoCameraException()
    }
    let (chosen, fps) = Self.fastest1080p(camera, maxFps: maxFps)

    session.beginConfiguration()
    session.sessionPreset = .inputPriority
    do {
      let input = try AVCaptureDeviceInput(device: camera)
      guard session.canAddInput(input) else { throw CameraSetupException("camera input") }
      session.addInput(input)
    } catch let error as Exception {
      session.commitConfiguration()
      throw error
    } catch {
      session.commitConfiguration()
      throw CameraSetupException(error.localizedDescription)
    }
    // Sound is for finding the impact later (the strike is a sharp click);
    // without microphone access the clip is simply silent.
    if AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
      let mic = AVCaptureDevice.default(for: .audio),
      let micInput = try? AVCaptureDeviceInput(device: mic),
      session.canAddInput(micInput)
    {
      session.addInput(micInput)
    }
    do {
      try camera.lockForConfiguration()
      camera.activeFormat = chosen
      let frame = CMTime(value: 1, timescale: CMTimeScale(fps))
      camera.activeVideoMinFrameDuration = frame
      camera.activeVideoMaxFrameDuration = frame
      camera.unlockForConfiguration()
    } catch {
      session.commitConfiguration()
      throw CameraSetupException(error.localizedDescription)
    }
    videoOutput.alwaysDiscardsLateVideoFrames = false
    videoOutput.setSampleBufferDelegate(self, queue: queue)
    if session.canAddOutput(videoOutput) { session.addOutput(videoOutput) }
    audioOutput.setSampleBufferDelegate(self, queue: queue)
    if session.inputs.count > 1, session.canAddOutput(audioOutput) { session.addOutput(audioOutput) }
    session.commitConfiguration()

    let dimensions = CMVideoFormatDescriptionGetDimensions(chosen.formatDescription)
    let sensor = CGSize(width: Int(dimensions.width), height: Int(dimensions.height))
    queue.sync { self.angle = 90 }
    if Thread.isMainThread {
      followRotation(of: camera)
    } else {
      DispatchQueue.main.sync { followRotation(of: camera) }
    }
    var videoSettings =
      videoOutput.recommendedVideoSettings(forVideoCodecType: .hevc, assetWriterOutputFileType: .mp4)
      ?? [
        AVVideoCodecKey: AVVideoCodecType.hevc,
        AVVideoWidthKey: Int(dimensions.width),
        AVVideoHeightKey: Int(dimensions.height),
      ]
    // A keyframe every quarter second: a clip's cut start then needs at most
    // 0.25 s of hidden lead-in, for tools that ignore the mp4 edit list.
    // 35 Mbit/s looks the same as the default 70-90 for swing review at
    // 1080p and halves what each clip stores.
    var compression = videoSettings[AVVideoCompressionPropertiesKey] as? [String: Any] ?? [:]
    compression[AVVideoAverageBitRateKey] = 35_000_000
    compression[AVVideoMaxKeyFrameIntervalKey] = max(fps / 4, 1)
    compression[AVVideoExpectedSourceFrameRateKey] = fps
    videoSettings[AVVideoCompressionPropertiesKey] = compression
    let audioSettings =
      session.outputs.contains(audioOutput)
      ? audioOutput.recommendedAudioSettingsForAssetWriter(writingTo: .mp4)
      : nil

    try? FileManager.default.removeItem(at: directory)
    try? FileManager.default.createDirectory(at: exports, withIntermediateDirectories: true)
    let ring = SegmentRing(
      queue: queue,
      directory: directory,
      videoSettings: videoSettings,
      audioSettings: audioSettings,
      transform: Self.transform(90, sensor: sensor),
      fps: fps,
      segmentSeconds: segmentSeconds,
      keepSeconds: keepSeconds
    )
    queue.sync {
      self.ring = ring
      self.cameraDroppedFrames = 0
      self.interrupted = false
      self.sessionError = nil
      self.device = camera
      self.sensorSize = sensor
      self.clock = self.session.synchronizationClock ?? CMClockGetHostTimeClock()
      self.refreshWallOffset()
      ring.prime()
    }
    observe()
    session.startRunning()
    // The session's clock is only certain once it runs: re-read it now.
    queue.async {
      self.clock = self.session.synchronizationClock ?? CMClockGetHostTimeClock()
      self.refreshWallOffset()
    }

    let format = FilmingFormat(fps: fps, width: Int(dimensions.height), height: Int(dimensions.width))
    self.format = format
    return format
  }

  func stop() {
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers = []
    session.stopRunning()
    session.beginConfiguration()
    session.inputs.forEach { session.removeInput($0) }
    session.outputs.forEach { session.removeOutput($0) }
    session.commitConfiguration()
    queue.sync {
      ring?.close()
      ring = nil
      device = nil
    }
    let release = {
      self.angleWatch?.invalidate()
      self.angleWatch = nil
      self.rotation = nil
    }
    if Thread.isMainThread { release() } else { DispatchQueue.main.sync(execute: release) }
    try? FileManager.default.removeItem(at: directory)
    format = nil
  }

  func health() -> CameraHealth {
    queue.sync {
      let pressure: String
      switch device?.systemPressureState.level {
      case .some(.fair): pressure = "fair"
      case .some(.serious): pressure = "serious"
      case .some(.critical): pressure = "critical"
      case .some(.shutdown): pressure = "shutdown"
      default: pressure = "nominal"
      }
      return CameraHealth(
        droppedFrames: cameraDroppedFrames + (ring?.writerDroppedFrames ?? 0),
        interrupted: interrupted,
        error: sessionError,
        pressure: pressure
      )
    }
  }

  private func observe() {
    let center = NotificationCenter.default
    observers = [
      center.addObserver(forName: .AVCaptureSessionRuntimeError, object: session, queue: nil) {
        [weak self] note in
        let error = note.userInfo?[AVCaptureSessionErrorKey] as? NSError
        self?.queue.async { self?.sessionError = error?.localizedDescription ?? "camera stopped" }
      },
      center.addObserver(forName: .AVCaptureSessionWasInterrupted, object: session, queue: nil) {
        [weak self] _ in
        self?.queue.async { self?.interrupted = true }
      },
      center.addObserver(forName: .AVCaptureSessionInterruptionEnded, object: session, queue: nil) {
        [weak self] _ in
        self?.queue.async { self?.interrupted = false }
      },
    ]
  }

  /// On `queue`.
  private func refreshWallOffset() {
    let now = Date().timeIntervalSince1970
    wallOffset = now - CMClockGetTime(clock).seconds
    wallOffsetAt = now
  }

  /// Cuts [startMs, endMs] (wall clock) out of the buffer into one file.
  /// Waits for the segment holding `endMs` to finish writing. The clip may
  /// start later than asked if the buffer does not reach back that far: the
  /// returned `startMs` is the truth, and the caller decides if it is enough.
  func saveWindow(startMs: Double, endMs: Double) async throws -> SavedClip {
    let (filming, offset) = queue.sync { (ring != nil, wallOffset) }
    guard filming, format != nil else { throw NotFilmingException() }
    let start = CMTime(seconds: startMs / 1000 - offset, preferredTimescale: 1_000_000)
    let end = CMTime(seconds: endMs / 1000 - offset, preferredTimescale: 1_000_000)
    let parts = try await finishedSegments(covering: end, from: start, timeoutSeconds: 6)
    defer { queue.async { self.ring?.release(parts.map(\.url)) } }

    // Each part goes at its own place on the clip's timeline, so a short
    // hole stays a hole and every time after it stays right. A long one (an
    // interruption) means the swing was not filmed: refuse the clip.
    let tolerance = CMTime(value: 1, timescale: 10)
    for (earlier, later) in zip(parts, parts.dropFirst())
    where CMTimeSubtract(later.start, earlier.end) > tolerance {
      throw WindowNotRecordedException(
        "a \(Int(CMTimeSubtract(later.start, earlier.end).seconds * 1000)) ms gap in the recording")
    }

    let composition = AVMutableComposition()
    guard
      let videoTrack = composition.addMutableTrack(
        withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
    else { throw ClipExportException("no video track") }
    var audioTrack: AVMutableCompositionTrack?
    var cursor = CMTime.zero
    var clipStart: CMTime?
    for part in parts {
      let asset = AVURLAsset(url: part.url)
      let from = CMTimeMaximum(start, part.start)
      let to = CMTimeMinimum(end, part.end)
      guard to > from else { continue }
      let range = CMTimeRange(start: CMTimeSubtract(from, part.start), end: CMTimeSubtract(to, part.start))
      guard let source = try await asset.loadTracks(withMediaType: .video).first else { continue }
      let origin = clipStart ?? from
      // Never before the cursor: an insert there would push later frames back.
      let place = CMTimeMaximum(CMTimeSubtract(from, origin), cursor)
      if place > cursor {
        videoTrack.insertEmptyTimeRange(CMTimeRange(start: cursor, end: place))
      }
      try videoTrack.insertTimeRange(range, of: source, at: place)
      if let sound = try await asset.loadTracks(withMediaType: .audio).first {
        // The sound may be a few ms shorter than the picture; insert what
        // overlaps, at its own place, so the two stay in sync.
        let covered = CMTimeRangeGetIntersection(range, otherRange: try await sound.load(.timeRange))
        if covered.duration > .zero {
          if audioTrack == nil {
            audioTrack = composition.addMutableTrack(
              withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
          }
          var at = CMTimeAdd(place, CMTimeSubtract(covered.start, range.start))
          // never inside sound already placed: an insert there would push
          // the rest later (a sub-sample rounding at a join)
          if let track = audioTrack { at = CMTimeMaximum(at, track.timeRange.end) }
          if let track = audioTrack, at > track.timeRange.end {
            track.insertEmptyTimeRange(CMTimeRange(start: track.timeRange.end, end: at))
          }
          try? audioTrack?.insertTimeRange(covered, of: sound, at: at)
        }
      }
      if clipStart == nil { clipStart = from }
      cursor = CMTimeAdd(place, range.duration)
    }
    guard let clipStart, cursor > .zero else {
      throw WindowNotRecordedException("no recorded frames in that window")
    }
    let (angle, sensor) = queue.sync { (self.angle, sensorSize) }
    videoTrack.preferredTransform = Self.transform(angle, sensor: sensor)
    let sideways = angle == 0 || angle == 180

    let output = exports.appendingPathComponent("swing-\(UUID().uuidString).mp4")
    guard
      let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough)
    else { throw ClipExportException("no exporter") }
    export.outputURL = output
    export.outputFileType = .mp4
    await export.export()
    guard export.status == .completed else {
      try? FileManager.default.removeItem(at: output)
      throw ClipExportException(export.error?.localizedDescription ?? "export \(export.status.rawValue)")
    }
    return SavedClip(
      url: output,
      startMs: (clipStart.seconds + offset) * 1000,
      durationMs: cursor.seconds * 1000,
      width: Int(sideways ? sensor.width : sensor.height),
      height: Int(sideways ? sensor.height : sensor.width)
    )
  }

  /// The finished segments overlapping [start, end], pinned against pruning,
  /// once one of them has reached `end`.
  private func finishedSegments(covering end: CMTime, from start: CMTime, timeoutSeconds: Double)
    async throws -> [SegmentRing.Segment]
  {
    let deadline = Date().addingTimeInterval(timeoutSeconds)
    while true {
      let found: [SegmentRing.Segment]? = queue.sync {
        guard let ring, let last = ring.segments.last, last.end >= end else { return nil }
        let parts = ring.segments.filter { $0.end > start && $0.start < end }
        ring.pin(parts.map(\.url))
        return parts
      }
      if let found { return found }
      if Date() > deadline {
        throw WindowNotRecordedException("the end of the window never finished writing")
      }
      try await Task.sleep(nanoseconds: 50_000_000)
    }
  }

  func captureOutput(
    _ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection
  ) {
    if output === videoOutput {
      ring?.appendVideo(sampleBuffer)
      if Date().timeIntervalSince1970 - wallOffsetAt > 5 { refreshWallOffset() }
    } else {
      ring?.appendAudio(sampleBuffer)
    }
  }

  func captureOutput(
    _ output: AVCaptureOutput, didDrop sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection
  ) {
    if output === videoOutput { cameraDroppedFrames += 1 }
  }

  /// The 1080p format with the highest frame rate up to `maxFps`.
  private static func fastest1080p(_ camera: AVCaptureDevice, maxFps: Int) -> (AVCaptureDevice.Format, Int) {
    var best: (AVCaptureDevice.Format, Int)?
    for format in camera.formats {
      let size = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
      guard size.width == 1920, size.height == 1080 else { continue }
      let top = format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 0
      let fps = Int(min(top, Double(maxFps)))
      if fps > (best?.1 ?? 0) { best = (format, fps) }
    }
    if let best { return best }
    let fallback = camera.activeFormat
    let top = fallback.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 30
    return (fallback, Int(min(top, Double(maxFps))))
  }
}
