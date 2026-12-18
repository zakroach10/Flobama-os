import AppKit
import WebKit

final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKUIDelegate {
    let address: URL
    var window: NSWindow?
    var localWeb: WKWebView?
    var cloudWeb: WKWebView?
    let cloudOrigin = URL(string: "https://flobama-os.vercel.app")!
    let modules = ["wall": "/screens", "server": "/server", "upload": "/server/upload",
                   "cameras": "/cameras", "production": "/production", "events": "/server/events",
                   "timer": "/server/timer", "message": "/server/message",
                   "performances": "/server/performances", "specials": "/server/specials",
                   "birthday": "/server/birthday", "food": "/server/food-challenge",
                   "youtube": "/server/youtube", "active": "/server/active", "admin": "/settings"]
    private func trustedCloud(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == cloudOrigin.host && (url.port == nil || url.port == 443)
            && url.user == nil && url.password == nil
    }
    @objc func home() {
        guard let localWeb = localWeb else { return }
        window?.contentView = localWeb
        window?.title = "FloBama OS"
    }
    private func showModule(_ key: String) {
        guard let route = modules[key], let target = URL(string: route, relativeTo: cloudOrigin)?.absoluteURL else { return }
        if cloudWeb == nil {
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .default()
            let web = WKWebView(frame: .zero, configuration: config)
            web.navigationDelegate = self
            web.uiDelegate = self
            cloudWeb = web
        }
        guard let web = cloudWeb else { return }
        let root = NSView()
        let back = NSButton(title: "‹ Desktop", target: self, action: #selector(home))
        back.translatesAutoresizingMaskIntoConstraints = false
        let label = NSTextField(labelWithString: "FloBama OS • Venue Controls")
        label.translatesAutoresizingMaskIntoConstraints = false
        web.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(back); root.addSubview(label); root.addSubview(web)
        NSLayoutConstraint.activate([
            back.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 12),
            back.topAnchor.constraint(equalTo: root.topAnchor, constant: 7),
            label.centerYAnchor.constraint(equalTo: back.centerYAnchor),
            label.leadingAnchor.constraint(equalTo: back.trailingAnchor, constant: 12),
            web.topAnchor.constraint(equalTo: back.bottomAnchor, constant: 7),
            web.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: root.bottomAnchor)
        ])
        window?.contentView = root
        window?.title = "FloBama OS — Venue Controls"
        web.load(URLRequest(url: target))
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard webView === cloudWeb, let url = frame.request.url, trustedCloud(url) else {
            completionHandler(nil); return
        }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        if let w = window {
            panel.beginSheetModal(for: w) { result in completionHandler(result == .OK ? panel.urls : nil) }
        } else { completionHandler(nil) }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if webView === cloudWeb, let target = navigationAction.request.url {
            if trustedCloud(target) { webView.load(navigationAction.request) }
            else if target.scheme == "https", navigationAction.navigationType == .linkActivated { NSWorkspace.shared.open(target) }
        }
        return nil
    }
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
        guard message.webView === localWeb, message.frameInfo.isMainFrame, message.frameInfo.request.url?.host == address.host,
              message.frameInfo.request.url?.port == address.port else { return }
        if message.name == "openLogs" { openLogs() }
        if message.name == "openModule", let key = message.body as? String { showModule(key) }
        if message.name == "restartForUpdate" { NSApplication.shared.terminate(nil) }
        if message.name == "copyDiagnostics", let value = message.body as? String, value.count <= 2000 {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(value, forType: .string)
        }
    }
    private func showLoadError(_ webView: WKWebView) {
        if webView === cloudWeb {
            let alert = NSAlert(); alert.messageText = "Venue controls could not load"; alert.informativeText = "Check internet access and your FloBama OS login, then return to Desktop and try again."; alert.runModal(); return
        }
        let alert = NSAlert()
        alert.messageText = "The local FloBama OS dashboard could not connect"
        alert.informativeText = "Quit and reopen the app to restart the local service. You can open the actual log folder here."
        alert.addButton(withTitle: "Open Logs")
        alert.addButton(withTitle: "OK")
        if alert.runModal() == .alertFirstButtonReturn { openLogs() }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { if (error as NSError).code != NSURLErrorCancelled { showLoadError(webView) } }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { if (error as NSError).code != NSURLErrorCancelled { showLoadError(webView) } }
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
        appMenu.addItem(NSMenuItem(title: "Quit FloBama OS", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        appItem.submenu = appMenu
        NSApplication.shared.mainMenu = menu
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "openLogs")
        config.userContentController.add(self, name: "openModule")
        config.userContentController.add(self, name: "copyDiagnostics")
        config.userContentController.add(self, name: "restartForUpdate")
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        localWeb = web
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 790),
                         styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        w.title = "FloBama OS"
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
        if webView === cloudWeb {
            guard let target = navigationAction.request.url else { decisionHandler(.cancel); return }
            if trustedCloud(target) { decisionHandler(.allow); return }
            if target.scheme == "https", navigationAction.navigationType == .linkActivated,
               navigationAction.sourceFrame.isMainFrame { NSWorkspace.shared.open(target) }
            decisionHandler(.cancel); return
        }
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
