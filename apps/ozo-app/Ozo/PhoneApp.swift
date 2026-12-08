// ozo on iPhone and iPad: the same thin shell as the Mac app, one WKWebView per scene. On iPad every page a page
// opens (window.open: senes' second window, pops) becomes its own window (scene), side by side or in Stage Manager;
// on iPhone it slides up as a sheet. Web MIDI over CoreMIDI (Bluetooth MIDI and USB class-compliant keyboards), the
// microphone for ozo's own pages, dark only, safe areas kept. No Push 2 display (Mac only), no background audio.
// Where the pages come from (the Mac's dev server in Debug, its offline build in Release, over the tailnet): Origin.swift.
#if os(iOS)
import AVFoundation
import CoreAudioKit
import SwiftUI
import UIKit
import WebKit

final class PhoneDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // A host handed over at launch (`-ozoHost name.ts.net`, from devhot or tools/install-ios.sh) is kept.
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-ozoHost"), i + 1 < args.count, !Origin.clean(args[i + 1]).isEmpty { Origin.host = args[i + 1] }
        // Playback that mixes with other apps' sound (and with the mic when a page records; WebKit switches the
        // session to play-and-record itself then). Nothing plays until you tap on a page (WebConfig).
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
        return true
    }
}

@main
struct OzoPhoneApp: App {
    @UIApplicationDelegateAdaptor(PhoneDelegate.self) private var delegate
    var body: some Scene {
        // One scene per page. The value says what the scene shows: "" the page you were on last, "home:<n>" ozo's
        // home, "url:<n>|<url>" a page, "pop:<id>" a window a page opened (its web view waits in Pops).
        WindowGroup(id: "page", for: String.self) { $token in
            PageScene(token: token ?? "")
        }
        .commands { OzoCommands() }
    }
}

/// Windows a page opened, waiting for their scene to appear.
@MainActor enum Pops { static var waiting: [String: PageModel] = [:] }

// MARK: the scene

struct PageScene: View {
    @StateObject private var page: PageModel
    @Environment(\.openWindow) private var openWindow
    @Environment(\.dismissWindow) private var dismissWindow

    init(token: String) { _page = StateObject(wrappedValue: PageModel.make(token)) }

    var body: some View {
        ZStack {
            Color(Ground.color).ignoresSafeArea()
            if page.needsHost {
                HostSetup { page.begin() }
            } else {
                WebHost(page: page).ignoresSafeArea(.keyboard)
            }
        }
        .overlay(alignment: .bottomTrailing) { StampLabel().padding(4) }
        .preferredColorScheme(.dark)
        .focusedSceneValue(\.ozoPage, page)
        .onAppear {
            StampModel.shared.start { Origin.base }
            page.openWindow = { openWindow(id: "page", value: $0) }
            page.closeWindow = { dismissWindow() }
        }
        .sheet(item: $page.sheet) { child in
            ZStack {
                Color(Ground.color).ignoresSafeArea()
                WebHost(page: child).ignoresSafeArea(.keyboard)
            }
            .preferredColorScheme(.dark)
        }
    }
}

/// Holds the page's web view. The web view lives in the model, so SwiftUI redrawing never reloads the page.
struct WebHost: UIViewRepresentable {
    let page: PageModel
    func makeUIView(context: Context) -> HostView { let v = HostView(); v.page = page; v.attach(); return v }
    func updateUIView(_ v: HostView, context: Context) { v.page = page; v.attach() }

    final class HostView: UIView {
        var page: PageModel?
        func attach() {
            backgroundColor = Ground.color
            guard let web = page?.web, web.superview !== self else { return }
            web.removeFromSuperview()
            web.frame = bounds
            web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(web)
        }
        override func didMoveToWindow() { super.didMoveToWindow(); page?.retitle() }
    }
}

/// First run on a device: which Mac to talk to (its tailnet name). Usually handed over at install, so rarely seen.
struct HostSetup: View {
    var done: () -> Void
    @State private var text = Origin.host
    @State private var bad = false
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Which Mac is ozo on?").font(.title2.weight(.semibold))
            Text("Its tailnet name, like box.tail0000.ts.net. ozo reaches it over your tailnet only.")
                .font(.callout).foregroundStyle(.secondary)
            TextField("box.tail0000.ts.net", text: $text)
                .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                .textFieldStyle(.roundedBorder).onSubmit(connect)
            if bad { Text("That isn't a tailnet name (it ends in .ts.net).").font(.footnote).foregroundStyle(.orange) }
            Button("Connect", action: connect).buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: 460).padding(28)
    }
    private func connect() {
        guard !Origin.clean(text).isEmpty else { bad = true; return }
        Origin.host = text
        done()
    }
}

