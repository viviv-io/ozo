// The built-in browser: tabs of WKWebViews, so ozo pages, viviv-docs Parcels, design passes, the promo kit and tailnet
// links open here instead of the external browser. The owner's home base (6 Dec 2026: "make browser as easy to use as
// possible so I can start managing everything else there"): tabs, pins and the sidebar come back on relaunch (also
// after tools/hot.sh restarts the app), a blank tab is the new-tab page, and closed tabs can be reopened.
import Foundation
import WebKit
import SwiftUI

@MainActor
final class BrowserTab: NSObject, ObservableObject, Identifiable {
    let id = UUID()
    let web: WKWebView
    @Published var title = "New tab"
    @Published var url: URL?
    @Published var canBack = false
    @Published var canForward = false
    @Published var loading = false
    /** Pinned tabs sit first (at the top of the sidebar) and stay across relaunches like every tab. */
    @Published var pinned = false
    /** Reader mode is on for this page. */
    @Published var reader = false
    /** The link under the pointer: its text and address (a small preview at the bottom). */
    @Published var hover: (text: String, url: URL)?
    /** The page's sound is off (the floating browser's tabs start muted; see WebShared.muteJS). */
    @Published var muted = false
    /** A restored tab loads only when it is first shown, so relaunch is instant however many tabs there are. */
    private var restoreURL: URL?
    private var watch: [NSKeyValueObservation] = []
    var onChange: (() -> Void)?

    /** A tab with no page yet: it shows the new-tab page. */
    var blank: Bool { url == nil && restoreURL == nil && !loading }

    init(url: URL?, title: String? = nil, lazy: Bool = false, muted: Bool = false, config: WKWebViewConfiguration? = nil) {
        #if os(macOS)
        let w = StarWebView(frame: .zero, configuration: config ?? WebShared.config(muted: muted))
        web = w
        #else
        web = WKWebView(frame: .zero, configuration: config ?? WebShared.config(muted: muted))
        #endif
        self.muted = muted
        super.init()
        #if os(macOS)
        w.owner = self
        #endif
        WebShared.darken(web)
        watch = [
            web.observe(\.title) { [weak self] w, _ in Task { @MainActor in
                guard let self else { return }
                if let t = w.title, !t.isEmpty { self.title = t } else if let h = w.url?.host { self.title = h }
                self.onChange?()
            } },
            web.observe(\.url) { [weak self] w, _ in Task { @MainActor in
                guard let self else { return }
                if let u = w.url, u.scheme != "about" { self.url = u; self.reader = false; self.onChange?() }
            } },
            web.observe(\.canGoBack) { [weak self] w, _ in Task { @MainActor in self?.canBack = w.canGoBack } },
            web.observe(\.canGoForward) { [weak self] w, _ in Task { @MainActor in self?.canForward = w.canGoForward } },
            web.observe(\.isLoading) { [weak self] w, _ in Task { @MainActor in self?.loading = w.isLoading } },
        ]
        if let title { self.title = title }
        if let url {
            if lazy { restoreURL = url; self.url = url } else { web.load(URLRequest(url: url)) }
        }
    }

    /** Loads a restored tab the first time it is shown. */
    func wake() {
        guard let u = restoreURL else { return }
        restoreURL = nil
        web.load(URLRequest(url: u))
    }
    func load(_ u: URL) { restoreURL = nil; url = u; web.load(URLRequest(url: u)) }

    /** Sound on or off for this tab, now and on every page it loads next. */
    func setMuted(_ on: Bool) {
        muted = on
        WebShared.installScripts(web.configuration.userContentController, muted: on)
        web.evaluateJavaScript("window.__starfieldMute&&window.__starfieldMute(\(on))", completionHandler: nil)
    }

    /** Typed text → a URL (kept for callers that only want an address). */
    static func address(_ text: String) -> URL? {
        switch BarLogic.classify(text) { case .address(let u): return u; default: return nil }
    }
}

/** A page kept on the new-tab page: a pin (the owner's, editable) or a recent visit. */
struct SavedPage: Codable, Hashable, Identifiable {
    var title: String
    var url: URL
    var id: String { url.absoluteString }
}

