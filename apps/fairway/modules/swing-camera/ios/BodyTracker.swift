import AVFoundation
import ExpoModulesCore
import ImageIO
import Vision

final class BodyTrackingException: GenericException<String>, @unchecked Sendable {
  override var reason: String { "The swing could not be tracked: \(param)" }
}

/// Body joints in the order the hub expects (BODY_JOINTS in @golf/types).
private let joints: [VNHumanBodyPoseObservation.JointName] = [
  .nose, .leftEye, .rightEye, .leftEar, .rightEar, .neck,
  .leftShoulder, .rightShoulder, .leftElbow, .rightElbow, .leftWrist, .rightWrist,
  .root, .leftHip, .rightHip, .leftKnee, .rightKnee, .leftAnkle, .rightAnkle,
]

/// Runs Apple Vision's body pose over part of a saved clip.
///
/// Frames are decoded in order with an asset reader and sampled at no more than
/// `maxFps`, so a 240 fps clip tracked at 120 fps costs half as much. Points
/// come back for the upright picture, origin top-left, as fractions of its
/// width and height: the browser shows the clip upright, so they draw straight
/// over it.
enum BodyTracker {
  static func track(file: URL, fromMs: Double, toMs: Double, maxFps: Double) async throws -> [String: Any] {
    guard toMs > fromMs, maxFps > 0 else { throw BodyTrackingException("empty window") }
    let started = Date()
    let asset = AVURLAsset(url: file)
    guard let track = try await asset.loadTracks(withMediaType: .video).first else {
      throw BodyTrackingException("the clip has no video")
    }
    let (transform, natural, nominalFps) = try await track.load(
      .preferredTransform, .naturalSize, .nominalFrameRate)
    // What is actually sampled: a clip slower than maxFps gives every frame.
    let fps = nominalFps > 0 ? min(maxFps, Double(nominalFps)) : maxFps
    let orientation = imageOrientation(transform)
    let upright = natural.applying(transform)

    let reader = try AVAssetReader(asset: asset)
    reader.timeRange = CMTimeRange(
      start: CMTime(seconds: fromMs / 1000, preferredTimescale: 600),
      end: CMTime(seconds: toMs / 1000, preferredTimescale: 600))
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
    ])
    output.alwaysCopiesSampleData = false
    reader.add(output)
    guard reader.startReading() else {
      throw BodyTrackingException(reader.error?.localizedDescription ?? "the clip could not be read")
    }

    // Half a millisecond of slack so a 120 fps sample off a 240 fps clip is
    // not skipped for landing a hair early.
    let step = 1000 / fps - 0.5
    var lastMs = -Double.infinity
    var frames: [[String: Any]] = []
    var reading = true
    while reading {
      // A pool per frame: decoded frames and Vision's results are released as
      // each frame is done, not held until the whole swing is.
      try autoreleasepool {
        guard let sample = output.copyNextSampleBuffer() else {
          reading = false
          return
        }
        let ms = CMSampleBufferGetPresentationTimeStamp(sample).seconds * 1000
        guard ms.isFinite, ms - lastMs >= step, let pixels = CMSampleBufferGetImageBuffer(sample) else { return }
        lastMs = ms
        let request = VNDetectHumanBodyPoseRequest()
        try VNImageRequestHandler(cvPixelBuffer: pixels, orientation: orientation).perform([request])
        frames.append(["t": max(0, ms), "points": points(request.results ?? []) ?? NSNull()])
      }
    }
    if reader.status == .failed {
      throw BodyTrackingException(reader.error?.localizedDescription ?? "reading stopped")
    }

    return [
      "model": "apple-vision-body-2d",
      "fps": fps,
      "width": abs(upright.width).rounded(),
      "height": abs(upright.height).rounded(),
      "analysisMs": (Date().timeIntervalSince(started) * 1000).rounded(),
      "frames": frames,
    ]
  }

  /// The most confident person's joints as flat `[x, y, confidence]` triples,
  /// or nil when nobody was found. A missing joint is `0, 0, 0`.
  private static func points(_ people: [VNHumanBodyPoseObservation]) -> [Double]? {
    guard let person = people.max(by: { $0.confidence < $1.confidence }),
      let found = try? person.recognizedPoints(.all)
    else { return nil }
    var flat: [Double] = []
    flat.reserveCapacity(joints.count * 3)
    for joint in joints {
      guard let point = found[joint], point.confidence > 0 else {
        flat.append(contentsOf: [0, 0, 0])
        continue
      }
      // Vision's origin is bottom-left; the hub's is top-left.
      flat.append(contentsOf: [
        clamp(point.location.x), clamp(1 - point.location.y), clamp(Double(point.confidence)),
      ])
    }
    return flat
  }

  private static func clamp(_ value: Double) -> Double { min(1, max(0, value)) }

  /// The rotation the camera recorded, as Vision wants it.
  private static func imageOrientation(_ t: CGAffineTransform) -> CGImagePropertyOrientation {
    switch (t.a, t.b, t.c, t.d) {
    case (0, 1, -1, 0): return .right
    case (0, -1, 1, 0): return .left
    case (-1, 0, 0, -1): return .down
    default: return .up
    }
  }
}
