import AVFoundation
import ExpoModulesCore

/// Live view of what the swing camera sees, for framing the shot. The app's
/// screen stays portrait, so the picture turns itself to stay level when the
/// device is held sideways or upside down, as the saved clips do.
final class SwingCameraPreview: ExpoView {
  private let preview = AVCaptureVideoPreviewLayer(session: SwingCamera.shared.session)
  private var coordinator: AnyObject?
  private var angleWatch: NSKeyValueObservation?
  private var started: NSObjectProtocol?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    preview.videoGravity = .resizeAspect
    layer.addSublayer(preview)
    // The camera is only known once filming starts.
    started = NotificationCenter.default.addObserver(
      forName: .AVCaptureSessionDidStartRunning, object: SwingCamera.shared.session, queue: .main
    ) { [weak self] _ in self?.followDevice() }
    followDevice()
  }

  deinit {
    if let started { NotificationCenter.default.removeObserver(started) }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    preview.frame = bounds
    applyAngle()
  }

  private func followDevice() {
    guard #available(iOS 17.0, *) else { return }
    let camera = SwingCamera.shared.session.inputs
      .compactMap { ($0 as? AVCaptureDeviceInput)?.device }
      .first { $0.hasMediaType(.video) }
    guard let camera else { return }
    if let current = coordinator as? AVCaptureDevice.RotationCoordinator, current.device == camera { return }
    let next = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: preview)
    coordinator = next
    angleWatch = next.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.new]) {
      [weak self] _, _ in
      DispatchQueue.main.async { self?.applyAngle() }
    }
    applyAngle()
  }

  private func applyAngle() {
    guard let connection = preview.connection else { return }
    if #available(iOS 17.0, *) {
      let angle = (coordinator as? AVCaptureDevice.RotationCoordinator)?.videoRotationAngleForHorizonLevelPreview ?? 90
      if connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
    } else if connection.isVideoOrientationSupported {
      connection.videoOrientation = .portrait
    }
  }
}
