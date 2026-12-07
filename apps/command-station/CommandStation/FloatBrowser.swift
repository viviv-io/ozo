// The floating browser (Mac only), asked for on 7 Dec 2026: "a floating version of the browser with a side rail I can
// dock tabs to and expand so I can keep track of web stuff better in starfield on mac and desktop".
//   - A panel of its own tabs that floats above other apps' windows or not (one toggle, remembered), resizable, with its
//     frame remembered. ⌥⌘B shows or hides it; starfield://float?url=… (an agent, sent with `open -g`) opens a page in
//     it without taking focus; "Open Link in Floating Browser" on any link, "Move to floating browser" on any tab.
//   - A side rail: the open tabs, then the docked ones in fold groups (Sites, Cloudflare, Docs, Other), each with its
//     favicon, title and host. Dock and undock, drag to reorder or into another group, ⌥↑ / ⌥↓ on the selected one.
//     The docked list is ~/.config/ozo/web-rail.json (RailLogic.swift), shared with the web Command center's rail.
//   - Expand: the rail folds to icons or opens to titles; a tab goes out to a starfield tab or its own window, and back.
//   - Sound: every tab here starts muted, with a mute toggle per tab (WebShared.muteJS).
// The panel's tabs, rail width, float setting and whether it was showing come back on relaunch (FloatSession).
#if os(macOS)
import AppKit
import SwiftUI
import WebKit
import CryptoKit

/** A web view that adds "Open Link in Floating Browser" (in the panel: "Open Link in a starfield Tab") to a link's
 *  context menu. The link is the one under the pointer (BrowserTab.hover). */
final class StarWebView: WKWebView {
    weak var owner: BrowserTab?
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        super.willOpenMenu(menu, with: event)
        guard let i = menu.items.firstIndex(where: { $0.identifier?.rawValue == "WKMenuItemIdentifierOpenLinkInNewWindow" }),
              let u = owner?.hover?.url else { return }
        let inFloat = window is FloatPanel
        let item = NSMenuItem(title: inFloat ? "Open Link in a starfield Tab" : "Open Link in Floating Browser",
                              action: inFloat ? #selector(openMain(_:)) : #selector(openFloat(_:)), keyEquivalent: "")
        item.target = self
        item.representedObject = u
        menu.insertItem(item, at: i + 1)
    }
    @MainActor @objc func openFloat(_ s: NSMenuItem) { if let u = s.representedObject as? URL { FloatBrowser.shared.open(u, activate: true) } }
    @MainActor @objc func openMain(_ s: NSMenuItem) { if let u = s.representedObject as? URL { Station.current?.open(u); FloatBrowser.shared.showMain() } }
}

/** The floating panel: a normal titled window that can float above other apps and never hides when starfield isn't
 *  in front. */
final class FloatPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
    func float(_ on: Bool) {
        isFloatingPanel = on
        level = on ? .floating : .normal
    }
}

@MainActor
final class FloatBrowser: NSObject, ObservableObject, WKUIDelegate, WKNavigationDelegate, NSWindowDelegate {
    static let shared = FloatBrowser()
    /** Tabs expanded into their own window carry this identifier. */
    static let windowID = NSUserInterfaceItemIdentifier("starfield.float.window")

    @Published var tabs: [BrowserTab] = []
    @Published var current: UUID? { didSet { active?.wake(); save() } }
    @Published var rail = RailStore()
    @Published var railExpanded = true { didSet { save() } }
    @Published var onTop = true { didSet { panel?.float(onTop); save() } }
    @Published private(set) var shown = false
    @Published private(set) var isKey = false
    /** The docked item ⌥↑ / ⌥↓ moves (the last one clicked, or the one for the page in front). */
    @Published var selected: String?
    /** Bumped to put the cursor in the address field (⌘L, ⌘T). */
    @Published var focusAddress = 0
    @Published var railError: String?

    private(set) var panel: FloatPanel?
    private var windows: [UUID: (window: NSWindow, tab: BrowserTab)] = [:]
    private var leaving: Set<UUID> = []
    private var restored = false
    private var restoring = false
    private var railStamp: Date?
    private var poll: Timer?
    private var keys: Any?
    weak var station: Station?
    /** Opens starfield's main window when it was closed (set from a view that has openWindow). */
    var openMain: (() -> Void)?

    var active: BrowserTab? { tabs.first { $0.id == current } ?? tabs.last }
    func tab(for web: WKWebView?) -> BrowserTab? { tabs.first { $0.web === web } ?? windows.values.first { $0.tab.web === web }?.tab }

    // MARK: the panel

    /** Shows the panel. activate: the owner asked (a click, a shortcut) so it takes focus; an agent's request never does. */
    func show(activate: Bool) {
        let p = panel ?? makePanel()
        if tabs.isEmpty { newTab(nil, select: true) }
        if activate {
            NSApp.activate()
            p.makeKeyAndOrderFront(nil)
            if active?.blank == true { focusAddress += 1 }
        } else {
            p.orderFront(nil)
        }
        shown = true
        save()
    }
    func hide() { panel?.orderOut(nil); shown = false; save() }
    func toggle(activate: Bool) { if shown && panel?.isVisible == true { hide() } else { show(activate: activate) } }

