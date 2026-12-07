// SwiftUI around one WKWebView, on the Mac and on iOS.
import SwiftUI
import WebKit

#if os(macOS)
struct WebView: NSViewRepresentable {
    let web: WKWebView
    func makeNSView(context: Context) -> WKWebView { web }
    func updateNSView(_ v: WKWebView, context: Context) {}
}
#else
struct WebView: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> WKWebView { web }
    func updateUIView(_ v: WKWebView, context: Context) {}
}
#endif

/** A Command center place (Command, Promo, Streams): one page that keeps its place; every other link opens in the
 *  built-in browser, so nothing bounces to the external browser. */
@MainActor
final class PlacePage: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    let place: Place
    let web = WKWebView(frame: .zero, configuration: WebShared.config())
    weak var station: Station?
    @Published var failed: String?
    /** Designs: whether the view is on the inbox itself (not a pass opened full width). */
    @Published var atRoot = true
    private var loadedBase: URL?
    private var urlWatch: NSKeyValueObservation?

    init(place: Place, station: Station) {
        self.place = place
        self.station = station
        super.init()
        WebShared.darken(web)
        web.navigationDelegate = self
        web.uiDelegate = self
        #if os(macOS)
        // Our own pages' header band acts as the title bar: double-click zooms or minimises, a press drags the window.
        web.configuration.userContentController.add(PageChromeHandler(web: web), name: PageChrome.handler)
        web.configuration.userContentController.addUserScript(WKUserScript(source: PageChrome.js, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        // The Command center's Start voice queue card asks the app to open the session (VoiceQueue.swift).
        web.configuration.userContentController.addScriptMessageHandler(VoiceQueueHandler(), contentWorld: .page, name: VoiceQueue.handler)
        // Focus mode: the design queue grays the app's own chrome (FocusLogic.swift); never the page itself.
        if place == .picks { web.configuration.userContentController.add(FocusHandler(), name: FocusGray.handler) }
        #endif
        urlWatch = web.observe(\.url, options: [.new]) { [weak self] w, _ in
            let root = w.url.map { $0.path.isEmpty || $0.path == "/" } ?? true
            let u = w.url
            DispatchQueue.main.async {
                guard let self else { return }
                if self.atRoot != root { self.atRoot = root }
                // Remember the page (its #/ route too) so a relaunch comes back to it, not to the place's home.
                if let u, self.station?.staysInPlace(u, place: self.place) == true { self.station?.rememberPage(self.place, u) }
            }
        }
    }
    /** Back inside this place: the web view's history, else its home (the Designs inbox). False when already home. */
    @discardableResult func back() -> Bool {
        if atRoot && !(place != .picks && web.canGoBack) { return false }
        if web.canGoBack { web.goBack() } else if let u = station?.url(for: place) { web.load(URLRequest(url: u)) }
        return true
    }
    func load(force: Bool = false) {
        guard let s = station, let home = s.url(for: place) else { return }
        if !force, loadedBase == s.base, web.url != nil { return }
        loadedBase = s.base
        failed = nil
        // The page it was on (now, or at the last launch) when it is on the same server; else the place's home.
        let u = LaunchState.resume(web.url?.absoluteString ?? s.launch.pages[place.rawValue], home: home) ?? home
        web.load(URLRequest(url: u))
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let u = action.request.url, let s = station else { return .allow }
        if u.scheme == "about" || u.scheme == "blob" || u.scheme == "data" { return .allow }
        if action.targetFrame?.isMainFrame == false { return .allow }
        if s.staysInPlace(u, place: place) { return .allow }
        if action.navigationType == .other && webView.url == nil { return .allow }
        s.open(u)
        return .cancel
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = action.request.url, let s = station {
            // ozo's own pages ("/#/library") open in the browser too, on the same host.
            s.open(u)
        }
        return nil
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed = error.localizedDescription }
    /** The page's process went away (memory, a crash): load the same page again, never the place's home. */
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if webView.url != nil { webView.reload() } else { load(force: true) } }
    /** Our own pages (the Command center, the design queue) take the Look's glass; other sites are left alone. */
    func applyLook(solid: Bool) {
        let l = LookStore.shared
        let css = l.look.css(solid: solid, performance: l.performance)
        guard let data = try? JSONSerialization.data(withJSONObject: [css, l.performance ? "on" : "off"]), let args = String(data: data, encoding: .utf8) else { return }
        let js = "(function(a){var s=document.getElementById('starfield-look');if(!s){s=document.createElement('style');s.id='starfield-look';document.head.appendChild(s)}s.textContent=a[0];document.documentElement.dataset.performance=a[1]})(\(args))"
        web.evaluateJavaScript(js, completionHandler: nil)
    }
    /** A reload or a new page starts colourful: the queue asks again if it still wants the gray. */
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { if place == .picks { station?.focusGray = false } }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        failed = nil
        applyLook(solid: Panels.reduceTransparency)
        // Debug aid: `defaults write io.viviv.command-station StationDebug -bool YES` writes what each place shows.
        if UserDefaults.standard.bool(forKey: "StationDebug") {
            let place = place.rawValue
            DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
                webView.evaluateJavaScript("location.href + ' | ' + document.body.innerText.slice(0, 200)") { r, e in
                    let line = "\(place) frame=\(webView.frame) window=\(webView.window != nil) hidden=\(webView.isHidden) :: \(r ?? e ?? "nil")\n"
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent("command-station-debug.txt")
                    if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(line.data(using: .utf8)!); try? h.close() } else { try? line.write(to: url, atomically: true, encoding: .utf8) }
                }
            }
        }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await Panels.confirm(message)
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        _ = await Panels.confirm(message, okOnly: true)
    }
}

enum Panels {
    @MainActor static var reduceTransparency: Bool {
        #if os(macOS)
        NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        #else
        UIAccessibility.isReduceTransparencyEnabled
        #endif
    }
    @MainActor static func confirm(_ message: String, okOnly: Bool = false) async -> Bool {
        #if os(macOS)
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        if !okOnly { a.addButton(withTitle: "Cancel") }
        return a.runModal() == .alertFirstButtonReturn
        #else
        guard let root = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow?.rootViewController }).first else { return false }
        return await withCheckedContinuation { c in
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in c.resume(returning: true) })
            if !okOnly { a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in c.resume(returning: false) }) }
            var top = root; while let p = top.presentedViewController { top = p }
            top.present(a, animated: true)
        }
        #endif
    }
}
