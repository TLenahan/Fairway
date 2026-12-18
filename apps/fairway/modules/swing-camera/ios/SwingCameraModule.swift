import AVFoundation
import ExpoModulesCore

struct StartOptions: Record {
  @Field var maxFps: Int = 240
  @Field var segmentSeconds: Double = 1
  @Field var keepSeconds: Double = 10
}

/// The swing camera's JavaScript surface. See SwingCamera for the recording
/// and SegmentRing for the pre-roll.
public class SwingCameraModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SwingCamera")

    /// Asks for camera, then microphone, access. Microphone is optional.
    AsyncFunction("requestPermissions") { () async -> [String: Bool] in
      let camera = await AVCaptureDevice.requestAccess(for: .video)
      let microphone = await AVCaptureDevice.requestAccess(for: .audio)
      return ["camera": camera, "microphone": microphone]
    }

    AsyncFunction("start") { (options: StartOptions) throws -> [String: Int] in
      let format = try SwingCamera.shared.start(
        maxFps: options.maxFps,
        segmentSeconds: options.segmentSeconds,
        keepSeconds: options.keepSeconds
      )
      return ["fps": format.fps, "width": format.width, "height": format.height]
    }

    AsyncFunction("stop") {
      SwingCamera.shared.stop()
    }

    /// Cuts [startMs, endMs] (Unix milliseconds) out of the buffer.
    AsyncFunction("saveWindow") { (startMs: Double, endMs: Double) async throws -> [String: Any] in
      let clip = try await SwingCamera.shared.saveWindow(startMs: startMs, endMs: endMs)
      return [
        "uri": clip.url.absoluteString,
        "startMs": clip.startMs,
        "durationMs": clip.durationMs,
        "width": clip.width,
        "height": clip.height,
      ]
    }

    /// POSTs a file as the request body; resolves with the HTTP status and
    /// body text so the caller can report what the hub said.
    AsyncFunction("upload") { (url: String, fileUri: String) async throws -> [String: Any] in
      guard let target = URL(string: url), let file = URL(string: fileUri) else {
        throw ClipExportException("bad upload address")
      }
      var request = URLRequest(url: target)
      request.httpMethod = "POST"
      request.setValue("video/mp4", forHTTPHeaderField: "Content-Type")
      let (data, response) = try await URLSession.shared.upload(for: request, fromFile: file)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      return ["status": status, "body": String(data: data, encoding: .utf8) ?? ""]
    }

    /// Tracks the body through [fromMs, toMs] of a saved clip (milliseconds
    /// from its first frame), sampling at most maxFps. Runs at utility
    /// priority so filming the next shot keeps the phone's attention.
    AsyncFunction("trackBody") { (fileUri: String, fromMs: Double, toMs: Double, maxFps: Double) async throws -> [String: Any] in
      guard let file = URL(string: fileUri) else { throw BodyTrackingException("bad file address") }
      return try await Task.detached(priority: .utility) {
        try await BodyTracker.track(file: file, fromMs: fromMs, toMs: toMs, maxFps: maxFps)
      }.value
    }

    /// Dropped frames, interruptions, errors and heat, for the screen.
    Function("health") { () -> [String: Any] in
      let health = SwingCamera.shared.health()
      var out: [String: Any] = [
        "droppedFrames": health.droppedFrames,
        "interrupted": health.interrupted,
        "pressure": health.pressure,
      ]
      if let error = health.error { out["error"] = error }
      return out
    }

    Function("deleteFile") { (fileUri: String) in
      if let file = URL(string: fileUri) {
        try? FileManager.default.removeItem(at: file)
      }
    }

    View(SwingCameraPreview.self) {}
  }
}
