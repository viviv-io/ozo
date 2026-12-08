#if os(macOS)
// One native window around one ozo page. window.open from a page (senes' second window, pops) becomes another of
// these, with its own title and its own remembered frame. Links that leave ozo open in the user's browser, and only
// when clicked.
import AppKit
import UniformTypeIdentifiers
import WebKit
import SwiftUI

final class PageWindow: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let web: WKWebView
    let isPopup: Bool
    private var watches: [NSKeyValueObservation] = []
    private var wanted: URL?
    private var retry: Timer?
    private var offline = false

    /// A window for `url`, or for a web view WebKit made for window.open (`web` given, it loads the request itself).
    init(url: URL?, web given: WKWebView? = nil, size: NSSize? = nil) {
        web = given ?? WKWebView(frame: .zero, configuration: WebConfig.make())
        isPopup = given != nil
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size ?? NSSize(width: 1280, height: 820)),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init(window: window)
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = Ground.color
        window.titlebarAppearsTransparent = true
        window.tabbingMode = .disallowed
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.minSize = NSSize(width: 480, height: 320)
        window.title = Origin.title(page: nil, url: url)
        WebConfig.dress(web)
        web.navigationDelegate = self
        web.uiDelegate = self
        window.contentView = web
        placeWindow(key: given == nil ? "ozo.window.main" : Origin.frameKey(url), size: size)
        if given == nil { addStamp(to: window) }
        watches.append(web.observe(\.title) { [weak self] _, _ in self?.retitle() })
        watches.append(web.observe(\.url) { [weak self] _, _ in self?.retitle(); self?.remember() })
        if given == nil, let url { load(url) }
    }
    required init?(coder: NSCoder) { fatalError() }

    /// The saved frame for this kind of window if there is one (and it isn't already taken by an open window),
    /// else the page's asked-for size, centred, cascaded off the window in front.
    private func placeWindow(key: String, size: NSSize?) {
        guard let w = window else { return }
        let taken = NSApp.windows.contains { $0 !== w && $0.isVisible && $0.frameAutosaveName == key }
        if !taken, w.setFrameUsingName(key) { w.setFrameAutosaveName(key); return }
        if let s = size { w.setContentSize(s) }
        if let front = NSApp.mainWindow ?? NSApp.windows.first(where: { $0 !== w && $0.isVisible }) {
            w.setFrameTopLeftPoint(w.cascadeTopLeft(from: NSPoint(x: front.frame.minX, y: front.frame.maxY)))
        } else { w.center() }
        if !taken { w.setFrameAutosaveName(key) }
    }

    /// The branch@commit stamp (BuildStamp.swift), small and dim at the right of the title bar.
    private func addStamp(to window: NSWindow) {
        StampModel.shared.start { Origin.base }
        let host = NSHostingView(rootView: StampLabel())
        host.frame = NSRect(x: 0, y: 0, width: 220, height: 22)
        let acc = NSTitlebarAccessoryViewController()
        acc.view = host
        acc.layoutAttribute = .trailing
        window.addTitlebarAccessoryViewController(acc)
    }

    func show() {
        // Never pull ozo in front of what you're typing in: only a window of an app that is already active comes forward.
        if NSApp.isActive { showWindow(nil) } else { window?.orderFront(nil) }
    }

    // MARK: loading

    func load(_ url: URL) {
        wanted = url
        web.load(URLRequest(url: url))
    }
    func reload(ignoringCache: Bool) {
        if offline, let u = wanted { load(u); return }
        if ignoringCache { web.reloadFromOrigin() } else { web.reload() }
    }
    func go(hash: String) {
        if offline || !Origin.isOwn(web.url) { load(URL(string: "#" + hash, relativeTo: Origin.base)!.absoluteURL); return }
        let js = "location.hash = \(MIDIBridge.encode([hash]).dropFirst().dropLast())"
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    private func retitle() {
        guard !offline else { return }
        window?.title = Origin.title(page: web.title, url: web.url)
    }
    /// The last page of the front main window, so ozo opens where you left it.
    private func remember() {
        guard !isPopup, !offline, let u = web.url, Origin.isOwn(u), window?.isKeyWindow ?? true else { return }
        UserDefaults.standard.set(u.absoluteString, forKey: "lastURL")
    }

    /// The server isn't answering: a quiet dark page that says how to start it, trying again every 2 s.
    private func showOffline(_ error: Error) {
        offline = true
        window?.title = "ozo · waiting for the server"
        let hint = Origin.isDev ? "devhot up" : "cd ozo &amp;&amp; OZO_PORT=\(Origin.offlinePort) bun server/index.ts"
        let html = """
        <!doctype html><meta charset=utf-8><style>html,body{margin:0;height:100%;background:\(Ground.css);color:#c9c9d6;font:15px/1.5 -apple-system,system-ui;display:grid;place-items:center}
        main{max-width:520px;padding:32px;text-align:left}h1{font-size:20px;color:#fff;margin:0 0 8px}code{font:13px ui-monospace,Menlo;color:#a99bff}
        p{margin:6px 0}.dim{color:#77778a;font-size:13px}</style><main><h1>ozo is waiting for its server</h1>
        <p>\((wanted ?? Origin.base).host ?? ""):\((wanted ?? Origin.base).port ?? 0) isn't answering. It will open on its own as soon as it does.</p>
        <p>Start it: <code>\(hint)</code></p><p class=dim>\(error.localizedDescription)</p></main>
        """
        web.loadHTMLString(html, baseURL: nil)
        retry?.invalidate()
        retry = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.probe() }
    }
    private func probe() {
        guard let u = wanted else { return }
        var r = URLRequest(url: u, timeoutInterval: 1.5); r.httpMethod = "HEAD"
        URLSession.shared.dataTask(with: r) { [weak self] _, resp, _ in
            guard resp != nil else { return }
            DispatchQueue.main.async { guard let self, self.offline else { return }; self.retry?.invalidate(); self.offline = false; self.load(u) }
        }.resume()
    }

    // MARK: navigation

    private func userClicked(_ a: WKNavigationAction) -> Bool {
        if a.navigationType == .linkActivated { return true }
        let sel = NSSelectorFromString("_isUserInitiated")
        return a.responds(to: sel) && (a.value(forKey: "_isUserInitiated") as? Bool ?? false)
    }
    private func openOutside(_ u: URL, _ a: WKNavigationAction) {
        guard userClicked(a), let s = u.scheme, ["http", "https", "mailto"].contains(s) else { return }
        NSWorkspace.shared.open(u)
    }

    func webView(_ webView: WKWebView, decidePolicyFor a: WKNavigationAction, preferences: WKWebpagePreferences) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        if a.shouldPerformDownload { return (.download, preferences) }
        guard let u = a.request.url else { return (.allow, preferences) }
        if ["about", "blob", "data", "javascript"].contains(u.scheme ?? "") { return (.allow, preferences) }
        if a.targetFrame?.isMainFrame == false { return (.allow, preferences) }
        if Origin.isOwn(u) { return (.allow, preferences) }
        openOutside(u, a)
        return (.cancel, preferences)
    }
    func webView(_ webView: WKWebView, decidePolicyFor r: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        r.canShowMIMEType ? .allow : .download
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.domain == NSURLErrorDomain, [NSURLErrorCannotConnectToHost, NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorCannotFindHost].contains(e.code) {
            showOffline(error)
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { retitle() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if let u = wanted ?? webView.url { load(u) } }

    // MARK: windows from the page

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        let u = a.request.url
        if let u, !u.absoluteString.isEmpty, u.scheme != "about", !Origin.isOwn(u) { openOutside(u, a); return nil }
        var size: NSSize?
        if let w = f.width?.doubleValue, let h = f.height?.doubleValue, w > 0, h > 0 { size = NSSize(width: w, height: h) }
        WebConfig.unthrottle(configuration.preferences)
        let new = WKWebView(frame: .zero, configuration: configuration)
        let pw = PageWindow(url: u, web: new, size: size)
        AppDelegate.shared.adopt(pw)
        pw.showWindow(nil)
        return new
    }
    func webViewDidClose(_ webView: WKWebView) { window?.close() }

    // MARK: permissions, panels

    /// The microphone for ozo's own pages without asking (macOS still asks once for the app). The camera asks.
    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        guard Origin.isOwn(origin) else { return .deny }
        return type == .microphone ? .grant : .prompt
    }
    func webView(_ webView: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = p.allowsMultipleSelection
        panel.canChooseDirectories = p.allowsDirectories
        panel.canChooseFiles = true
        guard let w = window else { return panel.runModal() == .OK ? panel.urls : nil }
        return await panel.beginSheetModal(for: w) == .OK ? panel.urls : nil
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        _ = await sheet(message, buttons: ["OK"])
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await sheet(message, buttons: ["OK", "Cancel"]) == .alertFirstButtonReturn
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        field.stringValue = defaultText ?? ""
        return await sheet(prompt, buttons: ["OK", "Cancel"], accessory: field) == .alertFirstButtonReturn ? field.stringValue : nil
    }
    private func sheet(_ text: String, buttons: [String], accessory: NSView? = nil) async -> NSApplication.ModalResponse {
        let a = NSAlert()
        a.messageText = text
        buttons.forEach { a.addButton(withTitle: $0) }
        a.accessoryView = accessory
        guard let w = window else { return a.runModal() }
        return await a.beginSheetModal(for: w)
    }

    // MARK: downloads (to ~/Downloads, never opened for you)

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        var url = dir.appendingPathComponent(suggestedFilename)
        let stem = url.deletingPathExtension().lastPathComponent, ext = url.pathExtension
        var n = 2
        while FileManager.default.fileExists(atPath: url.path) {
            url = dir.appendingPathComponent(ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)"); n += 1
        }
        return url
    }
    func downloadDidFinish(_ download: WKDownload) {
        DistributedNotificationCenter.default().post(name: .init("com.apple.DownloadFileFinished"), object: FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0].path)
    }

    // MARK: closing

    func windowWillClose(_ notification: Notification) {
        retry?.invalidate()
        // Leaving the page runs its pagehide (senes hands its song to the other window), then the window goes.
        web.load(URLRequest(url: URL(string: "about:blank")!))
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { AppDelegate.shared.drop(self) }
    }
    func windowDidBecomeKey(_ notification: Notification) { remember() }
}
#endif