@MainActor
final class Browser: NSObject, ObservableObject, WKUIDelegate, WKNavigationDelegate {
    @Published var tabs: [BrowserTab] = []
    @Published var current: UUID? { didSet { active?.wake(); save() } }
    /** Tabs down the side instead of along the top (remembered). */
    @Published var vertical = UserDefaults.standard.bool(forKey: "browser.vertical") { didSet { UserDefaults.standard.set(vertical, forKey: "browser.vertical") } }
    /** The assistant panel (⌘J). */
    @Published var assistantOpen = false
    /** The bar as a floating panel over the page (⌘L, ⌘⇧A for tabs only). */
    @Published var bar: BarScope?
    /** Bumped to put the cursor in the new-tab page's bar (⌘T, ⌘L on a blank tab). */
    @Published var focusBar = 0
    /** The QR scanner sheet (iPhone and iPad). */
    @Published var scanning = false
    @Published var pins: [SavedPage] = Browser.read("browser.pins") ?? Browser.defaultPins { didSet { Browser.write(pins, "browser.pins") } }
    @Published var recent: [SavedPage] = Browser.read("browser.recent") ?? [] { didSet { Browser.write(recent, "browser.recent") } }
    private(set) var closed: [SavedTab] = []
    /** Where a typed search goes (DuckDuckGo until he picks another). */
    @Published var engine = SearchEngine(rawValue: UserDefaults.standard.string(forKey: "searchEngine") ?? "") ?? .duckduckgo { didSet { UserDefaults.standard.set(engine.rawValue, forKey: "searchEngine") } }

    var active: BrowserTab? { tabs.first { $0.id == current } ?? tabs.last }

    struct SavedTab: Codable { var url: URL?; var title: String; var pinned: Bool }
    private struct Saved: Codable { var tabs: [SavedTab]; var current: Int? }

    override init() {
        super.init()
        restore()
    }

    // MARK: tabs

    @discardableResult
    func newTab(_ url: URL? = nil, title: String? = nil, lazy: Bool = false, pinned: Bool = false, select: Bool = true) -> BrowserTab {
        // ⌘T on an empty new tab doesn't pile up blanks: it goes back to the one already open.
        if url == nil, select, let b = tabs.first(where: { $0.blank }) { current = b.id; return b }
        let t = BrowserTab(url: url, title: title, lazy: lazy)
        t.pinned = pinned
        t.web.uiDelegate = self
        t.web.navigationDelegate = self
        t.onChange = { [weak self] in self?.save() }
        if pinned, let last = tabs.lastIndex(where: { $0.pinned }) { tabs.insert(t, at: last + 1) } else if pinned { tabs.insert(t, at: 0) } else { tabs.append(t) }
        if select { current = t.id } else { save() }
        return t
    }
    func close(_ id: UUID) {
        guard let i = tabs.firstIndex(where: { $0.id == id }) else { return }
        let t = tabs[i]
        if !t.blank { closed.append(SavedTab(url: t.url, title: t.title, pinned: t.pinned)); if closed.count > 25 { closed.removeFirst() } }
        tabs.remove(at: i)
        if current == id { current = tabs.isEmpty ? nil : tabs[min(i, tabs.count - 1)].id }
        save()
    }
    func closeActive() { if let t = active { close(t.id) } }
    /** Takes a tab from elsewhere (the floating browser) with its page as it is, and shows it. Sound comes back on. */
    func adopt(_ t: BrowserTab) {
        t.web.uiDelegate = self
        t.web.navigationDelegate = self
        t.onChange = { [weak self] in self?.save() }
        if t.muted { t.setMuted(false) }
        t.pinned = false
        tabs.append(t)
        current = t.id
    }
    /** Lets a tab go (to the floating browser or its own window) without adding it to the closed list. */
    func detach(_ id: UUID) -> BrowserTab? {
        guard let i = tabs.firstIndex(where: { $0.id == id }) else { return nil }
        let t = tabs.remove(at: i)
        t.onChange = nil
        if current == id { current = tabs.isEmpty ? nil : tabs[min(i, tabs.count - 1)].id }
        save()
        return t
    }
    /** ⌘⇧T: the last closed tab, back where it was. */
    func reopenClosed() {
        guard let s = closed.popLast() else { return }
        newTab(s.url, title: s.title, pinned: s.pinned)
    }
    var canReopen: Bool { !closed.isEmpty }
    func togglePin(_ t: BrowserTab) {
        t.pinned.toggle()
        tabs.sort { $0.pinned && !$1.pinned }
        save()
    }
    /** ⌘1…⌘8 the nth tab; ⌘9 the last (as in other browsers). */
    func select(number n: Int) {
        guard !tabs.isEmpty else { return }
        let i = n == 9 ? tabs.count - 1 : n - 1
        if tabs.indices.contains(i) { current = tabs[i].id }
    }
    func move(by d: Int) {
        guard let a = active, let i = tabs.firstIndex(where: { $0.id == a.id }), !tabs.isEmpty else { return }
        current = tabs[(i + d + tabs.count) % tabs.count].id
    }

