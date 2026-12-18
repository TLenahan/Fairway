import AVFoundation
import ExpoModulesCore

final class NoSoundException: GenericException<String>, @unchecked Sendable {
  override var reason: String { "The clip's sound could not be read: \(param)" }
}

/// A clip's sound in short frames: what the strike is found in (training
/// design §12). The search itself is in JavaScript (impact.ts) so it can be
/// tested; this only reads the samples.
struct AudioEnvelope {
  let frameMs: Double
  /// mean square of the samples, per frame
  let energy: [Double]
  /// mean square of the samples' second differences, per frame: the highs
  let sharp: [Double]
}

/// A clip cut from another one.
struct TrimmedClip {
  let url: URL
  /// where it starts in the source, ms
  let fromMs: Double
  let durationMs: Double
}

enum ClipTools {
  static let sampleRate = 48_000.0
  /// 2 ms frames: a quarter of a 120 fps frame
  static let frameSamples = 96

  /// Reads a clip's sound as mono 48 kHz floats and frames it.
  static func listen(_ url: URL) async throws -> AudioEnvelope {
    let asset = AVURLAsset(url: url)
    guard let track = try await asset.loadTracks(withMediaType: .audio).first else {
      throw NoSoundException("no sound track (is the microphone allowed?)")
    }
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(
      track: track,
      outputSettings: [
        AVFormatIDKey: kAudioFormatLinearPCM,
        AVSampleRateKey: sampleRate,
        AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 32,
        AVLinearPCMIsFloatKey: true,
        AVLinearPCMIsNonInterleaved: false,
        AVLinearPCMIsBigEndianKey: false,
      ])
    reader.add(output)
    guard reader.startReading() else {
      throw NoSoundException(reader.error?.localizedDescription ?? "reader did not start")
    }

    // Samples go where their timestamps say: a hole in the sound (a
    // segment join, an empty edit) stays a hole, so every time after it
    // stays right.
    let duration = try await asset.load(.duration).seconds
    var samples = [Float](repeating: 0, count: max(0, Int((duration * sampleRate).rounded())))
    while let buffer = output.copyNextSampleBuffer() {
      guard let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
      let length = CMBlockBufferGetDataLength(block)
      var chunk = [Float](repeating: 0, count: length / MemoryLayout<Float>.size)
      let status = chunk.withUnsafeMutableBytes { raw in
        CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: raw.baseAddress!)
      }
      guard status == kCMBlockBufferNoErr else { continue }
      let at = Int((CMSampleBufferGetPresentationTimeStamp(buffer).seconds * sampleRate).rounded())
      for (k, s) in chunk.enumerated() where at + k >= 0 && at + k < samples.count {
        samples[at + k] = s
      }
    }
    if reader.status == .failed {
      throw NoSoundException(reader.error?.localizedDescription ?? "read failed")
    }
    var energy: [Double] = []
    var sharp: [Double] = []
    var frame = 0
    while frame + frameSamples <= samples.count {
      var sumE = 0.0
      var sumD = 0.0
      for i in frame..<(frame + frameSamples) {
        let s = Double(samples[i])
        let a = i > 0 ? Double(samples[i - 1]) : 0
        let b = i > 1 ? Double(samples[i - 2]) : 0
        sumE += s * s
        sumD += (s - 2 * a + b) * (s - 2 * a + b)
      }
      energy.append(sumE / Double(frameSamples))
      sharp.append(sumD / Double(frameSamples))
      frame += frameSamples
    }
    return AudioEnvelope(
      frameMs: Double(frameSamples) / sampleRate * 1000, energy: energy, sharp: sharp)
  }

  /// Cuts [fromMs, toMs) of a clip into a new file, without re-encoding.
  static func trim(_ url: URL, fromMs: Double, toMs: Double, into directory: URL) async throws
    -> TrimmedClip
  {
    let asset = AVURLAsset(url: url)
    let total = try await asset.load(.duration).seconds * 1000
    let from = max(0, fromMs)
    let to = min(total, toMs)
    guard to > from else { throw ClipExportException("nothing between \(fromMs) and \(toMs) ms") }
    guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough)
    else { throw ClipExportException("no exporter") }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let output = directory.appendingPathComponent("swing-\(UUID().uuidString).mp4")
    export.outputURL = output
    export.outputFileType = .mp4
    export.timeRange = CMTimeRange(
      start: CMTime(seconds: from / 1000, preferredTimescale: 600_000),
      end: CMTime(seconds: to / 1000, preferredTimescale: 600_000))
    await export.export()
    guard export.status == .completed else {
      try? FileManager.default.removeItem(at: output)
      throw ClipExportException(export.error?.localizedDescription ?? "export \(export.status.rawValue)")
    }
    return TrimmedClip(url: output, fromMs: from, durationMs: to - from)
  }
}