    private func makePanel() -> FloatPanel {
        let p = FloatPanel(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 700), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        p.title = "Floating browser"
        p.titlebarAppearsTransparent = true
        p.isReleasedWhenClosed = false
        p.hidesOnDeactivate = false
        p.becomesKeyOnlyIfNeeded = false
        p.tabbingMode = .disallowed
        p.collectionBehavior = [.fullScreenAuxiliary, .managed]
        p.minSize = NSSize(width: 440, height: 320)
        p.appearance = NSAppearance(named: .darkAqua)
        p.backgroundColor = NSColor(red: 5 / 255, green: 5 / 255, blue: 10 / 255, alpha: 1)
        let root = FloatRoot(fb: self).environmentObject(station ?? Station.current!)
        p.contentView = NSHostingView(rootView: root)
        if !p.setFrameUsingName("starfield.float") { p.center() }
        p.setFrameAutosaveName("starfield.float")
        p.delegate = self
        p.float(onTop)
        panel = p
        // ⌥↑ / ⌥↓ move the selected docked tab, unless the cursor is in a page or a text field (where they belong to it).
        keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in
            guard let self, e.window === self.panel, e.modifierFlags.intersection(.deviceIndependentFlagsMask) == [.option, .numericPad] || e.modifierFlags.intersection(.deviceIndependentFlagsMask) == .option,
                  e.keyCode == 126 || e.keyCode == 125, let id = self.selected else { return e }
            let fr = self.panel?.firstResponder
            if fr is NSTextView { return e }
            if let v = fr as? NSView, sequence(first: v, next: { $0.superview }).contains(where: { $0 is WKWebView }) { return e }
            self.moveDocked(id, by: e.keyCode == 126 ? -1 : 1)
            return nil
        }
        return p
    }
    /** After a click in the rail: take the keyboard away from the page, so ⌥↑ / ⌥↓ reach the rail. */
    func railFocus() { panel?.makeFirstResponder(nil) }

    func windowDidBecomeKey(_ n: Notification) { if n.object as? NSWindow === panel { isKey = true } }
    func windowDidResignKey(_ n: Notification) { if n.object as? NSWindow === panel { isKey = false } }
    func windowWillClose(_ n: Notification) {
        guard let w = n.object as? NSWindow else { return }
        if w === panel { shown = false; isKey = false; save(); return }
        if let (id, entry) = windows.first(where: { $0.value.window === w }) {
            windows[id] = nil
            if !leaving.contains(id) { entry.tab.web.stopLoading(); entry.tab.web.loadHTMLString("", baseURL: nil) }
            leaving.remove(id)
            save()
        }
    }

    // MARK: tabs

    @discardableResult
    func newTab(_ url: URL?, title: String? = nil, lazy: Bool = false, muted: Bool = true, select: Bool = true) -> BrowserTab {
        if url == nil, select, let b = tabs.first(where: { $0.blank }) { current = b.id; return b }
        let t = BrowserTab(url: url, title: title, lazy: lazy, muted: muted)
        hook(t)
        tabs.append(t)
        if select { current = t.id } else { save() }
        return t
    }
    private func hook(_ t: BrowserTab) {
        t.web.uiDelegate = self
        t.web.navigationDelegate = self
        t.onChange = { [weak self] in self?.save() }
    }
    /** Opens a page here: the tab already showing it if there is one, else a new (muted) tab. */
    func open(_ u: URL, activate: Bool) {
        if let t = tabs.first(where: { $0.url.map { RailStore.key($0.absoluteString) } == RailStore.key(u.absoluteString) }) { current = t.id }
        else if let b = active, b.blank { b.load(u) }
        else { newTab(u) }
        selected = rail.item(for: u.absoluteString)?.id ?? selected
        show(activate: activate)
    }
    func close(_ id: UUID) {
        guard let i = tabs.firstIndex(where: { $0.id == id }) else { return }
        let t = tabs.remove(at: i)
        t.onChange = nil
        t.web.stopLoading()
        if current == id { current = tabs.isEmpty ? nil : tabs[min(i, tabs.count - 1)].id }
        save()
    }
    func closeActive() { if let t = active { close(t.id) } }
    func toggleMute(_ t: BrowserTab) { t.setMuted(!t.muted); save() }
    /** Opens what was typed in the address field: an address, else a search with the browser's engine. */
    func go(_ text: String, in t: BrowserTab?) {
        let u: URL?
        switch BarLogic.classify(text) {
        case .address(let a): u = a
        case .words(let w): u = (station?.browser.engine ?? .duckduckgo).url(w)
        case .empty, .command: u = nil
        }
        guard let u else { return }
        if let t { t.load(u) } else { newTab(u) }
    }

    // MARK: expand and back

    /** Brings starfield's main window forward (the owner asked: a click or a menu item). */
    func showMain() {
        NSApp.activate()
        if let w = NSApp.windows.first(where: { $0.identifier?.rawValue.hasPrefix("main") == true && !($0 is NSPanel) }) { w.makeKeyAndOrderFront(nil) } else { openMain?() }
    }
    /** The tab, page and history as they are, out of the panel into a starfield tab (sound comes back on there). */
    func expandToMain(_ t: BrowserTab) {
        guard let s = station, let i = tabs.firstIndex(where: { $0.id == t.id }) else { return }
        tabs.remove(at: i)
        if current == t.id { current = tabs.isEmpty ? nil : tabs[min(i, tabs.count - 1)].id }
        s.browser.adopt(t)
        s.place = .browser
        save()
        showMain()
    }
    /** A starfield tab into the panel (muted, as every tab here starts). */
    func takeFromMain(_ t: BrowserTab) {
        guard let s = station, let x = s.browser.detach(t.id) else { return }
        adopt(x)
        show(activate: true)
    }
    private func adopt(_ t: BrowserTab) {
        hook(t)
        if !t.muted { t.setMuted(true) }
        tabs.append(t)
        current = t.id
    }
    /** The tab in a window of its own, full size, from the panel or from a starfield tab. */
    func expandToWindow(_ t: BrowserTab) {
        if let i = tabs.firstIndex(where: { $0.id == t.id }) {
            tabs.remove(at: i)
            if current == t.id { current = tabs.isEmpty ? nil : tabs[min(i, tabs.count - 1)].id }
        } else if station?.browser.detach(t.id) == nil { return }
        hook(t)
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 800), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        w.identifier = FloatBrowser.windowID
        w.isReleasedWhenClosed = false
        w.titlebarAppearsTransparent = true
        w.tabbingMode = .disallowed
        w.appearance = NSAppearance(named: .darkAqua)
        w.backgroundColor = NSColor(red: 5 / 255, green: 5 / 255, blue: 10 / 255, alpha: 1)
        w.title = t.title
        w.contentView = NSHostingView(rootView: TabWindowView(tab: t, fb: self).environmentObject(station ?? Station.current!))
        w.delegate = self
        w.cascadeTopLeft(from: NSPoint(x: (panel?.frame.minX ?? 200) + 40, y: (panel?.frame.maxY ?? 800) - 40))
        windows[t.id] = (w, t)
        save()
        NSApp.activate()
        w.makeKeyAndOrderFront(nil)
    }
    /** From its own window back into the panel. */
    func backToPanel(_ t: BrowserTab) {
        guard let e = windows[t.id] else { return }
        leaving.insert(t.id)
        e.window.close()
        adopt(t)
        show(activate: true)
    }
    func windowTabToMain(_ t: BrowserTab) {
        guard let e = windows[t.id], let s = station else { return }
        leaving.insert(t.id)
        e.window.close()
        s.browser.adopt(t)
        s.place = .browser
        showMain()
    }
    /** The panel's title follows the tab in front; a tab's own window follows its tab. */
    func retitle(_ t: BrowserTab, home: TabHome) {
        switch home {
        case .floating: if t.id == active?.id { panel?.title = t.blank ? "Floating browser" : t.title }
        case .window: windows[t.id]?.window.title = t.title
        case .main: break
        }
    }
    func home(of t: BrowserTab) -> TabHome { windows[t.id] != nil ? .window : tabs.contains { $0.id == t.id } ? .floating : .main }

    // MARK: docking (the shared file)

    /** Reads the file again when it changed since the last read (the web rail docks there too). */
    func reloadRail(force: Bool = false) {
        let path = RailStore.defaultPath
        let stamp = (try? FileManager.default.attributesOfItem(atPath: path.path)[.modificationDate]) as? Date
        guard force || stamp != railStamp else { return }
        railStamp = stamp
        let r = RailStore.read(path)
        if r != rail { rail = r }
    }
    /** Every change starts from the file as it is now, so a change made in the web rail a moment ago is kept. */
    func changeRail(_ f: (inout RailStore) -> Void) {
        var r = RailStore.read()
        f(&r)
        rail = r
        do {
            try r.write()
            railStamp = (try? FileManager.default.attributesOfItem(atPath: RailStore.defaultPath.path)[.modificationDate]) as? Date
            railError = nil
        } catch { railError = "Could not save the docked tabs: \(error.localizedDescription)" }
    }
    func isDocked(_ t: BrowserTab) -> Bool { rail.isDocked(t.url?.absoluteString) }
    func dock(_ t: BrowserTab, group: String? = nil) {
        guard let u = t.url, u.scheme == "http" || u.scheme == "https" else { return }
        changeRail { r in selected = r.dock(url: u.absoluteString, title: t.title, group: group).id }
    }
    func toggleDock(_ t: BrowserTab) {
        if let it = rail.item(for: t.url?.absoluteString) { undock(it.id) } else { dock(t) }
    }
    func undock(_ id: String) { changeRail { $0.undock(id) }; if selected == id { selected = nil } }
    func moveDocked(_ id: String, by d: Int) { changeRail { $0.move(id, by: d) }; selected = id }
    func setGroup(_ id: String, _ g: String) { changeRail { $0.setGroup(id, g) } }
    func toggleFold(_ g: String) { changeRail { $0.toggleFold(g) } }
    func openTab(for item: RailItem) -> BrowserTab? { tabs.first { $0.url.map { RailStore.key($0.absoluteString) } == RailStore.key(item.url) } }
    func openDocked(_ item: RailItem) {
        selected = item.id
        if let t = openTab(for: item) { current = t.id } else if let u = URL(string: item.url) { newTab(u, title: item.title) }
        railFocus()
    }
    /** A drop on the rail: a docked item ("dock:<id>"), an open tab ("tab:<uuid>") or a link, put before `target`
     *  (taking its group) or at the end of `group`. */
    @discardableResult
    func drop(_ payloads: [String], before target: String?, group: String?) -> Bool {
        var did = false
        for s in payloads {
            if s.hasPrefix("dock:") {
                let id = String(s.dropFirst(5))
                changeRail { $0.move(id, before: target, group: group) }; selected = id; did = true
            } else if s.hasPrefix("tab:"), let t = tabs.first(where: { $0.id.uuidString == String(s.dropFirst(4)) }), let u = t.url {
                changeRail { r in
                    let it = r.dock(url: u.absoluteString, title: t.title, group: group)
                    if target != nil || group != nil { r.move(it.id, before: target, group: group ?? it.group) }
                    selected = it.id
                }
                did = true
            } else if let u = URL(string: s.trimmingCharacters(in: .whitespacesAndNewlines)), u.scheme == "http" || u.scheme == "https", u.host != nil {
                changeRail { r in
                    let it = r.dock(url: u.absoluteString, title: BarLogic.shortHost(u), group: group)
                    if target != nil { r.move(it.id, before: target, group: nil) }
                    selected = it.id
                }
                did = true
            }
        }
        return did
    }

    // MARK: saving (debounced, like the main browser: the hot-reload watcher kills the app without warning)

    private var saveWork: DispatchWorkItem?
    func save() {
        guard !restoring else { return }
        saveWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.saveNow() }
        saveWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: w)
    }
    func saveNow() {
        // Tabs in their own windows come back into the panel on relaunch.
        let all = tabs + windows.values.map(\.tab)
        let s = FloatSession.make(tabs: all.map { FloatTabState(url: $0.url?.absoluteString, title: $0.title, muted: $0.muted) },
                                  current: tabs.firstIndex { $0.id == current }, railExpanded: railExpanded, onTop: onTop, shown: shown)
        Browser.write(s, "float.session")
    }
    /** Once, at launch: the panel's tabs (loaded when first shown), its settings, the docked list, and the panel itself
     *  if it was showing (in the background: a relaunch by the hot-reload watcher never takes focus). */
    func restore(_ s: Station) {
        guard !restored else { return }
        restored = true
        station = s
        reloadRail(force: true)
        poll = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in Task { @MainActor in FloatBrowser.shared.reloadRail() } }
        guard let saved: FloatSession = Browser.read("float.session") else { return }
        restoring = true
        railExpanded = saved.railExpanded
        onTop = saved.onTop
        for t in saved.tabs { if let u = t.url.flatMap(URL.init(string:)) { newTab(u, title: t.title, lazy: true, muted: t.muted, select: false) } }
        if let i = saved.current, tabs.indices.contains(i) { current = tabs[i].id }
        restoring = false
        if saved.shown { show(activate: false) }
    }

    // MARK: WebKit

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = action.request.url { newTab(u) }
        return nil
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Favicons.shared.learn(webView)
        if let t = tab(for: webView), let it = rail.item(for: t.url?.absoluteString), selected == nil { selected = it.id }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy { action.shouldPerformDownload ? .download : .allow }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy { response.canShowMIMEType ? .allow : .download }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = WebShared.downloads }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = WebShared.downloads }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool { await Panels.confirm(message) }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async { _ = await Panels.confirm(message, okOnly: true) }
}

