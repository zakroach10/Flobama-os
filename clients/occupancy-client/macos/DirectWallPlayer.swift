import AppKit
import CoreGraphics
import ColorSync
import CryptoKit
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
    private var requiredStartupID: UInt32?
    private let startupKey = "DirectWallStartup3DTVDisplayUUID"
    private var pending: (([String: Any]) -> Void)?
    private var deadline: DispatchWorkItem?
    private var clockReading = false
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

    private func startupIdentity(_ screen: NSScreen) -> String? {
        guard screen.localizedName.trimmingCharacters(in: .whitespacesAndNewlines).caseInsensitiveCompare("3DTV") == .orderedSame,
              let id = screenID(screen), id != CGMainDisplayID(), selectable(screen),
              let uuid = CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue() else { return nil }
        return CFUUIDCreateString(nil, uuid) as String
    }

    var broadcastAppRunning: Bool {
        NSWorkspace.shared.runningApplications.contains { app in
            let name=(app.localizedName ?? "").lowercased()
            let bundle=(app.bundleIdentifier ?? "").lowercased()
            return !app.isTerminated && (name=="obs" || name=="obs studio" || name.hasPrefix("ecamm live") ||
                bundle.contains("obsproject") || bundle.contains("ecamm.live"))
        }
    }

    var startupEnabled: Bool { UserDefaults.standard.string(forKey:startupKey) != nil }

    func startupDisplayID() -> UInt32? {
        guard let saved=UserDefaults.standard.string(forKey:startupKey) else { return nil }
        let matches=NSScreen.screens.filter { startupIdentity($0)==saved }
        return matches.count==1 ? screenID(matches[0]) : nil
    }

    func setStartup(display id: UInt32?) -> [String: Any] {
        if let id=id {
            guard let screen=NSScreen.screens.first(where:{screenID($0)==id}),
                  let uuid=startupIdentity(screen),NSScreen.screens.filter({startupIdentity($0)==uuid}).count==1 else {
                return ["ok":false,"message":"Select the extended 3DTV display to enable startup."]
            }
            UserDefaults.standard.set(uuid,forKey:startupKey)
            statusMessage="3DTV startup saved. The paired Runner and wall player will start on the next authorized app launch."
        }else{
            UserDefaults.standard.removeObject(forKey:startupKey)
            statusMessage="3DTV startup disabled."
        }
        return list()
    }

    func noteStartup(_ message: String) { if output==nil { statusMessage=message } }

    func list() -> [String: Any] {
        let displays: [[String: Any]]=NSScreen.screens.compactMap { screen in
            guard let id=screenID(screen) else { return nil }
            let canOpen=selectable(screen)
            return ["id":String(id),"name":screenName(screen)+(canOpen ? "" : " (mirrored)"),
                    "main":id == CGMainDisplayID(),"selectable":canOpen,"startupEligible":startupIdentity(screen) != nil]
        }
        var message=statusMessage
        if visible,let w=output,let id=displayID {
            if !w.isVisible || w.screen.flatMap({ screenID($0) }) != id {
                message="The LED player is open but no longer visible on the selected display."
            } else if !w.occlusionState.contains(.visible) {
                message="macOS reports the LED player is covered or not currently visible."
            }
        }
        return ["ok":true,"displays":displays,"activeID":visible ? (displayID.map { String($0) } ?? "") : "",
                "message":message,"startupEnabled":startupEnabled,"startupDisplayID":startupDisplayID().map { String($0) } ?? ""]
    }

    // Read the active local player's playhead, never control or reconfigure the wall.
    func videoClock(reply: @escaping ([String: Any]) -> Void) {
        guard !clockReading,visible,let view=web,let target=address,view.url==target else { reply([:]);return }
        clockReading=true
        var finished=false
        let complete: ([String: Any])->Void = { result in
            guard !finished else { return }
            finished=true;self.clockReading=false
            reply(result)
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+0.85) { complete([:]) }
        view.evaluateJavaScript("""
            (() => {
              const video=document.querySelector('#stage > video');
              if (!video || video.readyState < 2 || video.seeking || !Number.isFinite(video.currentTime)) return null;
              return {source:video.currentSrc,position:video.currentTime,at:Date.now(),
                      playing:!video.paused && !video.ended && video.readyState >= 3};
            })()
            """) { value,error in
            guard error==nil,self.visible,self.web===view,view.url==target,
                  let row=value as? [String:Any],let source=row["source"] as? String,source.utf8.count<240,
                  let url=URL(string:source),url.scheme==target.scheme,url.host==target.host,url.port==target.port,
                  url.query==nil,url.fragment==nil,url.path.hasPrefix("/media/"),
                  let position=row["position"] as? Double,position.isFinite,position>=0,
                  let at=row["at"] as? Double,at.isFinite,
                  let playing=row["playing"] as? Bool else { complete([:]);return }
            let asset=String(url.path.dropFirst(7))
            guard asset.range(of:"^[A-Za-z0-9._-]{1,120}$",options:.regularExpression) != nil,
                  asset != ".",asset != ".." else { complete([:]);return }
            let key=SHA256.hash(data:Data(asset.utf8)).prefix(16).map{String(format:"%02x",Int($0))}.joined()
            complete(["key":key,"position":position,"at":at,"playing":playing])
        }
    }

    func open(display id: UInt32, port: Int, startup: Bool = false, reply: @escaping ([String: Any]) -> Void) {
        guard output == nil else { reply(["ok":false,"message":"Close the open LED player before choosing another display."]); return }
        guard !startup || (startupDisplayID()==id && !broadcastAppRunning) else { reply(["ok":false,"message":"3DTV startup stopped: the saved display is unavailable or OBS/Ecamm is open."]);return }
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
        w.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary]
        // Cover menu/status/Dock layers only where this borderless window is
        // placed. App-wide presentationOptions can hide chrome for operators.
        w.level = id == CGMainDisplayID() ? .floating : NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.statusWindow)) + 1)
        w.contentView=view
        w.escape={ [weak self] in self?.close("Direct LED player closed.") }
        view.navigationDelegate=self
        output=w;web=view;address=target;displayID=id;requiredStartupID=startup ? id : nil;pending=reply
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
        let w=output;output=nil;displayID=nil;requiredStartupID=nil;visible=false
        w?.close()
        callback?(["ok":false,"message":message])
    }

    @objc private func layoutChanged() {
        guard let id=displayID,let w=output else { return }
        guard requiredStartupID==nil || startupDisplayID()==id,
              let screen=NSScreen.screens.first(where:{screenID($0)==id}),selectable(screen) else {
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
        guard webView===web,let w=output,pending != nil,let id=displayID else { return }
        guard requiredStartupID==nil || startupDisplayID()==id,
              let screen=NSScreen.screens.first(where:{screenID($0)==id}),selectable(screen) else {
            close("The selected LED display is no longer available.");return
        }
        if requiredStartupID != nil && broadcastAppRunning {
            close("3DTV startup skipped: OBS or Ecamm is open on this Mac.");return
        }
        w.setFrame(screen.frame,display:true)
        w.orderFrontRegardless()
        if requiredStartupID==nil { w.makeKey() }
        w.setFrame(screen.frame,display:true)
        guard w.isVisible,let actual=w.screen,screenID(actual)==id else {
            close("macOS did not place the LED window on the selected display.");return
        }
        deadline?.cancel();deadline=nil
        let callback=pending;pending=nil;visible=true
        statusMessage="Playing on "+screenName(screen)+". Use Close LED player to stop."
        callback?(["ok":true,"message":statusMessage])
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
