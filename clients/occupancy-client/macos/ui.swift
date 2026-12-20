import AVFoundation
import AppKit
import WebKit
import Security
import Network

// Never persist access tokens or credentials in the HTML runtime or a
// configuration file. Only the native window can use the Keychain session.
private enum SessionKeychain {
    static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.flobama.os.native-session",
        kSecAttrAccount as String: "refresh-token"
    ]
    static func load() -> String? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    @discardableResult static func save(_ token: String) -> Bool {
        let value = Data(token.utf8)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: value] as CFDictionary)
        if status == errSecSuccess { return true }
        if status != errSecItemNotFound { return false }
        var item = query
        item[kSecValueData as String] = value
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }
    @discardableResult static func clear() -> Bool {
        let status = SecItemDelete(query as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }
}
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKUIDelegate {
    let address: URL
    let cloudOrigin = URL(string: "https://flobama-os.vercel.app")!
    private let redirects = NoRedirects()
    private var stageNetworkBrowser: NWBrowser?
    lazy var network: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 35
        config.httpShouldSetCookies = false
        return URLSession(configuration: config, delegate: redirects, delegateQueue: nil)
    }()
    var window: NSWindow?
    var localWeb: WKWebView?
    var loginView: NSView?
    var loginEmail = NSTextField(string: "")
    var loginPassword = NSSecureTextField(string: "")
    var loginButton: NSButton?
    var retryButton: NSButton?
    var loginStatus = NSTextField(wrappingLabelWithString: "")
    var authTimer: Timer?
    var accessToken: String?
    var refreshToken: String?
    var accessExpiresAt: TimeInterval = 0
    private let roomAudio = RoomAudio()
    var allowedModules = Set<String>()
    private var directWallAuthorized = false
    private let directWall = DirectWallPlayer()
    private var directWallOpening = false
    private var startupConsidered = false
    var authBusy = false
    var authenticated = false
    var lastGrantAt = Date.distantPast
    var generation = 0
    var localLoaded = false

    init(address: URL) { self.address = address }

    private func request(_ url: URL, _ payload: [String: Any]? = nil, token: String? = nil, local: Bool = false,
                         completion: @escaping (Int, [String: Any]?) -> Void) {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: (payload?["startup"] as? Bool == true && local) ? 40 : 20)
        if let payload = payload {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if local { request.setValue("http://127.0.0.1:\(address.port!)", forHTTPHeaderField: "Origin") }
            if let token = token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
            guard let data = try? JSONSerialization.data(withJSONObject: payload) else { completion(400,nil); return }
            request.httpBody = data
        }
        network.dataTask(with: request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let body = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            DispatchQueue.main.async { completion(status, body) }
        }.resume()
    }
    private func local(_ path: String, _ payload: [String: Any]? = nil, completion: @escaping ([String: Any]?) -> Void) {
        guard let url = URL(string:path,relativeTo:address)?.absoluteURL else { completion(nil); return }
        request(url,payload,local:true) { _, result in completion(result) }
    }
    private func cloud(_ path: String, _ payload: [String: Any], token: String? = nil, completion: @escaping (Int,[String:Any]?) -> Void) {
        guard ["/api/desktop/native-auth","/api/desktop/session","/api/desktop/venue"].contains(path),
              let url = URL(string:path,relativeTo:cloudOrigin)?.absoluteURL else { completion(400,nil); return }
        request(url,payload,token:token,completion:completion)
    }
    private func setBusy(_ busy: Bool) {
        authBusy = busy
        loginButton?.isEnabled = !busy
        retryButton?.isEnabled = !busy && refreshToken != nil
        loginEmail.isEnabled = !busy
        loginPassword.isEnabled = !busy
    }
    private func showLogin(_ message: String) {
        authenticated = false; allowedModules.removeAll(); directWallAuthorized = false; FloSyphonStop(); roomAudio.stop()
        localWeb?.isHidden = true; loginView?.isHidden = false
        // Drop all prior account data from the renderer, including its history.
        if localLoaded { localWeb?.stopLoading(); localWeb?.loadHTMLString("",baseURL:nil); localLoaded = false }
        window?.title = "FloBama OS — Sign in"
        loginStatus.stringValue = message
        retryButton?.isHidden = refreshToken == nil
        setBusy(false)
    }
    private func lock(_ message: String, forget: Bool = false) {
        generation += 1
        authenticated = false; accessToken = nil; accessExpiresAt = 0; lastGrantAt = .distantPast
        if forget { directWall.close("Direct LED player closed because the account signed out or lost access."); refreshToken = nil; SessionKeychain.clear() }
        local("control",["action":"desktopLock"]) { _ in }
        showLogin(message)
    }
    private func showDashboard() {
        guard let localWeb = localWeb else { return }
        loginView?.isHidden = true; localWeb.isHidden = false
        if !localLoaded { localLoaded = true; localWeb.load(URLRequest(url:address,cachePolicy:.reloadIgnoringLocalCacheData)) }
        window?.title = "FloBama OS"
    }
    private func acceptGrant(_ grant: String, generation started: Int) {
        local("control",["action":"desktopAuthorize","grant":grant]) { result in
            guard self.generation == started else { return }
            self.setBusy(false)
            if result?["ok"] as? Bool == true, let actor = result?["actor"] as? [String: Any] {
                self.allowedModules = Set(actor["modules"] as? [String] ?? [])
                if !self.allowedModules.contains("wall") { FloSyphonStop() }
                self.directWallAuthorized = self.allowedModules.contains("wall") && actor["configureRunner"] as? Bool == true
                if !self.directWallAuthorized { self.directWall.close("This account cannot manage direct LED output.") }
                self.lastGrantAt = Date()
                self.authenticated = true
                if self.allowedModules.contains("admin") && self.allowedModules.contains("cameras") { self.roomAudio.refresh() } else { self.roomAudio.stop() }
                self.showDashboard()
                self.openStartupWallOnce()
            } else {
                if !self.authenticated || Date().timeIntervalSince(self.lastGrantAt) > 100 {
                    self.lock("Could not verify the local desktop service. Retry saved sign-in.")
                }
            }
        }
    }
    private func authenticate(_ operation: String, fields: [String: Any]) {
        guard !authBusy else { return }
        setBusy(true)
        if !authenticated { loginStatus.stringValue = "Connecting securely to FloBama OS…" }
        let started = generation
        local("desktop-challenge") { challenge in
            guard self.generation == started else { return }
            guard let proof = challenge?["challenge"] as? String else {
                self.setBusy(false); self.loginStatus.stringValue = "Local service unavailable. Quit and reopen the app."; return
            }
            var body = fields; body["operation"] = operation; body["challenge"] = proof
            self.cloud("/api/desktop/native-auth",body) { code,result in
                guard self.generation == started else { return }
                if code == 200, result?["ok"] as? Bool == true,
                   let access = result?["accessToken"] as? String, let refresh = result?["refreshToken"] as? String,
                   let grant = result?["grant"] as? String, let expires = result?["expiresAt"] as? Double {
                    self.accessToken = access; self.refreshToken = refresh; self.accessExpiresAt = expires
                    if !SessionKeychain.save(refresh) {
                        let alert=NSAlert();alert.messageText="Session could not be saved in Keychain";alert.informativeText="FloBama OS can still run now, but you may need to sign in again next time. Check macOS Keychain access.";alert.runModal()
                    }
                    self.acceptGrant(grant,generation:started); return
                }
                self.setBusy(false)
                if code == 503, let rotated = result?["refreshToken"] as? String {
                    self.refreshToken=rotated;SessionKeychain.save(rotated)
                }
                let message = result?["message"] as? String ?? "Could not connect. Check your internet connection and retry."
                if code == 401 || code == 403 {
                    self.lock(message,forget:operation == "refresh"); return
                }
                if !self.authenticated || Date().timeIntervalSince(self.lastGrantAt) >= 100 {
                    self.lock(message)
                }
            }
        }
    }
    @objc func submitLogin() {
        let email = loginEmail.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
        let password = loginPassword.stringValue
        loginPassword.stringValue = ""
        guard !email.isEmpty, !password.isEmpty else { loginStatus.stringValue = "Enter your email and password."; return }
        // Switching accounts invalidates the previous local session.
        generation += 1; accessToken = nil; refreshToken = nil; SessionKeychain.clear()
        authenticate("login",fields:["email":email,"password":password])
    }
    @objc func retrySaved() {
        guard let token = refreshToken else { return }
        authenticate("refresh",fields:["refreshToken":token])
    }
    @objc func refreshDesktopSession() {
        guard !authBusy, authenticated else { return }
        guard let access = accessToken, Date().timeIntervalSince1970 + 90 < accessExpiresAt else { retrySaved(); return }
        setBusy(true)
        let started = generation
        local("desktop-challenge") { challenge in
            guard self.generation == started else { return }
            guard let proof = challenge?["challenge"] as? String else {
                self.setBusy(false)
                if Date().timeIntervalSince(self.lastGrantAt) >= 100 { self.lock("Local service disconnected. Retry saved sign-in.") }
                return
            }
            self.cloud("/api/desktop/session",["challenge":proof],token:access) { code,result in
                guard self.generation == started else { return }
                if code == 200, let grant = result?["grant"] as? String { self.acceptGrant(grant,generation:started); return }
                self.setBusy(false)
                if code == 401 { self.retrySaved(); return }
                if code == 403 { self.lock("Staff access was revoked.",forget:true); return }
                if Date().timeIntervalSince(self.lastGrantAt) >= 100 { self.lock("Server permissions could not be refreshed. Retry saved sign-in.") }
            }
        }
    }
    @objc func signOut() {
        let token = refreshToken
        lock("Signed out. Sign in to FloBama OS.",forget:true)
        if let token = token {
            // Best effort online revocation. Keychain deletion and local lock
            // happen immediately even when the network is unavailable.
            cloud("/api/desktop/native-auth",["operation":"logout","refreshToken":token]) { _,_ in }
        }
    }
    private func validLocal(_ message: WKScriptMessage) -> Bool {
        guard message.webView === localWeb, message.frameInfo.isMainFrame,
              let url=message.frameInfo.request.url, url.scheme==address.scheme,
              url.host==address.host, url.port==address.port else { return false }
        return url.path == address.path
    }
    private func openStartupWallOnce() {
        guard !startupConsidered else { return }
        guard directWallAuthorized,directWall.startupEnabled else { return }
        startupConsidered=true
        guard !directWall.broadcastAppRunning else {
            directWall.noteStartup("3DTV startup skipped: OBS or Ecamm is open on this Mac.")
            return
        }
        guard let id=directWall.startupDisplayID() else {
            directWall.noteStartup("Startup skipped: the saved extended 3DTV is unavailable.")
            return
        }
        prepareDirectWall(id,startup:true) { result in
            if result["ok"] as? Bool != true {
                self.directWall.noteStartup(result["message"] as? String ?? "3DTV startup skipped.")
            }
        }
    }

    private func prepareDirectWall(_ id: UInt32, startup: Bool = false, reply: @escaping ([String:Any])->Void) {
        guard !directWallOpening else { reply(["ok":false,"message":"The LED player is already opening."]);return }
        let started=generation
        directWallOpening=true
        local("control",["action":"directWallPrepare","startup":startup]) { result in
            guard self.generation==started,self.authenticated,self.directWallAuthorized,
                  Date().timeIntervalSince(self.lastGrantAt)<110,
                  result?["ok"] as? Bool==true,let port=result?["port"] as? Int else {
                self.directWallOpening=false
                reply(["ok":false,"message":result?["message"] as? String ?? "A paired, running Local Runner is required."])
                return
            }
            self.directWall.open(display:id,port:port,startup:startup){ response in
                self.directWallOpening=false
                reply(response)
            }
        }
    }

    // Start a real Bonjour browse from the visible window, not a short-lived
    // launch-agent child. Do not claim that we can force an OS permission prompt.
    private func checkStageLocalNetwork(reply: @escaping (Any?, String?) -> Void) {
        guard stageNetworkBrowser == nil else {
            reply(["state":"busy"],nil);return
        }
        let started=generation
        let browser=NWBrowser(for:.bonjour(type:"_ndi._tcp",domain:nil),using:.tcp)
        stageNetworkBrowser=browser
        var sawPolicyDenied=false
        func finish(_ status:String) {
            guard self.stageNetworkBrowser === browser else { return }
            self.stageNetworkBrowser=nil
            browser.stateUpdateHandler=nil
            browser.cancel()
            reply(["state":self.generation==started && self.authenticated ? status : "restricted"],nil)
        }
        browser.stateUpdateHandler={ state in
            switch state {
            case .ready:
                finish("ready")
            case .waiting(let error), .failed(let error):
                if case .dns(let code) = error, code == -65570 {
                    // The prompt may still be pending. Keep this process and browse alive.
                    sawPolicyDenied=true
                } else if case .failed = state {
                    finish("unknown")
                }
            case .cancelled:
                finish("unknown")
            default: break
            }
        }
        browser.start(queue:.main)
        DispatchQueue.main.asyncAfter(deadline:.now()+24) {
            finish(sawPolicyDenied ? "not-allowed" : "unknown")
        }
    }

    // Reply-style bridge: only structured data and a fixed application API,
    // no remote webview, arbitrary URLs, cookies, or exposed access tokens.
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        if message.name == "directWall" {
            guard validLocal(message), authenticated, directWallAuthorized,
                  Date().timeIntervalSince(lastGrantAt) < 110, let payload=message.body as? [String:Any],
                  let operation=payload["operation"] as? String else {
                replyHandler(["ok":false,"message":"Administrator Screens access is required."],nil);return
            }
            switch operation {
            case "list": replyHandler(directWall.list(),nil)
            case "close":
                guard !directWallOpening else { replyHandler(["ok":false,"message":"Wait for the LED player to open or time out."],nil);return }
                directWall.close(); replyHandler(directWall.list(),nil)
            case "open":
                guard !directWallOpening,let value=payload["displayId"] as? String,value.count<=10,let id=UInt32(value) else {
                    replyHandler(["ok":false,"message":"Choose an available display or wait for the pending player."],nil);return
                }
                prepareDirectWall(id){ response in replyHandler(response,nil) }
            case "startupEnable":
                guard let value=payload["displayId"] as? String,value.count<=10,let id=UInt32(value) else {
                    replyHandler(["ok":false,"message":"Select the extended 3DTV display."],nil);return
                }
                replyHandler(directWall.setStartup(display:id),nil)
            case "startupDisable":
                replyHandler(directWall.setStartup(display:nil),nil)
            default: replyHandler(["ok":false,"message":"Unsupported direct output operation."],nil)
            }
            return
        }
        if message.name == "directWallClock" {
            guard validLocal(message),authenticated,allowedModules.contains("wall"),
                  Date().timeIntervalSince(lastGrantAt)<110 else { replyHandler([:],nil);return }
            let started=generation
            directWall.videoClock { result in
                guard self.generation==started,self.authenticated,self.allowedModules.contains("wall"),
                      Date().timeIntervalSince(self.lastGrantAt)<110 else { replyHandler([:],nil);return }
                replyHandler(result,nil)
            }
            return
        }
        if message.name == "roomViewAudioInput" {
            guard validLocal(message), authenticated, allowedModules.contains("admin"),
                  allowedModules.contains("cameras"), Date().timeIntervalSince(lastGrantAt)<110,
                  let body=message.body as? [String: Any], let operation=body["operation"] as? String else {
                replyHandler(["ok":false,"message":"FloBama OS administrator access is required."],nil);return
            }
            if operation == "read" { replyHandler(roomAudio.settings(),nil);return }
            guard operation == "save", let id=body["id"] as? String, id.utf8.count <= 1024 else {
                replyHandler(["ok":false,"message":"Choose an available input or Off."],nil);return
            }
            if id.isEmpty { roomAudio.setInput("");replyHandler(roomAudio.settings(),nil);return }
            guard NSApp.isActive, window?.isVisible == true, RoomAudio.inputs().contains(where: { $0.uniqueID == id }) else {
                replyHandler(["ok":false,"message":"Select a connected audio input in the booth Mac window."],nil);return
            }
            let generationAtRequest = generation
            AVCaptureDevice.requestAccess(for:.audio) { allowed in
                DispatchQueue.main.async {
                    guard self.generation == generationAtRequest, self.authenticated, self.allowedModules.contains("admin"),
                          self.allowedModules.contains("cameras"), Date().timeIntervalSince(self.lastGrantAt)<110 else {
                        replyHandler(["ok":false,"message":"Sign in again before changing Room Cam audio."],nil);return
                    }
                    guard allowed else {
                        replyHandler(["ok":false,"message":"Allow FloBama OS microphone access in System Settings → Privacy & Security → Microphone, then try again."],nil);return
                    }
                    guard RoomAudio.inputs().contains(where: { $0.uniqueID == id }) else {
                        replyHandler(["ok":false,"message":"That input is no longer connected."],nil);return
                    }
                    self.roomAudio.setInput(id)
                    replyHandler(self.roomAudio.settings(),nil)
                }
            }
            return
        }
        if message.name == "roomViewExternalControl" {
            guard validLocal(message), authenticated, allowedModules.contains("admin"),
                  allowedModules.contains("cameras"), Date().timeIntervalSince(lastGrantAt)<110,
                  let operation=message.body as? String, ["read","block","allow"].contains(operation) else {
                replyHandler(["ok":false,"message":"FloBama OS administrator access is required."],nil);return
            }
            let fm=FileManager.default
            let dir=fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/FloBama Mac Camera",isDirectory:true)
            let file=dir.appendingPathComponent("external-control-disabled",isDirectory:false)
            do {
                if operation == "block" {
                    try fm.createDirectory(at:dir,withIntermediateDirectories:true)
                    try Data().write(to:file,options:.atomic)
                }else if operation == "allow" && fm.fileExists(atPath:file.path) {
                    try fm.removeItem(at:file)
                }
                replyHandler(["ok":true,"blocked":fm.fileExists(atPath:file.path)],nil)
            } catch {
                replyHandler(["ok":false,"message":"Could not save the local camera-control switch."],nil)
            }
            return
        }
        if message.name == "stageLocalNetwork" {
            guard validLocal(message), authenticated, NSApp.isActive, window?.isVisible==true,
                  allowedModules.contains("cameras"), allowedModules.contains("production"),
                  Date().timeIntervalSince(lastGrantAt)<110,
                  (message.body as? String) == "check" else {
                replyHandler(["state":"restricted"],nil);return
            }
            checkStageLocalNetwork(reply:replyHandler)
            return
        }
        if message.name == "syphonPreview" {
            guard validLocal(message), authenticated, allowedModules.contains("wall"),
                  Date().timeIntervalSince(lastGrantAt) < 110, let payload=message.body as? [String:Any],
                  let operation=payload["operation"] as? String else {
                FloSyphonStop(); replyHandler(["state":"restricted"],nil); return
            }
            switch operation {
            case "publishers": replyHandler(FloSyphonStatus(),nil)
            case "select":
                guard let id=payload["id"] as? String, !id.isEmpty, id.count<=120 else { replyHandler(["state":"no-publisher"],nil); return }
                replyHandler(FloSyphonSelect(id),nil)
            case "frame": replyHandler(FloSyphonFrame(),nil)
            case "stop": FloSyphonStop(); replyHandler(["state":"stopped"],nil)
            default: replyHandler(["state":"restricted"],nil)
            }
            return
        }
        guard message.name == "venueApi", validLocal(message), authenticated,
              Date().timeIntervalSince(lastGrantAt) < 110, let token=accessToken,
              let body=message.body as? [String:Any], let module=body["module"] as? String,
              allowedModules.contains(module), let op=body["operation"] as? String, op.count<=40,
              let serialized=try? JSONSerialization.data(withJSONObject:body), serialized.count<=16000 else {
            replyHandler(["ok":false,"message":"Sign in or check your tool permissions."],nil);return
        }
        let started=generation
        cloud("/api/desktop/venue",body,token:token) { code,result in
            guard self.generation == started, self.authenticated, self.allowedModules.contains(module) else {
                replyHandler(["ok":false,"message":"Account changed. Refresh venue state."],nil);return
            }
            // Never retry a mutation automatically: it may already have committed.
            if code == 401 { self.refreshDesktopSession() }
            replyHandler(result ?? ["ok":false,"message":"Could not confirm the operation. Refresh state before retrying."],nil)
        }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard validLocal(message) else { return }
        switch message.name {
        case "openLogs": openLogs()
        case "signOut": signOut()
        case "restartForUpdate": NSApplication.shared.terminate(nil)
        case "copyDiagnostics":
            if let value=message.body as? String,value.count<=2000 { NSPasteboard.general.clearContents();NSPasteboard.general.setString(value,forType:.string) }
        default: break
        }
    }
    @objc func openLogs() {
        let folder=FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/FloBamaOccupancy/logs",isDirectory:true)
        try? FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
        if !NSWorkspace.shared.open(folder) {
            let alert=NSAlert();alert.messageText="Unable to open logs";alert.informativeText=folder.path;alert.runModal()
        }
    }
    // WKWebView cancels JavaScript dialogs when the app does not implement them.
    // Keep operator confirmation in place and restrict it to our signed-in local UI.
    private func authorizedDialog(_ webView: WKWebView, _ frame: WKFrameInfo) -> NSWindow? {
        guard webView === localWeb, authenticated, frame.isMainFrame,
              let url=frame.request.url, url.scheme==address.scheme, url.host==address.host,
              url.port==address.port, url.path==address.path, let w=window,
              w.isVisible, webView.window === w, w.attachedSheet == nil else { return nil }
        return w
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard let w=authorizedDialog(webView,frame) else { completionHandler(false); return }
        let currentGeneration=generation
        let alert=NSAlert()
        alert.messageText="Confirm in FloBama OS"
        alert.informativeText=String(message.prefix(500))
        alert.addButton(withTitle:"Continue")
        let cancel=alert.addButton(withTitle:"Cancel")
        alert.buttons.first?.keyEquivalent=""
        cancel.keyEquivalent="\r"
        alert.beginSheetModal(for:w) { result in
            completionHandler(result == .alertFirstButtonReturn && self.authenticated && self.generation == currentGeneration)
        }
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard let w=authorizedDialog(webView,frame) else { completionHandler(nil); return }
        let currentGeneration=generation
        let alert=NSAlert()
        alert.messageText="FloBama OS"
        alert.informativeText=String(prompt.prefix(300))
        let input=NSTextField(frame:NSRect(x:0,y:0,width:275,height:24))
        input.stringValue=String((defaultText ?? "").prefix(500))
        alert.accessoryView=input
        alert.addButton(withTitle:"Continue")
        alert.addButton(withTitle:"Cancel")
        alert.window.initialFirstResponder=input
        alert.beginSheetModal(for:w) { result in
            guard result == .alertFirstButtonReturn, self.authenticated, self.generation == currentGeneration else { completionHandler(nil); return }
            completionHandler(String(input.stringValue.prefix(500)))
        }
    }
    func webView(_ webView: WKWebView,runOpenPanelWith parameters: WKOpenPanelParameters,initiatedByFrame frame: WKFrameInfo,completionHandler: @escaping ([URL]?) -> Void) {
        guard webView === localWeb,authenticated,frame.isMainFrame,frame.request.url?.path==address.path,
              frame.request.url?.host==address.host,frame.request.url?.port==address.port else {completionHandler(nil);return}
        let panel=NSOpenPanel();panel.canChooseFiles=true;panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
        if let w=window {panel.beginSheetModal(for:w){result in completionHandler(result == .OK ? panel.urls:nil)}} else {completionHandler(nil)}
    }
    func webView(_ webView: WKWebView,decidePolicyFor action: WKNavigationAction,decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        guard let target=action.request.url else {decisionHandler(.cancel);return}
        // No navigation to a cloud page, even from a malicious media link.
        let localTarget=target.scheme==address.scheme && target.host==address.host && target.port==address.port && target.path==address.path
        decisionHandler(localTarget || target.absoluteString=="about:blank" ? .allow:.cancel)
    }
    func webView(_ webView: WKWebView,didFailProvisionalNavigation navigation: WKNavigation!,withError error:Error) {
        if (error as NSError).code != NSURLErrorCancelled { lock("Local dashboard could not connect. Reopen FloBama OS or check logs.") }
    }
    func applicationWillTerminate(_ notification: Notification) { roomAudio.shutdown() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}

    private func makeLogin() -> NSView {
        let root=NSView();root.wantsLayer=true;root.layer?.backgroundColor=NSColor(calibratedRed:0.07,green:0.09,blue:0.10,alpha:1).cgColor
        let title=NSTextField(labelWithString:"FloBama OS");title.font=NSFont.boldSystemFont(ofSize:38);title.textColor = .white
        let subtitle=NSTextField(labelWithString:"Venue control station");subtitle.textColor=NSColor.lightGray;subtitle.font=NSFont.systemFont(ofSize:15)
        let emailLabel=NSTextField(labelWithString:"Email address");emailLabel.textColor = .white
        let passLabel=NSTextField(labelWithString:"Password");passLabel.textColor = .white
        loginEmail.placeholderString="you@example.com";loginEmail.font=NSFont.systemFont(ofSize:16);loginEmail.controlSize = .large
        loginPassword.placeholderString="Your FloBama OS password";loginPassword.font=NSFont.systemFont(ofSize:16);loginPassword.controlSize = .large
        loginEmail.isEditable=true;loginPassword.isEditable=true
        let button=NSButton(title:"Sign in",target:self,action:#selector(submitLogin));button.bezelStyle = .rounded;button.controlSize = .large;button.keyEquivalent="\r";loginButton=button
        let retry=NSButton(title:"Retry saved sign-in",target:self,action:#selector(retrySaved));retry.bezelStyle = .rounded;retryButton=retry
        loginStatus.textColor=NSColor.lightGray;loginStatus.maximumNumberOfLines=4
        let icon = NSImageView(image:NSApplication.shared.applicationIconImage);icon.imageScaling = .scaleProportionallyUpOrDown
        let stack=NSStackView(views:[icon,title,subtitle,emailLabel,loginEmail,passLabel,loginPassword,button,retry,loginStatus]);stack.orientation = .vertical;stack.alignment = .leading;stack.spacing=13
        stack.translatesAutoresizingMaskIntoConstraints=false;root.addSubview(stack)
        NSLayoutConstraint.activate([stack.centerXAnchor.constraint(equalTo:root.centerXAnchor),stack.centerYAnchor.constraint(equalTo:root.centerYAnchor),stack.widthAnchor.constraint(equalToConstant:350),icon.widthAnchor.constraint(equalToConstant:74),icon.heightAnchor.constraint(equalToConstant:74),loginEmail.widthAnchor.constraint(equalTo:stack.widthAnchor),loginPassword.widthAnchor.constraint(equalTo:stack.widthAnchor),button.widthAnchor.constraint(equalTo:stack.widthAnchor),retry.widthAnchor.constraint(equalTo:stack.widthAnchor),loginStatus.widthAnchor.constraint(equalTo:stack.widthAnchor)])
        return root
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApplication.shared.setActivationPolicy(.regular)
        let menu=NSMenu(),appItem=NSMenuItem(),appMenu=NSMenu();menu.addItem(appItem)
        let logs=NSMenuItem(title:"Open Logs",action:#selector(openLogs),keyEquivalent:"l");logs.target=self;appMenu.addItem(logs)
        let sign=NSMenuItem(title:"Sign out",action:#selector(signOut),keyEquivalent:"");sign.target=self;appMenu.addItem(sign)
        appMenu.addItem(NSMenuItem.separator());appMenu.addItem(NSMenuItem(title:"Quit FloBama OS",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q"));appItem.submenu=appMenu;NSApplication.shared.mainMenu=menu
        let config=WKWebViewConfiguration();config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = .audio
        for name in ["openLogs","signOut","copyDiagnostics","restartForUpdate"] { config.userContentController.add(self,name:name) }
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"stageLocalNetwork")
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"roomViewExternalControl")
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"roomViewAudioInput")
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"venueApi")
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"syphonPreview")
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"directWall")
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"directWallClock")
        let web=WKWebView(frame:.zero,configuration:config);web.navigationDelegate=self;web.uiDelegate=self;localWeb=web
        let w=NSWindow(contentRect:NSRect(x:0,y:0,width:1180,height:790),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        w.minSize=NSSize(width:690,height:600)
        let root=NSView(),login=makeLogin();loginView=login
        ([web,login] as [NSView]).forEach { view in
            view.translatesAutoresizingMaskIntoConstraints=false;root.addSubview(view)
            NSLayoutConstraint.activate([view.topAnchor.constraint(equalTo:root.topAnchor),view.bottomAnchor.constraint(equalTo:root.bottomAnchor),view.leadingAnchor.constraint(equalTo:root.leadingAnchor),view.trailingAnchor.constraint(equalTo:root.trailingAnchor)])
        }
        w.contentView=root;w.center();w.makeKeyAndOrderFront(nil);window=w
        refreshToken=SessionKeychain.load()
        showLogin(refreshToken==nil ? "Sign in using your FloBama OS staff account." : "Restoring your saved session…")
        if refreshToken != nil { retrySaved() }
        authTimer=Timer.scheduledTimer(timeInterval:25,target:self,selector:#selector(refreshDesktopSession),userInfo:nil,repeats:true)
        NSApplication.shared.activate(ignoringOtherApps:true)
    }
}

guard CommandLine.arguments.count==2,let address=URL(string:CommandLine.arguments[1]),address.scheme=="http",address.host=="127.0.0.1",address.port != nil else {
    fputs("Local dashboard URL missing.\n",stderr);exit(1)
}
let app=NSApplication.shared
let desktop=Desktop(address:address)
app.delegate=desktop
app.run()