/** Favicons for the rail: the icon a page names (read when it finishes loading), else the site's /favicon.ico. Asked
 *  of that site only, without cookies; kept in Caches. Nothing else is sent anywhere. */
@MainActor
final class Favicons: ObservableObject {
    static let shared = Favicons()
    @Published private(set) var images: [String: NSImage] = [:]
    private var asked: Set<String> = []
    private static let dir: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("starfield-favicons", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 6
        c.httpCookieAcceptPolicy = .never
        return URLSession(configuration: c)
    }()
    private static func file(_ k: String) -> URL {
        dir.appendingPathComponent(SHA256.hash(data: Data(k.utf8)).prefix(10).map { String(format: "%02x", $0) }.joined())
    }
    func image(_ raw: String?) -> NSImage? {
        guard let raw, let u = URL(string: raw), u.host != nil, u.scheme == "http" || u.scheme == "https" else { return nil }
        let k = Browser.origin(u)
        if let i = images[k] { return i }
        if asked.insert(k).inserted { DispatchQueue.main.async { self.fetch(k, from: nil, fresh: false) } }
        return nil
    }
    func learn(_ w: WKWebView) {
        guard let u = w.url, u.scheme == "http" || u.scheme == "https" else { return }
        let k = Browser.origin(u)
        asked.insert(k)
        w.evaluateJavaScript("(function(){var l=document.querySelector('link[rel~=\"icon\"][sizes=\"32x32\"],link[rel~=\"icon\"],link[rel=\"apple-touch-icon\"]');return l?l.href:''})()") { r, _ in
            Task { @MainActor in
                let icon = (r as? String).flatMap(URL.init(string:)).flatMap { ["http", "https", "data"].contains($0.scheme ?? "") ? $0 : nil }
                self.fetch(k, from: icon, fresh: true)
            }
        }
    }
    private func fetch(_ k: String, from icon: URL?, fresh: Bool) {
        let f = Favicons.file(k)
        if !fresh, let img = NSImage(contentsOf: f), img.isValid { images[k] = img; return }
        guard let src = icon ?? URL(string: k + "/favicon.ico") else { return }
        Task {
            let data: Data?
            if src.scheme == "data" { data = try? Data(contentsOf: src) } else {
                let r = try? await Favicons.session.data(from: src)
                data = (r?.1 as? HTTPURLResponse).map { $0.statusCode == 200 } == true ? r?.0 : nil
            }
            guard let d = data, d.count < 512_000, let img = NSImage(data: d), img.isValid, img.size.width > 0 else {
                if icon != nil { fetch(k, from: nil, fresh: false) }   // the named icon failed: try /favicon.ico
                return
            }
            try? d.write(to: f, options: .atomic)
            images[k] = img
        }
    }
}