    /** ⌘L: the bar. On a blank tab it is the new-tab page's own; on a page, the floating one with its address. */
    func openBar() {
        if let a = active, !a.blank { bar = .all(a.url?.absoluteString ?? "") } else { if active == nil { newTab(nil) }; focusBar += 1 }
    }

    /** Opens what the bar was given: in this tab when it is blank, else a new one. */
    func go(_ u: URL, newTab fresh: Bool = false) {
        if !fresh, let a = active { a.load(u) } else { newTab(u) }
    }
    func search(_ q: String) { if let u = engine.url(q) { go(u) } }

    // MARK: pins and recent

    static let defaultPins: [SavedPage] = []
    func isPinned(_ u: URL?) -> Bool { u.map { u in pins.contains { $0.url == u } } ?? false }
    func pinPage(_ t: BrowserTab) {
        guard let u = t.url else { return }
        if let i = pins.firstIndex(where: { $0.url == u }) { pins.remove(at: i) } else { pins.append(SavedPage(title: t.title, url: u)) }
    }
    func unpin(_ p: SavedPage) { pins.removeAll { $0 == p } }
    func movePin(_ p: SavedPage, by d: Int) {
        guard let i = pins.firstIndex(of: p) else { return }
        let j = i + d
        guard pins.indices.contains(j) else { return }
        pins.swapAt(i, j)
    }
    /** Visits per site (scheme, host and port): how the start page decides which tiles grow. */
    @Published var visits: [String: Int] = Browser.read("browser.visits") ?? [:] { didSet { Browser.write(visits, "browser.visits") } }
    static func origin(_ u: URL) -> String { "\(u.scheme ?? "")://\(u.host ?? "")\(u.port.map { ":\($0)" } ?? "")" }
    func visitCount(_ u: URL?) -> Int { u.map { visits[Browser.origin($0)] ?? 0 } ?? 0 }
    /** Adds a pin from a drop (a link or a tab dragged onto Favorites), at a place in the list. */
    func addPin(_ u: URL, title: String? = nil, at i: Int? = nil) {
        guard u.scheme == "http" || u.scheme == "https" else { return }
        let page = SavedPage(title: title ?? recent.first { $0.url == u }?.title ?? tabs.first { $0.url == u }?.title ?? BarLogic.shortHost(u), url: u)
        pins.removeAll { $0.url == u }
        pins.insert(page, at: min(max(0, i ?? pins.count), pins.count))
    }
    private func remember(_ w: WKWebView) {
        guard let u = w.url, u.scheme == "http" || u.scheme == "https" else { return }
        visits[Browser.origin(u), default: 0] += 1
        Thumbs.take(w, for: u)
        let title = (w.title?.isEmpty == false ? w.title! : u.host) ?? u.absoluteString
        recent.removeAll { $0.url == u }
        recent.insert(SavedPage(title: title, url: u), at: 0)
        if recent.count > 40 { recent.removeLast(recent.count - 40) }
    }
    func clearRecent() { recent = [] }

    // MARK: saving (every change, debounced: the hot-reload watcher kills the app without warning)

