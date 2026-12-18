import AppKit
import WebKit

final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    let address: URL
    var window: NSWindow?
    init(address: URL) { self.address = address }
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApplication.shared.setActivationPolicy(.regular)
        let menu = NSMenu()
        let appItem = NSMenuItem()
        menu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(NSMenuItem(title: "Quit FloBama Occupancy", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        appItem.submenu = appMenu
        NSApplication.shared.mainMenu = menu
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 790),
                         styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        w.title = "FloBama Occupancy"
        w.minSize = NSSize(width: 690, height: 560)
        w.contentView = web
        w.center()
        w.makeKeyAndOrderFront(nil)
        window = w
        web.load(URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData))
        NSApplication.shared.activate(ignoringOtherApps: true)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let target = navigationAction.request.url,
              target.scheme == address.scheme, target.host == address.host, target.port == address.port else {
            decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
}
guard CommandLine.arguments.count == 2,
      let address = URL(string: CommandLine.arguments[1]),
      address.scheme == "http", address.host == "127.0.0.1", address.port != nil else {
    fputs("Local dashboard URL missing.\n", stderr); exit(1)
}
let app = NSApplication.shared
let desktop = Desktop(address: address)
app.delegate = desktop
app.run()