// MARK: views

/** Hooks the floating browser to the app once the main window is up (Views.swift adds it to RootView). */
struct FloatHook: View {
    @EnvironmentObject var station: Station
    @Environment(\.openWindow) private var openWindow
    var body: some View {
        Color.clear.frame(width: 0, height: 0).accessibilityHidden(true)
            .onAppear {
                FloatBrowser.shared.openMain = { openWindow(id: "main") }
                FloatBrowser.shared.restore(station)
            }
    }
}

struct FloatRoot: View {
    @ObservedObject var fb: FloatBrowser
    var body: some View {
        HStack(spacing: 0) {
            FloatRail(fb: fb).frame(width: fb.railExpanded ? FloatSession.railFull : FloatSession.railIcons)
            Rectangle().fill(Star.line).frame(width: 1)
            Group {
                if let t = fb.active { FloatPage(tab: t, fb: fb, home: .floating).id(t.id) } else { BlankFloat(fb: fb, tab: nil) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Star.ground)
        .preferredColorScheme(.dark)
        .tint(Star.ecto)
    }
}

/** A favicon, or the tab's glyph until there is one. */
struct RailIcon: View {
    let url: String?
    @ObservedObject private var icons = Favicons.shared
    var body: some View {
        Group {
            if let i = icons.image(url) { Image(nsImage: i).resizable().interpolation(.high).aspectRatio(contentMode: .fit) }
            else { Image(systemName: tabSymbol(url.flatMap(URL.init(string:)))).font(.system(size: 11)).foregroundStyle(Star.ecto.opacity(0.85)) }
        }
        .frame(width: 16, height: 16)
        .accessibilityHidden(true)
    }
}

struct FloatRail: View {
    @ObservedObject var fb: FloatBrowser
    private var wide: Bool { fb.railExpanded }
    var body: some View {
        VStack(alignment: wide ? .leading : .center, spacing: 6) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    let open = fb.tabs.filter { !fb.isDocked($0) }
                    if !open.isEmpty {
                        if wide { RailHeading(text: "Open", count: open.count) }
                        ForEach(open) { t in RailTabRow(tab: t, fb: fb) }
                    }
                    ForEach(fb.rail.grouped(), id: \.group) { g in
                        if wide {
                            RailGroupHead(group: g.group, count: g.items.count, folded: fb.rail.isFolded(g.group), fb: fb)
                        } else {
                            Rectangle().fill(Star.line).frame(height: 1).padding(.vertical, 4).accessibilityHidden(true)
                        }
                        if !wide || !fb.rail.isFolded(g.group) {
                            ForEach(g.items) { it in RailDockRow(item: it, fb: fb) }
                        }
                    }
                    if fb.rail.items.isEmpty && wide {
                        Text("Dock a tab with its pin, or drag a tab or a link here. Docked tabs show in the Command center's Web stuff rail too.")
                            .font(.caption).foregroundStyle(.secondary).padding(8).fixedSize(horizontal: false, vertical: true)
                    }
                    if let e = fb.railError, wide { StarMissing(text: e).padding(8) }
                    Color.clear.frame(height: 40)   // room to drop at the end
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .dropDestination(for: String.self) { items, _ in fb.drop(items, before: nil, group: nil) }
        }
        .padding(.horizontal, wide ? 8 : 4).padding(.vertical, 8)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Tab rail")
    }

    @ViewBuilder private var header: some View {
        let collapse = StarIconButton(symbol: wide ? "sidebar.left" : "sidebar.right", label: wide ? "Collapse the rail to icons" : "Expand the rail", help: wide ? "Icons only" : "Show titles") { fb.railExpanded.toggle() }
        let plus = StarIconButton(symbol: "plus", label: "New tab", help: "New tab (⌘T)") { fb.newTab(nil); fb.focusAddress += 1 }
        let pin = StarIconButton(symbol: fb.onTop ? "pin.fill" : "pin", label: fb.onTop ? "Stop floating above other apps" : "Float above other apps", help: fb.onTop ? "Floating above other apps (click to stop)" : "Float above other apps", on: fb.onTop) { fb.onTop.toggle() }
        if wide {
            HStack(spacing: 2) { collapse; Spacer(minLength: 0); pin; plus }
        } else {
            VStack(spacing: 2) { collapse; plus; pin }
        }
    }
}

struct RailHeading: View {
    let text: String
    let count: Int
    var body: some View {
        HStack { Text(text).font(.caption.weight(.semibold)).foregroundStyle(.secondary); Spacer(); Text("\(count)").font(.caption2.monospacedDigit()).foregroundStyle(.tertiary) }
            .padding(.horizontal, 8).padding(.top, 6).padding(.bottom, 2)
            .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
    }
}

/** A fold group's heading: a button with a chevron (and a drop target that moves a tab into the group). */
struct RailGroupHead: View {
    let group: String
    let count: Int
    let folded: Bool
    @ObservedObject var fb: FloatBrowser
    var body: some View {
        Button { fb.toggleFold(group) } label: {
            HStack(spacing: 6) {
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(folded ? 0 : 90)).foregroundStyle(.secondary).frame(width: 12)
                Text(group).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                Text("\(count)").font(.caption2.monospacedDigit()).foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 8).frame(minHeight: 26).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.top, 6)
        .accessibilityLabel("\(group), \(count) docked")
        .accessibilityValue(folded ? "folded" : "open")
        .accessibilityHint(folded ? "Shows the group" : "Folds the group")
        .dropDestination(for: String.self) { items, _ in fb.drop(items, before: nil, group: group) }
    }
}