// MARK: the page

@MainActor
final class PageModel: NSObject, ObservableObject, Identifiable, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let id = UUID()
    let web: WKWebView
    let isPopup: Bool
    @Published var needsHost = false
    @Published var sheet: PageModel?
    weak var parent: PageModel?
    var openWindow: ((String) -> Void)?
    var closeWindow: (() -> Void)?
    private var start: URL?
    private var wanted: URL?
    private var retry: Timer?
    private var offline = false
    private var watches: [NSKeyValueObservation] = []

    static func make(_ token: String) -> PageModel {
        if token.hasPrefix("pop:"), let p = Pops.waiting.removeValue(forKey: token) { return p }
        if token.hasPrefix("url:"), let bar = token.firstIndex(of: "|"), let u = URL(string: String(token[token.index(after: bar)...])), Origin.isOwn(u) {
            return PageModel(url: u)
        }
        if token.hasPrefix("home:") { return PageModel(url: Origin.base) }
        return PageModel(url: nil)
    }

    /// A page for `url` (nil: where you were last), or for a web view WebKit made for window.open (it loads itself).
    init(url: URL?, web given: WKWebView? = nil) {
        web = given ?? WKWebView(frame: .zero, configuration: WebConfig.make())
        isPopup = given != nil
        super.init()
        WebConfig.dress(web)
        web.navigationDelegate = self
        web.uiDelegate = self
        watches.append(web.observe(\.title) { [weak self] _, _ in DispatchQueue.main.async { self?.retitle() } })
        watches.append(web.observe(\.url) { [weak self] _, _ in DispatchQueue.main.async { self?.retitle(); self?.remember() } })
        if given == nil { start = url; begin() }
    }

    /// Where a new main page opens: the page you were on last, if it is still on the same server.
    static var startURL: URL? {
        guard let b = Origin.base else { return nil }
        if let s = UserDefaults.standard.string(forKey: "lastURL"), let u = URL(string: s), Origin.isOwn(u), u.host == b.host, u.port == b.port { return u }
        return b
    }

    func begin() {
        guard let u = start ?? Self.startURL else { needsHost = true; return }
        needsHost = false
        load(u)
    }
    func load(_ url: URL) { wanted = url; web.load(URLRequest(url: url)) }
    func reload(ignoringCache: Bool) {
        if offline, let u = wanted { load(u); return }
        if ignoringCache { web.reloadFromOrigin() } else { web.reload() }
    }
    func go(hash: String) {
        guard let b = Origin.base else { return }
        if offline || !Origin.isOwn(web.url) { load(URL(string: "#" + hash, relativeTo: b)!.absoluteURL); return }
        web.evaluateJavaScript("location.hash = \(MIDIBridge.encode([hash]).dropFirst().dropLast())", completionHandler: nil)
    }

    /// The scene's title (the iPad's window switcher and Stage Manager show it).
    func retitle() {
        guard !offline else { return }
        web.window?.windowScene?.title = Origin.title(page: web.title, url: web.url)
    }
    private func remember() {
        guard !isPopup, !offline, let u = web.url, Origin.isOwn(u) else { return }
        UserDefaults.standard.set(u.absoluteString, forKey: "lastURL")
    }

    /// The Mac isn't answering: a quiet dark page that says what to check, trying again every 3 s.
    private func showOffline(_ error: Error) {
        offline = true
        web.window?.windowScene?.title = "ozo · waiting for the Mac"
        let u = wanted ?? Origin.base
        let what = Origin.isDev ? "ozo's dev server (<code>bun run dev</code> in ozo)" : "ozo's offline build (port \(Origin.offlinePort))"
        let html = """
        <!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
        <style>html,body{margin:0;height:100%;background:\(Ground.css);color:#c9c9d6;font:16px/1.5 -apple-system,system-ui;display:grid;place-items:center}
        main{max-width:520px;padding:28px}h1{font-size:21px;color:#fff;margin:0 0 8px}code{font:14px ui-monospace,Menlo;color:#a99bff}
        p{margin:6px 0}.dim{color:#77778a;font-size:13px}</style><main><h1>ozo is waiting for the Mac</h1>
        <p>\(u?.host ?? "The Mac"):\(u?.port ?? 0) isn't answering. It opens on its own as soon as it does.</p>
        <p>Check that the Mac is awake, this device is on the tailnet, and \(what) is running.</p>
        <p class=dim>\(error.localizedDescription)</p></main>
        """
        web.loadHTMLString(html, baseURL: nil)
        retry?.invalidate()
        retry = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in DispatchQueue.main.async { self?.probe() } }
    }
    private func probe() {
        guard let u = wanted else { return }
        var r = URLRequest(url: u, timeoutInterval: 2); r.httpMethod = "HEAD"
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
        UIApplication.shared.open(u)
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
        PhoneProbe.write("fail \(wanted?.absoluteString ?? "-"): \(e.domain) \(e.code) \(e.localizedDescription)")
        let down = [NSURLErrorCannotConnectToHost, NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorCannotFindHost,
                    NSURLErrorDNSLookupFailed, NSURLErrorNotConnectedToInternet, NSURLErrorSecureConnectionFailed]
        if e.domain == NSURLErrorDomain, down.contains(e.code) { showOffline(error) }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        retitle()
        if !offline { PhoneProbe.loaded(self) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if let u = wanted ?? webView.url { load(u) } }

    // MARK: windows from the page

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        let u = a.request.url
        if let u, !u.absoluteString.isEmpty, u.scheme != "about", !Origin.isOwn(u) { openOutside(u, a); return nil }
        WebConfig.unthrottle(configuration.preferences)
        let new = WKWebView(frame: .zero, configuration: configuration)
        let child = PageModel(url: u, web: new)
        child.parent = self
        if UIApplication.shared.supportsMultipleScenes, let open = openWindow {
            // iPad: its own window.
            let token = "pop:" + child.id.uuidString
            Pops.waiting[token] = child
            open(token)
        } else {
            // iPhone: a sheet over this page.
            sheet = child
        }
        return new
    }
    func webViewDidClose(_ webView: WKWebView) {
        guard isPopup else { return }
        if let p = parent, p.sheet === self { p.sheet = nil } else { closeWindow?() }
    }

    // MARK: permissions, panels

    /// The microphone for ozo's own pages without a second prompt (iOS still asks once for the app). The camera asks.
    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        guard Origin.isOwn(origin) else { return .deny }
        return type == .microphone ? .grant : .prompt
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        _ = await ask(message, buttons: ["OK"])
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await ask(message, buttons: ["OK", "Cancel"]).0 == 0
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        let (i, text) = await ask(prompt, buttons: ["OK", "Cancel"], field: defaultText ?? "")
        return i == 0 ? text : nil
    }
    private func ask(_ text: String, buttons: [String], field: String? = nil) async -> (Int, String?) {
        guard var top = web.window?.rootViewController else { return (buttons.count - 1, nil) }
        while let p = top.presentedViewController { top = p }
        let presenter = top
        return await withCheckedContinuation { c in
            let a = UIAlertController(title: nil, message: text, preferredStyle: .alert)
            if let field { a.addTextField { $0.text = field } }
            for (i, b) in buttons.enumerated() {
                a.addAction(UIAlertAction(title: b, style: i == 0 ? .default : .cancel) { [weak a] _ in c.resume(returning: (i, a?.textFields?.first?.text)) })
            }
            a.overrideUserInterfaceStyle = .dark
            presenter.present(a, animated: true)
        }
    }

    // MARK: downloads (to ozo's folder in Files)

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        var url = dir.appendingPathComponent(suggestedFilename)
        let stem = url.deletingPathExtension().lastPathComponent, ext = url.pathExtension
        var n = 2
        while FileManager.default.fileExists(atPath: url.path) {
            url = dir.appendingPathComponent(ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)"); n += 1
        }
        return url
    }
}