    private var saveWork: DispatchWorkItem?
    private var restoring = false
    func save() {
        guard !restoring else { return }
        saveWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.saveNow() }
        saveWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: w)
    }
    func saveNow() {
        let s = Saved(tabs: tabs.filter { !$0.blank || $0.pinned }.map { SavedTab(url: $0.url, title: $0.title, pinned: $0.pinned) },
                      current: tabs.firstIndex { $0.id == current })
        Browser.write(s, "browser.session")
    }
    private func restore() {
        guard let s: Saved = Browser.read("browser.session") else { return }
        restoring = true
        for t in s.tabs where t.url != nil { newTab(t.url, title: t.title, lazy: true, pinned: t.pinned, select: false) }
        restoring = false
        if let i = s.current, tabs.indices.contains(i) { current = tabs[i].id } else { current = tabs.last?.id }
    }
    static func read<T: Decodable>(_ key: String) -> T? { UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) } }
    static func write<T: Encodable>(_ v: T, _ key: String) { if let d = try? JSONEncoder().encode(v) { UserDefaults.standard.set(d, forKey: key) } }

    // MARK: page helpers

    /** Reader mode: the page's main text alone, in starfield's dark type (Parcels and docs read best this way). */
    func toggleReader(_ t: BrowserTab) {
        t.web.evaluateJavaScript(WebShared.readerJS) { r, _ in Task { @MainActor in t.reader = (r as? Bool) ?? false } }
    }
    /** The assistant's view of a tab: its title, address and the selected text, else the visible text (trimmed). */
    func pageText(_ t: BrowserTab, limit: Int = 6000) async -> String {
        let js = "(function(){var s=String(window.getSelection()||'').trim();if(s)return 'Selected text:\\n'+s.slice(0,\(limit));var m=document.querySelector('article')||document.querySelector('main')||document.body;return 'Visible text:\\n'+(m?m.innerText:'').slice(0,\(limit))})()"
        return await withCheckedContinuation { c in t.web.evaluateJavaScript(js) { r, _ in c.resume(returning: (r as? String) ?? "") } }
    }

    // MARK: WebKit

    /** target=_blank and window.open in the browser: a new tab here. */
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = action.request.url { newTab(u) }
        return nil
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { remember(webView) }
    /** A tab's page process went away: the same page again. */
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    /** Downloads (the promo kit's Download button, any file the page can't show) go to Downloads and the shelf. */
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        action.shouldPerformDownload ? .download : .allow
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        response.canShowMIMEType ? .allow : .download
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = WebShared.downloads }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = WebShared.downloads }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool { await Panels.confirm(message) }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async { _ = await Panels.confirm(message, okOnly: true) }

    func tab(for web: WKWebView?) -> BrowserTab? { tabs.first { $0.web === web } }
}

/** What the floating bar looks through: everything, or only the open tabs (⌘⇧A). */
enum BarScope: Equatable { case all(String), tabs }

