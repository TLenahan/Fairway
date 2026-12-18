import Foundation

/// Finds the Fairway hub on Bonjour: it announces its camera port as
/// `_fairway-hub._tcp` (apps/hub/src/capture/announce.ts), so nothing is
/// typed (training design §12).
final class HubFinder: NSObject, NetServiceBrowserDelegate, NetServiceDelegate,
  @unchecked Sendable
{
  static let serviceType = "_fairway-hub._tcp."

  private let browser = NetServiceBrowser()
  private var found: [NetService] = []
  private var done: ((String?) -> Void)?

  /// The hub's address as `host:port`, or nil if none answers in time.
  static func find(timeoutSeconds: Double) async -> String? {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.async {
        let finder = HubFinder()
        finder.start(timeoutSeconds: timeoutSeconds) { continuation.resume(returning: $0) }
      }
    }
  }

  private func start(timeoutSeconds: Double, then: @escaping (String?) -> Void) {
    // keeps itself alive until it answers
    var me: HubFinder? = self
    done = { address in
      then(address)
      me = nil
    }
    browser.delegate = self
    browser.searchForServices(ofType: Self.serviceType, inDomain: "local.")
    DispatchQueue.main.asyncAfter(deadline: .now() + timeoutSeconds) { [weak self] in
      self?.finish(nil)
    }
    _ = me
  }

  private func finish(_ address: String?) {
    guard let done else { return }
    self.done = nil
    browser.stop()
    found.forEach { $0.stop() }
    done(address)
  }

  func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
    found.append(service)
    service.delegate = self
    service.resolve(withTimeout: 5)
  }

  func netServiceDidResolveAddress(_ sender: NetService) {
    guard let host = sender.hostName, sender.port > 0 else { return }
    finish("\(host):\(sender.port)")
  }

  func netServiceBrowser(_ browser: NetServiceBrowser, didNotSearch errorDict: [String: NSNumber]) {
    finish(nil)
  }
}