// MARK: keys (iPad with a keyboard)

struct PageKey: FocusedValueKey { typealias Value = PageModel }
extension FocusedValues {
    var ozoPage: PageModel? { get { self[PageKey.self] } set { self[PageKey.self] = newValue } }
}

struct OzoCommands: Commands {
    @FocusedValue(\.ozoPage) private var page
    @Environment(\.openWindow) private var openWindow
    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Window") { openWindow(id: "page", value: "home:" + UUID().uuidString) }
                .keyboardShortcut("n")
            Button("New Window on This Page") {
                if let u = page?.web.url, Origin.isOwn(u) { openWindow(id: "page", value: "url:\(UUID().uuidString)|\(u.absoluteString)") }
            }
            .keyboardShortcut("n", modifiers: [.command, .shift])
        }
        CommandGroup(after: .toolbar) {
            Button("Reload Page") { page?.reload(ignoringCache: false) }.keyboardShortcut("r")
            Button("Reload Page Ignoring Cache") { page?.reload(ignoringCache: true) }.keyboardShortcut("r", modifiers: [.command, .shift])
        }
        CommandMenu("Go") {
            Button("Back") { page?.web.goBack() }.keyboardShortcut("[")
            Button("Forward") { page?.web.goForward() }.keyboardShortcut("]")
            Divider()
            Button("Home") { page?.go(hash: "/") }.keyboardShortcut("h", modifiers: [.command, .shift])
            ForEach(Origin.routes.filter { !$0.key.isEmpty }, id: \.path) { r in
                Button(r.name) { page?.go(hash: r.path) }.keyboardShortcut(KeyEquivalent(Character(r.key)))
            }
            Divider()
            Button("Settings") { page?.go(hash: "/preferences") }.keyboardShortcut(",")
            Button("Bluetooth MIDI…") { BluetoothMIDI.show(from: page?.web) }
        }
    }
}