enum WebShared {
    static let pool = WKProcessPool()
    static let downloads = Downloads()
    /** muted: nil for a page that never mutes; true or false for a tab with a mute toggle (its starting state). */
    static func config(muted: Bool? = nil) -> WKWebViewConfiguration {
        let c = WKWebViewConfiguration()
        c.processPool = pool
        c.websiteDataStore = .default()
        c.applicationNameForUserAgent = "viviv-command-station/1 starfield/1"
        c.userContentController.add(PinHandler(), name: "vivivPin")
        // Escape that the page didn't use itself (a dialog, an inline pane) goes back: see Escape.back.
        c.userContentController.add(NavHandler(), name: "starfieldNav")
        c.userContentController.add(SkyHandler(), name: "starfieldSky")
        c.userContentController.add(HoverHandler(), name: "starfieldHover")
        installScripts(c.userContentController, muted: muted)
        #if os(iOS)
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        #endif
        return c
    }
    static let escapeJS = "window.addEventListener('keydown',function(e){if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing){var t=e.target;if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.isContentEditable))return;if(document.getElementById('starfield-reader'))return;window.webkit.messageHandlers.starfieldNav.postMessage('escape')}});"
    /** The page scripts every tab gets, plus the mute script (starting muted or not) for tabs that have a mute toggle.
     *  Called again when a tab's sound changes, so the next page it loads starts the same way. */
    static func installScripts(_ u: WKUserContentController, muted: Bool?) {
        u.removeAllUserScripts()
        u.addUserScript(WKUserScript(source: escapeJS, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        u.addUserScript(WKUserScript(source: hoverJS, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        if let muted { u.addUserScript(WKUserScript(source: muteJS(muted), injectionTime: .atDocumentStart, forMainFrameOnly: false)) }
    }
    /** Mute for one tab, in every frame: audio and video elements are held muted (a page's own unmute is undone while
     *  muted) and Web Audio contexts are suspended (a page's resume waits until sound is back on). No private API. */
    static func muteJS(_ on: Bool) -> String {
        "(function(){if(window.__starfieldMute)return;var muted=\(on),ctxs=[];function el(e){try{if(muted)e.muted=true;else if(e.__sfMuted)e.muted=false;e.__sfMuted=muted}catch(x){}}function all(){try{document.querySelectorAll('audio,video').forEach(el)}catch(x){}ctxs.forEach(function(c){try{muted?c.__sfSuspend.call(c):c.__sfResume.call(c)}catch(x){}})}document.addEventListener('play',function(e){if(e.target&&'muted' in e.target)el(e.target)},true);document.addEventListener('volumechange',function(e){var t=e.target;if(muted&&t&&t.muted===false)t.muted=true},true);['AudioContext','webkitAudioContext'].forEach(function(n){var O=window[n];if(!O||O.__sf)return;var P=O.prototype,rs=P.resume,sp=P.suspend;P.resume=function(){return muted?Promise.resolve():rs.call(this)};function W(a){var c=a===undefined?new O():new O(a);c.__sfResume=rs;c.__sfSuspend=sp;ctxs.push(c);if(muted)try{sp.call(c)}catch(x){}return c}W.prototype=P;W.__sf=true;try{Object.setPrototypeOf(W,O)}catch(x){}window[n]=W});window.__starfieldMute=function(m){muted=!!m;all();return muted}})();"
    }
    /** Link previews: the link under the pointer (its text and address), sent to the app; nothing else. */
    static let hoverJS = "(function(){var last=null;function send(a){if(a===last)return;last=a;try{window.webkit.messageHandlers.starfieldHover.postMessage(a?{href:a.href,text:(a.getAttribute('aria-label')||a.title||a.innerText||'').trim().slice(0,120)}:null)}catch(e){}}document.addEventListener('mouseover',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;send(a&&/^https?:/.test(a.href)?a:null)},true);document.addEventListener('mouseleave',function(){send(null)})})();"
    /** Reader mode: the page's article (or main) copied into a calm dark column over the page; again to leave. */
    static let readerJS = """
    (function(){var id='starfield-reader',x=document.getElementById(id);if(x){x.remove();document.documentElement.style.overflow='';return false}
    var src=document.querySelector('article')||document.querySelector('main')||document.querySelector('[role=main]')||document.body;
    var d=document.createElement('div');d.id=id;d.setAttribute('role','document');d.setAttribute('aria-label','Reader');
    var inner=document.createElement('div');inner.className='sr-in';var h=document.createElement('p');h.className='sr-host';h.textContent=location.host+' · reader (Esc or the reader button to leave)';inner.appendChild(h);
    var body=src.cloneNode(true);body.querySelectorAll('script,style,nav,button,iframe,form,aside,svg,canvas,video,audio,[aria-hidden=true],[hidden]').forEach(function(e){e.remove()});inner.appendChild(body);d.appendChild(inner);
    var s=document.createElement('style');s.textContent='#starfield-reader{position:fixed;inset:0;z-index:2147483647;overflow:auto;background:#05050a;color:#e8e8f0;font:19px/1.7 ui-serif,"New York",Georgia,serif;-webkit-font-smoothing:antialiased}#starfield-reader .sr-in{max-width:68ch;margin:0 auto;padding:56px 28px 120px}#starfield-reader .sr-host{font:13px/1.4 ui-sans-serif,system-ui;color:#a99bff;letter-spacing:.02em;margin:0 0 28px}#starfield-reader *{background:transparent!important;color:inherit!important;max-width:100%!important;position:static!important;box-shadow:none!important;border-color:#2a2a3a!important}#starfield-reader h1,#starfield-reader h2,#starfield-reader h3{font-family:ui-sans-serif,system-ui;line-height:1.25;color:#fff!important;margin:1.6em 0 .5em}#starfield-reader a{color:#7cf3ff!important;text-decoration:underline}#starfield-reader code,#starfield-reader pre{font:15px/1.5 ui-monospace,Menlo,monospace;background:#11111a!important;border-radius:6px;padding:2px 5px;white-space:pre-wrap}#starfield-reader table{border-collapse:collapse;font-size:16px}#starfield-reader td,#starfield-reader th{border:1px solid #2a2a3a!important;padding:6px 8px}#starfield-reader img{height:auto;border-radius:8px}';d.appendChild(s);
    d.addEventListener('keydown',function(e){if(e.key==='Escape'){d.remove();document.documentElement.style.overflow=''}});d.tabIndex=-1;
    document.body.appendChild(d);document.documentElement.style.overflow='hidden';d.focus();return true})()
    """
    /** Never a white flash: the view is clear over the app's dark ground until the page paints. */
    @MainActor static func darken(_ w: WKWebView) {
        #if os(macOS)
        w.setValue(false, forKey: "drawsBackground")
        w.underPageBackgroundColor = .clear
        #else
        w.isOpaque = false
        w.backgroundColor = .clear
        w.scrollView.backgroundColor = .clear
        w.underPageBackgroundColor = .clear
        #endif
        w.allowsBackForwardNavigationGestures = true
        if #available(macOS 13.3, iOS 16.4, *) { w.isInspectable = true }
    }
}

/** A finished or running download, for the shelf at the bottom of the browser. */
struct DownloadItem: Identifiable, Equatable {
    let id: ObjectIdentifier
    let file: URL
    var done = false
    var failed = false
}

@MainActor
final class DownloadShelf: ObservableObject {
    static let shared = DownloadShelf()
    @Published var items: [DownloadItem] = []
    func add(_ id: ObjectIdentifier, _ file: URL) { items.insert(DownloadItem(id: id, file: file), at: 0); if items.count > 8 { items.removeLast() } }
    func finish(_ id: ObjectIdentifier, failed: Bool) {
        if let i = items.firstIndex(where: { $0.id == id }) { items[i].done = !failed; items[i].failed = failed }
    }
    func dismiss(_ d: DownloadItem) { items.removeAll { $0 == d } }
    func clear() { items.removeAll { $0.done || $0.failed } }
}

final class Downloads: NSObject, WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        #if os(macOS)
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!
        #else
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        #endif
        var dest = dir.appendingPathComponent(suggestedFilename)
        var n = 1
        while FileManager.default.fileExists(atPath: dest.path) {
            n += 1
            let ext = (suggestedFilename as NSString).pathExtension, stem = (suggestedFilename as NSString).deletingPathExtension
            dest = dir.appendingPathComponent(ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)")
        }
        let id = ObjectIdentifier(download), file = dest
        await MainActor.run { DownloadShelf.shared.add(id, file) }
        return dest
    }
    func downloadDidFinish(_ download: WKDownload) {
        let id = ObjectIdentifier(download)
        Task { @MainActor in DownloadShelf.shared.finish(id, failed: false) }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let id = ObjectIdentifier(download)
        Task { @MainActor in DownloadShelf.shared.finish(id, failed: true) }
    }
}

/** The link under the pointer, from the page (see WebShared.hoverJS). */
final class HoverHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard m.frameInfo.isMainFrame else { return }
        let b = m.body as? [String: Any]
        let u = (b?["href"] as? String).flatMap(URL.init(string:))
        let text = (b?["text"] as? String) ?? ""
        let web = m.webView
        Task { @MainActor in
            #if os(macOS)
            guard let t = Station.current?.browser.tab(for: web) ?? FloatBrowser.shared.tab(for: web) else { return }
            #else
            guard let t = Station.current?.browser.tab(for: web) else { return }
            #endif
            t.hover = u.map { (text, $0) }
        }
    }
}

