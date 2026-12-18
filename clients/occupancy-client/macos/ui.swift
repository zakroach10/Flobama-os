import AppKit
import WebKit

final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    let address: URL
    var window: NSWindow?
    init(address: URL) { self.address = address }
    @objc func openLogs() {
        let folder = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/FloBamaOccupancy/logs", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            guard NSWorkspace.shared.open(folder) else { throw NSError(domain: "FloBamaOccupancy", code: 1) }
        } catch {
            let alert = NSAlert()
            alert.messageText = "Could not open the diagnostics folder"
            alert.informativeText = folder.path
            alert.runModal()
        }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.host == address.host,
              message.frameInfo.request.url?.port == address.port else { return }
        if message.name == "openLogs" { openLogs() }
        if message.name == "restartForUpdate" { NSApplication.shared.terminate(nil) }
        if message.name == "copyDiagnostics", let value = message.body as? String, value.count <= 2000 {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(value, forType: .string)
        }
    }
    private func showLoadError() {
        let alert = NSAlert()
        alert.messageText = "The local Occupancy dashboard could not connect"
        alert.informativeText = "Quit and reopen the app to restart the local service. You can open the actual log folder here."
        alert.addButton(withTitle: "Open Logs")
        alert.addButton(withTitle: "OK")
        if alert.runModal() == .alertFirstButtonReturn { openLogs() }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { showLoadError() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { showLoadError() }
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApplication.shared.setActivationPolicy(.regular)
        let menu = NSMenu()
        let appItem = NSMenuItem()
        menu.addItem(appItem)
        let appMenu = NSMenu()
        let logsItem = NSMenuItem(title: "Open Logs", action: #selector(openLogs), keyEquivalent: "l")
        logsItem.target = self
        appMenu.addItem(logsItem)
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(NSMenuItem(title: "Quit FloBama Occupancy", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        appItem.submenu = appMenu
        NSApplication.shared.mainMenu = menu
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "openLogs")
        config.userContentController.add(self, name: "copyDiagnostics")
        config.userContentController.add(self, name: "restartForUpdate")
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