/** One row of the rail: favicon, title and host (icons only when the rail is collapsed). */
struct RailRow<Trailing: View>: View {
    let url: String?
    let title: String
    let active: Bool
    let open: Bool
    let selected: Bool
    let wide: Bool
    let action: () -> Void
    @ViewBuilder var trailing: () -> Trailing
    @State private var hovering = false
    var body: some View {
        HStack(spacing: 2) {
            Button(action: action) {
                HStack(spacing: 8) {
                    RailIcon(url: url)
                    if wide {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(title).font(.callout).lineLimit(1)
                            Text(url.flatMap(URL.init(string:)).map(BarLogic.shortHost) ?? "new tab").font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                }
                .padding(.leading, wide ? 8 : 0).frame(maxWidth: .infinity, minHeight: wide ? 38 : 34)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(url ?? title)
            if wide && (hovering || active) { trailing() }
        }
        .background(RoundedRectangle(cornerRadius: 8).fill(active ? Star.fillOn : hovering ? Star.fill : .clear))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(selected ? Star.ecto.opacity(0.45) : .clear))
        .overlay(alignment: .leading) {
            if open { Capsule().fill(active ? Star.ecto : Star.ecto.opacity(0.4)).frame(width: 3, height: active ? 18 : 8).offset(x: wide ? -5 : -3) }
        }
        .onHover { hovering = $0 }
    }
}

/** An open tab that isn't docked. */
struct RailTabRow: View {
    @ObservedObject var tab: BrowserTab
    @ObservedObject var fb: FloatBrowser
    var body: some View {
        let on = tab.id == fb.active?.id
        RailRow(url: tab.url?.absoluteString, title: tab.title, active: on, open: true, selected: false, wide: fb.railExpanded, action: { fb.current = tab.id; fb.railFocus() }) {
            StarIconButton(symbol: tab.muted ? "speaker.slash" : "speaker.wave.2", label: tab.muted ? "Turn sound on for \(tab.title)" : "Mute \(tab.title)", size: 26) { fb.toggleMute(tab) }
            if tab.url != nil { StarIconButton(symbol: "pin", label: "Dock \(tab.title) to the rail", size: 26) { fb.dock(tab) } }
            StarIconButton(symbol: "xmark", label: "Close \(tab.title)", size: 26) { fb.close(tab.id) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Open tab: \(tab.title)\(tab.muted ? ", muted" : "")")
        .accessibilityAddTraits(on ? .isSelected : [])
        .draggable("tab:\(tab.id.uuidString)")
        .contextMenu { FloatTabMenu(tab: tab, fb: fb) }
    }
}

/** A docked tab: opens (or shows) its page; a dot when it is open here. */
struct RailDockRow: View {
    let item: RailItem
    @ObservedObject var fb: FloatBrowser
    var body: some View {
        let t = fb.openTab(for: item)
        let on = t != nil && t?.id == fb.active?.id
        RailRow(url: item.url, title: t.map { $0.title.isEmpty ? item.title : $0.title } ?? item.title, active: on, open: t != nil, selected: fb.selected == item.id, wide: fb.railExpanded, action: { fb.openDocked(item) }) {
            if let t { MuteButton(tab: t, fb: fb) }
            StarIconButton(symbol: "pin.slash", label: "Undock \(item.title)", size: 26) { fb.undock(item.id) }
            if let t { StarIconButton(symbol: "xmark", label: "Close \(item.title)", size: 26) { fb.close(t.id) } }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Docked in \(item.group): \(item.title)\(t == nil ? "" : ", open")")
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityActions {
            Button("Move up") { fb.moveDocked(item.id, by: -1) }
            Button("Move down") { fb.moveDocked(item.id, by: 1) }
        }
        .draggable("dock:\(item.id)")
        .dropDestination(for: String.self) { items, _ in fb.drop(items, before: item.id, group: nil) }
        .contextMenu {
            Button("Open") { fb.openDocked(item) }
            Button("Move Up  ⌥↑") { fb.moveDocked(item.id, by: -1) }
            Button("Move Down  ⌥↓") { fb.moveDocked(item.id, by: 1) }
            Menu("Move to Group") { ForEach(fb.rail.groupOrder.filter { $0 != item.group }, id: \.self) { g in Button(g) { fb.setGroup(item.id, g) } } }
            Divider()
            if let t { FloatTabMenu(tab: t, fb: fb) } else {
                Button("Copy Link") { Clip.copy(item.url) }
            }
            Divider()
            Button("Undock") { fb.undock(item.id) }
        }
    }
}

struct MuteButton: View {
    @ObservedObject var tab: BrowserTab
    @ObservedObject var fb: FloatBrowser
    var body: some View {
        StarIconButton(symbol: tab.muted ? "speaker.slash" : "speaker.wave.2", label: tab.muted ? "Turn sound on for \(tab.title)" : "Mute \(tab.title)", size: 26, on: !tab.muted) { fb.toggleMute(tab) }
    }
}

struct FloatTabMenu: View {
    @ObservedObject var tab: BrowserTab
    @ObservedObject var fb: FloatBrowser
    var body: some View {
        Button(tab.muted ? "Turn Sound On" : "Mute") { fb.toggleMute(tab) }
        if tab.url != nil {
            if fb.isDocked(tab) { Button("Undock") { fb.toggleDock(tab) } } else {
                Menu("Dock to") { ForEach(RailStore.groups, id: \.self) { g in Button(g) { fb.dock(tab, group: g) } } }
            }
        }
        Divider()
        Button("Open in a starfield Tab") { fb.expandToMain(tab) }
        Button("Open in Its Own Window") { fb.expandToWindow(tab) }
        if let u = tab.url { Button("Copy Link") { Clip.copy(u.absoluteString) } }
        Divider()
        Button("Close Tab") { fb.close(tab.id) }
    }
}

/** A tab's page in the panel or in its own window: a compact toolbar over the page. */
struct FloatPage: View {
    @ObservedObject var tab: BrowserTab
    @ObservedObject var fb: FloatBrowser
    let home: TabHome
    var body: some View {
        VStack(spacing: 0) {
            FloatToolbar(tab: tab, fb: fb, home: home)
            Rectangle().fill(Star.line).frame(height: 1)
            if tab.blank { BlankFloat(fb: fb, tab: tab) } else {
                WebView(web: tab.web)
                    .overlay(alignment: .bottomLeading) {
                        if let h = tab.hover {
                            Text(BarLogic.shortHost(h.url) + h.url.path).font(.caption2.monospaced()).foregroundStyle(.secondary).lineLimit(1)
                                .padding(.horizontal, 8).padding(.vertical, 4)
                                .background(RoundedRectangle(cornerRadius: 6).fill(Star.ground.opacity(0.92)))
                                .overlay(RoundedRectangle(cornerRadius: 6).stroke(Star.line))
                                .padding(6).allowsHitTesting(false).accessibilityHidden(true)
                        }
                    }
            }
        }
        .onAppear { tab.wake(); retitle() }
        .onChange(of: tab.title) { retitle() }
    }
    private func retitle() { fb.retitle(tab, home: home) }
}

struct FloatToolbar: View {
    @ObservedObject var tab: BrowserTab
    @ObservedObject var fb: FloatBrowser
    let home: TabHome
    @State private var text = ""
    @FocusState private var editing: Bool
    var body: some View {
        HStack(spacing: 2) {
            StarIconButton(symbol: "chevron.backward", label: "Back", help: "Back (⌘[)") { tab.web.goBack() }.disabled(!tab.canBack)
            StarIconButton(symbol: "chevron.forward", label: "Forward", help: "Forward (⌘])") { tab.web.goForward() }.disabled(!tab.canForward)
            StarIconButton(symbol: tab.loading ? "xmark" : "arrow.clockwise", label: tab.loading ? "Stop" : "Reload", help: tab.loading ? "Stop" : "Reload (⌘R)") {
                if tab.loading { tab.web.stopLoading() } else { tab.web.reload() }
            }
            TextField("Address or search", text: $text)
                .textFieldStyle(.plain)
                .font(.callout)
                .focused($editing)
                .onSubmit { fb.go(text, in: tab); editing = false }
                .padding(.horizontal, 10).frame(minHeight: 28)
                .background(RoundedRectangle(cornerRadius: 8).fill(Star.fill))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(editing ? Star.ecto.opacity(0.5) : Star.line))
                .accessibilityLabel("Address")
            MuteButton(tab: tab, fb: fb)
            if tab.url != nil {
                StarIconButton(symbol: fb.isDocked(tab) ? "pin.fill" : "pin", label: fb.isDocked(tab) ? "Undock from the rail" : "Dock to the rail", help: fb.isDocked(tab) ? "Docked (click to undock)" : "Dock to the rail", on: fb.isDocked(tab)) { fb.toggleDock(tab) }
            }
            Menu {
                switch home {
                case .floating:
                    Button { fb.expandToMain(tab) } label: { Label("Open in a starfield tab", systemImage: "macwindow") }
                    Button { fb.expandToWindow(tab) } label: { Label("Open in its own window", systemImage: "arrow.up.left.and.arrow.down.right") }
                case .window:
                    Button { fb.backToPanel(tab) } label: { Label("Back to the floating browser", systemImage: "arrow.down.right.and.arrow.up.left") }
                    Button { fb.windowTabToMain(tab) } label: { Label("Open in a starfield tab", systemImage: "macwindow") }
                case .main: EmptyView()
                }
                if let u = tab.url {
                    Divider()
                    Button { Clip.copy(u.absoluteString) } label: { Label("Copy link", systemImage: "link") }
                    Button { NSWorkspace.shared.open(u) } label: { Label("Open in the default browser", systemImage: "safari") }
                }
            } label: { Image(systemName: "arrow.up.left.and.arrow.down.right").frame(width: Star.target, height: Star.target) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                .accessibilityLabel(home == .window ? "Move this tab" : "Expand this tab")
                .help(home == .window ? "Back to the floating browser, or a starfield tab" : "Expand: a starfield tab or its own window")
        }
        .padding(.horizontal, 6).padding(.vertical, 4)
        .onAppear { text = tab.url?.absoluteString ?? ""; if tab.blank { editing = true } }
        .onChange(of: tab.url) { if !editing { text = tab.url?.absoluteString ?? "" } }
        .onChange(of: fb.focusAddress) { if home == .floating { editing = true } }
    }
}

/** A tab with no page yet (or no tab at all): the docked tabs to pick from. */
struct BlankFloat: View {
    @ObservedObject var fb: FloatBrowser
    let tab: BrowserTab?
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Type an address or a search above, or pick a docked tab.").foregroundStyle(.secondary)
                if tab == nil {
                    Button("New tab") { fb.newTab(nil); fb.focusAddress += 1 }.buttonStyle(.borderedProminent)
                }
                ForEach(fb.rail.grouped(), id: \.group) { g in
                    Text(g.group).font(.headline).accessibilityAddTraits(.isHeader)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 170), spacing: 8)], spacing: 8) {
                        ForEach(g.items) { it in
                            Button {
                                if let tab, let u = URL(string: it.url) { tab.load(u); fb.selected = it.id } else { fb.openDocked(it) }
                            } label: {
                                HStack(spacing: 8) {
                                    RailIcon(url: it.url)
                                    VStack(alignment: .leading, spacing: 0) {
                                        Text(it.title).lineLimit(1)
                                        Text(URL(string: it.url).map(BarLogic.shortHost) ?? "").font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                                    }
                                    Spacer(minLength: 0)
                                }
                                .padding(10).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .background(RoundedRectangle(cornerRadius: 10).fill(Star.fill))
                                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Star.line))
                                .contentShape(Rectangle())
                            }.buttonStyle(.plain).accessibilityLabel("\(it.title), \(it.group)")
                        }
                    }
                }
            }
            .padding(24).frame(maxWidth: 760, alignment: .leading)
        }
    }
}

/** A tab expanded into its own window. */
struct TabWindowView: View {
    @ObservedObject var tab: BrowserTab
    @ObservedObject var fb: FloatBrowser
    var body: some View {
        FloatPage(tab: tab, fb: fb, home: .window)
            .background(Star.ground)
            .preferredColorScheme(.dark)
            .tint(Star.ecto)
    }
}
#endif
