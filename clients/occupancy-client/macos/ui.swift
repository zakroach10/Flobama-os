import AppKit
import WebKit

final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKUIDelegate {
    let address: URL
    var window: NSWindow?
    var localWeb: WKWebView?
    var cloudWeb: WKWebView?
    var cloudContainer: NSView?
    var backButton: NSButton?
    var signOutButton: NSButton?
    var accountLabel: NSTextField?
    var authTimer: Timer?
    var authenticated = false
    var allowedModules = Set<String>()
    var refreshedAt = Date.distantPast
    var refreshing = false
    var signingOut = false
    var signOutPending = false
    var sessionGeneration = 0
    var localLoaded = false
    var showingLocal = false
    let cloudOrigin = URL(string: "https://flobama-os.vercel.app")!
    let modules = ["wall": "/screens", "server": "/server", "stationWall": "/server/wall", "upload": "/server/upload",
                   "cameras": "/cameras", "production": "/production", "events": "/server/events",
                   "timer": "/server/timer", "message": "/server/message",
                   "performances": "/server/performances", "specials": "/server/specials",
                   "birthday": "/server/birthday", "food": "/server/food-challenge",
                   "youtube": "/server/youtube", "active": "/server/active", "admin": "/settings"]
    private func trustedCloud(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == cloudOrigin.host && (url.port == nil || url.port == 443)
            && url.user == nil && url.password == nil
    }
    private func requestLocal(_ path: String, _ payload: [String: Any]? = nil, completion: @escaping ([String: Any]?) -> Void) {
        guard let u = URL(string: path, relativeTo: address)?.absoluteURL else { completion(nil); return }
        var request = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        if let payload = payload {
            request.httpMethod = "POST"
            request.setValue("http://127.0.0.1:\(address.port!)", forHTTPHeaderField: "Origin")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        }
        URLSession.shared.dataTask(with: request) { data, response, error in
            let result = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            DispatchQueue.main.async { completion(result) }
        }.resume()
    }
    private func switchToCloud() {
        showingLocal = false
        cloudContainer?.isHidden = false
        localWeb?.isHidden = true
        window?.title = authenticated ? "FloBama OS — Venue Controls" : "FloBama OS — Sign in"
        backButton?.isHidden = !authenticated
        signOutButton?.isHidden = !authenticated
    }
    private func showLogin() {
        switchToCloud()
        guard let web = cloudWeb else { return }
        if web.url?.path != "/desktop" {
            web.load(URLRequest(url: URL(string: "/desktop", relativeTo: cloudOrigin)!.absoluteURL))
        }
    }
    private func lockDesktop() {
        sessionGeneration += 1
        authenticated = false; allowedModules.removeAll(); refreshing = false
        refreshedAt = .distantPast
        accountLabel?.stringValue = "Sign in to FloBama OS"
        requestLocal("control", ["action":"desktopLock"]) { _ in }
        showLogin()
    }
    @objc func home() {
        guard authenticated, Date().timeIntervalSince(refreshedAt) < 105, let localWeb = localWeb else {
            lockDesktop(); refreshDesktopSession(); return
        }
        showingLocal = true
        localWeb.isHidden = false; cloudContainer?.isHidden = true
        window?.title = "FloBama OS"
        if !localLoaded {
            localLoaded = true
            localWeb.load(URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData))
        }
    }
    private func showModule(_ key: String) {
        guard authenticated, Date().timeIntervalSince(refreshedAt) < 105, allowedModules.contains(key),
              let route = modules[key], let target = URL(string: route, relativeTo: cloudOrigin)?.absoluteURL,
              let web = cloudWeb else { refreshDesktopSession(); return }
        switchToCloud()
        web.load(URLRequest(url: target))
    }
    @objc func refreshDesktopSession() {
        guard !refreshing, !signingOut, !signOutPending, let web = cloudWeb, let origin = web.url, trustedCloud(origin) else { return }
        refreshing = true
        let generation = sessionGeneration
        let begin: (String) -> Void = { [weak self] challenge in
            guard let self = self, self.sessionGeneration == generation else { return }
            web.callAsyncJavaScript("""
                const response = await fetch('/api/desktop/session', {method:'POST', credentials:'same-origin',
                    headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({challenge})});
                const body = await response.json();
                return {status:response.status,grant:body.grant || null};
                """, arguments:["challenge": challenge], in:nil, in:.defaultClient) { result in
                guard self.sessionGeneration == generation, !self.signingOut else { return }
                if case .success(let value) = result, let body = value as? [String: Any] {
                    let status = body["status"] as? Int ?? 500
                    if status == 401 || status == 403 { self.lockDesktop(); return }
                    if status == 200, let grant = body["grant"] as? String {
                        self.requestLocal("control", ["action":"desktopAuthorize","grant":grant]) { accepted in
                            guard self.sessionGeneration == generation, !self.signingOut else { return }
                            self.refreshing = false
                            if accepted?["ok"] as? Bool == true, let actor = accepted?["actor"] as? [String: Any] {
                                let first = !self.authenticated
                                self.authenticated = true
                                self.allowedModules = Set(actor["modules"] as? [String] ?? [])
                                self.refreshedAt = Date()
                                self.accountLabel?.stringValue = (actor["name"] as? String ?? "Staff") + " · " + (actor["role"] as? String ?? "")
                                self.backButton?.isHidden = false
                                self.signOutButton?.isHidden = false
                                if first { self.home() }
                            } else if Date().timeIntervalSince(self.refreshedAt) >= 105 { self.lockDesktop() }
                        }
                        return
                    }
                }
                self.refreshing = false
                if Date().timeIntervalSince(self.refreshedAt) >= 105 && self.authenticated { self.lockDesktop() }
            }
        }
        requestLocal("desktop-challenge") { result in
                guard self.sessionGeneration == generation else { return }
                if let value = result?["challenge"] as? String {
                    begin(value)
                } else { self.refreshing = false }
            }
    }
    @objc func signOut() {
        guard !signingOut else { return }
        signingOut = true; signOutPending = true
        // Stop local camera work immediately. The cloud sign-out uses the same persistent staff session.
        sessionGeneration += 1; refreshing = false
        authenticated = false; allowedModules.removeAll(); refreshedAt = .distantPast
        requestLocal("control", ["action":"desktopLock"]) { _ in }
        switchToCloud()
        guard let web = cloudWeb, let url = web.url, trustedCloud(url) else { signingOut = false; signOutPending = false; showLogin(); return }
        web.callAsyncJavaScript("""
            const response=await fetch('/api/desktop/sign-out',{method:'POST',credentials:'same-origin',cache:'no-store'});
            return response.ok;
            """, arguments:[:], in:nil, in:.defaultClient) { result in
            self.signingOut = false
            if case .success(let value) = result, value as? Bool == true {
                self.signOutPending = false
                self.accountLabel?.stringValue = "Sign in to FloBama OS"
                web.load(URLRequest(url: URL(string:"/desktop",relativeTo:self.cloudOrigin)!.absoluteURL))
            } else {
                // Keep the local controls locked even if the network prevented account sign-out.
                self.accountLabel?.stringValue = "Sign-out incomplete — retry"
                self.signOutButton?.isHidden = false
                let alert = NSAlert()
                alert.messageText = "Could not sign out of FloBama OS"
                alert.informativeText = "The desktop is locked. Reconnect to the internet and click Sign out again so the saved session is revoked."
                alert.runModal()
            }
        }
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
        if message.webView === cloudWeb, message.name == "desktopReady", message.frameInfo.isMainFrame,
           let url = message.frameInfo.request.url, trustedCloud(url), url.path == "/desktop" {
            refreshDesktopSession(); return
        }
        guard message.webView === localWeb, message.frameInfo.isMainFrame, message.frameInfo.request.url?.host == address.host,
              message.frameInfo.request.url?.port == address.port else { return }
        if message.name == "openLogs" { openLogs() }
        if message.name == "signOut" { signOut() }
        if message.name == "openRunner", authenticated, allowedModules.contains("wall") {
            requestLocal("control", ["action":"runnerOpen"]) { result in
            guard result?["ok"] as? Bool == true else { return }
            let candidates = [URL(fileURLWithPath:"/Applications/FloBama Local Runner.app"),
                FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications/FloBama Local Runner.app")]
            if let installed = candidates.first(where: { FileManager.default.fileExists(atPath:$0.path) }) {
                NSWorkspace.shared.open(installed)
            } else {
                let alert = NSAlert(); alert.messageText = "Local Runner is not installed"
                alert.informativeText = "Download and install FloBama Local Runner from Screens → Display devices, then return here."
                alert.runModal()
            }
            }
        }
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
        config.userContentController.add(self, name: "signOut")
        config.userContentController.add(self, name:"openRunner")
        config.userContentController.add(self, name: "copyDiagnostics")
        config.userContentController.add(self, name: "restartForUpdate")
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        localWeb = web
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 790),
                         styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        w.title = "FloBama OS"
        w.minSize = NSSize(width: 690, height: 560)
        // The cloud view is shared by login and all modules. WebKit keeps its persistent
        // cookie store across app restarts; the private loopback view never gets those cookies.
        let cloudConfig = WKWebViewConfiguration()
        cloudConfig.websiteDataStore = .default()
        cloudConfig.userContentController.add(self,name:"desktopReady")
        let remote = WKWebView(frame:.zero,configuration:cloudConfig)
        remote.navigationDelegate = self; remote.uiDelegate = self; cloudWeb = remote
        let cloudRoot = NSView(), root = NSView()
        cloudContainer = cloudRoot
        let back = NSButton(title:"‹ Desktop",target:self,action:#selector(home))
        backButton = back; back.isHidden = true
        let sign = NSButton(title:"Sign out",target:self,action:#selector(signOut))
        signOutButton = sign; sign.isHidden = true
        let account = NSTextField(labelWithString:"Sign in to FloBama OS"); accountLabel = account
        ([back,sign,account,remote] as [NSView]).forEach { $0.translatesAutoresizingMaskIntoConstraints = false; cloudRoot.addSubview($0) }
        NSLayoutConstraint.activate([
            back.leadingAnchor.constraint(equalTo:cloudRoot.leadingAnchor,constant:12),
            back.topAnchor.constraint(equalTo:cloudRoot.topAnchor,constant:7),
            sign.trailingAnchor.constraint(equalTo:cloudRoot.trailingAnchor,constant:-12),
            sign.centerYAnchor.constraint(equalTo:back.centerYAnchor),
            account.leadingAnchor.constraint(equalTo:back.trailingAnchor,constant:14),
            account.trailingAnchor.constraint(lessThanOrEqualTo:sign.leadingAnchor,constant:-10),
            account.centerYAnchor.constraint(equalTo:back.centerYAnchor),
            remote.topAnchor.constraint(equalTo:back.bottomAnchor,constant:7),
            remote.leadingAnchor.constraint(equalTo:cloudRoot.leadingAnchor),
            remote.trailingAnchor.constraint(equalTo:cloudRoot.trailingAnchor),
            remote.bottomAnchor.constraint(equalTo:cloudRoot.bottomAnchor)
        ])
        ([web,cloudRoot] as [NSView]).forEach { view in
            view.translatesAutoresizingMaskIntoConstraints = false; root.addSubview(view)
            NSLayoutConstraint.activate([view.topAnchor.constraint(equalTo:root.topAnchor),view.bottomAnchor.constraint(equalTo:root.bottomAnchor),
              view.leadingAnchor.constraint(equalTo:root.leadingAnchor),view.trailingAnchor.constraint(equalTo:root.trailingAnchor)])
        }
        web.isHidden = true
        w.contentView = root
        w.center()
        w.makeKeyAndOrderFront(nil)
        window = w
        showLogin()
        authTimer = Timer.scheduledTimer(timeInterval: 25, target:self, selector:#selector(refreshDesktopSession), userInfo:nil, repeats:true)
        NSApplication.shared.activate(ignoringOtherApps: true)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === cloudWeb { refreshDesktopSession() }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if webView === cloudWeb {
            guard let target = navigationAction.request.url else { decisionHandler(.cancel); return }
            if trustedCloud(target) {
                let loginPath = target.path == "/" || target.path == "/login" || target.path == "/server/login" ||
                    (target.path == "/wall" && target.query?.contains("reason=expired") == true)
                if loginPath && navigationAction.targetFrame?.isMainFrame == true {
                    decisionHandler(.cancel)
                    lockDesktop()
                    return
                }
                decisionHandler(.allow); return
            }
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