/** The page's unused Escape: back inside the place (macOS; iOS uses the back button). */
final class NavHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard m.frameInfo.isMainFrame, (m.body as? String) == "escape" else { return }
        #if os(macOS)
        if m.webView?.window is FloatPanel || m.webView?.window?.identifier == FloatBrowser.windowID { return }   // the floating browser keeps its own Escape
        Task { @MainActor in if let s = Station.current { Escape.back(s) } }
        #endif
    }
}

/** The Command center's sky (src/command-station/sky, its bridge.ts): opening an event's item, and the waiting count. */
final class SkyHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard m.frameInfo.isMainFrame, let b = m.body as? [String: Any], let type = b["type"] as? String else { return }
        Task { @MainActor in
            guard let s = Station.current else { return }
            switch type {
            case "open": if let u = (b["url"] as? String).flatMap(URL.init(string:)), u.scheme == "http" || u.scheme == "https" { s.openFromSky(u) }
            case "count": if let n = b["count"] as? Int { s.setCounts(total: n) }
            #if os(macOS)
            // The web Command center's "Web stuff" rail: a docked link clicked inside the app opens in the floating browser.
            case "float": if let u = (b["url"] as? String).flatMap(URL.init(string:)), u.scheme == "http" || u.scheme == "https" { FloatBrowser.shared.open(u, activate: true) }
            case "rail": FloatBrowser.shared.reloadRail(force: true)
            #endif
            default: break
            }
        }
    }
}
