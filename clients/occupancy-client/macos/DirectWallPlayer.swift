import AppKit
import CoreGraphics
import WebKit

private final class WallOutputWindow: NSWindow {
    var escape: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown && event.keyCode == 53 { escape?(); return }
        super.sendEvent(event)
    }
}

// A display-only Safari view, not the privileged desktop dashboard. It never
// receives venue tokens, script handlers, a popup, or a main-page remote URL.
final class DirectWallPlayer: NSObject, WKNavigationDelegate {
    private var output: WallOutputWindow?
    private var web: WKWebView?
    private var address: URL?
    private var displayID: UInt32?
    private var pending: (([String: Any]) -> Void)?
    private var deadline: DispatchWorkItem?
    private var visible = false
    private(set) var statusMessage = "Direct LED player is closed."

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self,selector:#selector(layoutChanged),
            name:NSApplication.didChangeScreenParametersNotification,object:nil)
    }
    deinit { NotificationCenter.default.removeObserver(self) }

    private func screenID(_ screen: NSScreen) -> UInt32? {
        return (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value
    }
    private func screenName(_ screen: NSScreen) -> String {
        let scale = screen.backingScaleFactor
        return "\(screen.localizedName) · \(Int(screen.frame.width * scale))×\(Int(screen.frame.height * scale))"
    }

    private func selectable(_ screen:NSScreen) -> Bool {
        guard let id=screenID(screen),CGDisplayIsInMirrorSet(id)==0 else { return false }
        return true
    }

    func list() -> [String: Any] {
        let displays: [[String: Any]]=NSScreen.screens.compactMap { screen in
            guard let id=screenID(screen) else { return nil }
            let canOpen=selectable(screen)
            return ["id":String(id),"name":screenName(screen)+(canOpen ? "" : " (mirrored)"),
                    "main":id == CGMainDisplayID(),"selectable":canOpen]
        }
        return ["ok":true,"displays":displays,"activeID":visible ? (displayID.map { String($0) } ?? "") : "",
                "message":statusMessage]
    }

    func open(display id: UInt32, port: Int, reply: @escaping ([String: Any]) -> Void) {
        guard output == nil else { reply(["ok":false,"message":"Close the open LED player before choosing another display."]); return }
        guard let screen = NSScreen.screens.first(where:{screenID($0)==id}),selectable(screen),
              (1...65535).contains(port),let target=URL(string:"http://127.0.0.1:\(port)/wall") else {
            reply(["ok":false,"message":"The selected display is gone or mirrored. Use an extended display and refresh the list."]);return
        }

        let cfg=WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.mediaTypesRequiringUserActionForPlayback = []
        // Match the user-agent policy of a standard player. No credentials or
        // permission handlers are shared with the dashboard web view.
        let view=WKWebView(frame:.zero,configuration:cfg)
        let w=WallOutputWindow(contentRect:screen.frame,styleMask:.borderless,backing:.buffered,defer:false,screen:screen)
        w.setFrame(screen.frame,display:false)
        w.isReleasedWhenClosed=false
        w.backgroundColor = .black
        w.collectionBehavior=[.moveToActiveSpace,.fullScreenAuxiliary]
        w.level = .floating
        w.contentView=view
        w.escape={ [weak self] in self?.close("Direct LED player closed.") }
        view.navigationDelegate=self
        output=w;web=view;address=target;displayID=id;pending=reply
        statusMessage="Loading the Local Runner player…"
        let timeout=DispatchWorkItem { [weak self] in self?.close("Local Runner player did not load. Check that the Runner is running.") }
        deadline=timeout;DispatchQueue.main.asyncAfter(deadline:.now()+12,execute:timeout)
        view.load(URLRequest(url:target,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:10))
    }

    func close(_ message: String = "Direct LED player closed.") {
        statusMessage=message
        deadline?.cancel();deadline=nil
        let callback=pending;pending=nil
        web?.stopLoading();web?.navigationDelegate=nil;web=nil;address=nil
        let w=output;output=nil;displayID=nil;visible=false
        w?.close()
        callback?(["ok":false,"message":message])
    }

    @objc private func layoutChanged() {
        guard let id=displayID,let w=output else { return }
        guard let screen=NSScreen.screens.first(where:{screenID($0)==id}),selectable(screen) else {
            close("The selected LED display disconnected or became mirrored. The player was closed.");return
        }
        w.setFrame(screen.frame,display:visible)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard webView===web,let target=action.request.url,let frame=action.targetFrame else {decisionHandler(.cancel);return}
        if frame.isMainFrame {
            // Exact URL only; even a loopback redirect to another route is not allowed.
            decisionHandler(target==address ? .allow:.cancel)
        }else{
            // Existing Runner YouTube embeds, not new browser tabs or external main pages.
            let allowedHosts=["www.youtube.com","www.youtube-nocookie.com","youtube.com","youtube-nocookie.com"]
            let allowed=target.scheme=="https"&&target.path.hasPrefix("/embed/")&&allowedHosts.contains(target.host ?? "")
            decisionHandler(allowed||target.absoluteString=="about:blank" ? .allow:.cancel)
        }
    }

    func webView(_ webView:WKWebView,decidePolicyFor response:WKNavigationResponse,
                 decisionHandler:@escaping(WKNavigationResponsePolicy)->Void) {
        guard webView===web else { decisionHandler(.cancel);return }
        if response.isForMainFrame,(!(response.response is HTTPURLResponse) ||
           (response.response as? HTTPURLResponse)?.statusCode != 200 ||
           response.response.url != address || response.response.mimeType != "text/html") {
            decisionHandler(.cancel);close("Local Runner did not serve an LED player.");return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView===web,let w=output,let callback=pending,let id=displayID,
              let screen=NSScreen.screens.first(where:{screenID($0)==id}),selectable(screen) else { return }
        deadline?.cancel();deadline=nil;pending=nil;visible=true
        w.setFrame(screen.frame,display:true);w.makeKeyAndOrderFront(nil)
        statusMessage="Playing on "+screenName(screen)+". Press Escape or use Close LED player."
        callback(["ok":true,"message":statusMessage])
    }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
        if webView===web { close("Could not load the local LED player. Check Local Runner.") }
    }
    func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error) {
        if webView===web { close("The LED player stopped loading.") }
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
        if webView===web { close("The LED player's renderer stopped. Reopen the player from Settings.") }
    }
}