/// Apple's Bluetooth MIDI panel: pair a Bluetooth keyboard or controller; it then shows up in Web MIDI like any port.
enum BluetoothMIDI {
    @MainActor static func show(from web: WKWebView?) {
        guard var top = web?.window?.rootViewController else { return }
        while let p = top.presentedViewController { top = p }
        let central = CABTMIDICentralViewController()
        central.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak top] _ in top?.dismiss(animated: true) })
        let nav = UINavigationController(rootViewController: central)
        nav.overrideUserInterfaceStyle = .dark
        top.present(nav, animated: true)
    }
}

// MARK: probe (Debug builds launched with `-ozoProbe YES`)

/// Lets an agent check a device without touching it: after each page loads it writes the page's URL, title and Web
/// MIDI ports to Library/Logs/ozo/probe.log in the app's container and saves a snapshot of the page beside it
/// (copy them off with `xcrun devicectl device copy from --domain-type appDataContainer --domain-identifier io.viviv.ozo`).
enum PhoneProbe {
    static var on: Bool {
        #if DEBUG
        return UserDefaults.standard.bool(forKey: "ozoProbe")
        #else
        return false
        #endif
    }
    static let dir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/ozo")
    static func write(_ s: String) {
        guard on else { return }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let log = dir.appendingPathComponent("probe.log")
        let line = "[\(Date().formatted(date: .omitted, time: .standard))] \(s)\n"
        if let h = try? FileHandle(forWritingTo: log) { h.seekToEndOfFile(); h.write(Data(line.utf8)); try? h.close() } else { try? line.write(to: log, atomically: true, encoding: .utf8) }
    }
    @MainActor static func loaded(_ p: PageModel) {
        guard on else { return }
        let web = p.web
        let scenes = UIApplication.shared.connectedScenes.count
        write("loaded \(web.url?.absoluteString ?? "-") \"\(web.title ?? "")\" scenes=\(scenes) multi=\(UIApplication.shared.supportsMultipleScenes) muted=\(UserDefaults.standard.bool(forKey: "ozoMuted"))")
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            let js = """
            const n = window.__ozoNative || null; let midi = 'none';
            if (navigator.requestMIDIAccess) { try { const a = await navigator.requestMIDIAccess({ sysex: true });
              midi = { inputs: [...a.inputs.values()].map(i => i.name), outputs: [...a.outputs.values()].map(o => o.name) }; } catch (e) { midi = 'error ' + e; } }
            const s = getComputedStyle(document.body);
            return JSON.stringify({ native: n, midi, bg: s.backgroundColor, w: innerWidth, h: innerHeight, title: document.title, kids: document.body.children.length });
            """
            web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
                switch r { case .success(let v): write("page \(p.id.uuidString.prefix(8)): \(v ?? "nil")"); case .failure(let e): write("page error: \(e)") }
            }
            web.takeSnapshot(with: nil) { img, err in
                guard let png = img?.pngData() else { return write("snap error: \(String(describing: err))") }
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let u = dir.appendingPathComponent("snap-\(p.id.uuidString.prefix(8)).png")
                try? png.write(to: u)
                write("snap \(u.lastPathComponent) \(Int(img!.size.width))x\(Int(img!.size.height))")
            }
        }
    }
}
#endif
