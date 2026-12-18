import AVFoundation
import ExpoModulesCore

/// Live view of what the swing camera sees, for framing the shot.
final class SwingCameraPreview: ExpoView {
  private let preview = AVCaptureVideoPreviewLayer(session: SwingCamera.shared.session)

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    preview.videoGravity = .resizeAspect
    layer.addSublayer(preview)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    preview.frame = bounds
    guard let connection = preview.connection else { return }
    if #available(iOS 17.0, *) {
      if connection.isVideoRotationAngleSupported(90) { connection.videoRotationAngle = 90 }
    } else if connection.isVideoOrientationSupported {
      connection.videoOrientation = .portrait
    }
  }
}
