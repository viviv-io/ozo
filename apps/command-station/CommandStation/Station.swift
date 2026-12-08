// starfield (made by viviv): where the Command center lives and what the app can reach.
// The Mac talks only to loopback (127.0.0.1). An iPhone or iPad can't, so it talks to this Mac over the tailnet
// (https://<machine>.<tailnet>.ts.net:<port>); the host is typed once (or picked from the recent list) and kept in
// UserDefaults. Nothing names the machine in the repo.
import Foundation
import SwiftUI

enum Place: String, CaseIterable, Identifiable {
    case command, picks, browser, agents, promo, sites, cloudflare, baton, streams
    var id: String { rawValue }
    var title: String {
        switch self { case .command: "Command"; case .picks: "Designs"; case .browser: "Browser"; case .agents: "Agents"; case .promo: "Promo"; case .sites: "Sites"; case .cloudflare: "Cloudflare"; case .baton: "baton"; case .streams: "Streams" }
    }
    var symbol: String {
        switch self { case .command: "command"; case .picks: "checkmark.seal"; case .browser: "safari"; case .agents: "person.3.sequence"; case .promo: "megaphone"; case .sites: "globe"; case .cloudflare: "cloud"; case .baton: "flag.2.crossed"; case .streams: "dot.radiowaves.left.and.right" }
    }
    /** The Command center place each tab opens (the browser opens what you ask it to). */
    var hash: String? {
        switch self { case .command: "/command"; case .promo: "/command/promo"; case .sites: "/command/sites"; case .cloudflare: "/command/cloudflare"; case .baton: "/command/baton"; case .streams: "/command/streams"; case .browser, .picks, .agents: nil }
    }
}

struct QuickLink: Identifiable, Decodable, Hashable {
    let id: String
    let name: String
    let group: String
    let port: Int
    let local: String?
    let tailnet: String?
}

@MainActor
final class Station: ObservableObject {
    /** The app's one station, for handlers that live outside the view tree (the page's Escape). */
    nonisolated(unsafe) static weak var current: Station?
    init() {
        Station.current = self
        // A relaunch (devhot rebuilds on every Swift save) opens where he was; a first launch opens on Command.
        launch = LaunchState.load()
        place = Place(rawValue: LaunchState.place(launch.place, valid: Place.allCases.map(\.rawValue), fallback: Place.command.rawValue)) ?? .command
        WidgetBridge.share(host: Station.clean(host))
        #if os(macOS)
        NotificationCenter.default.addObserver(forName: NSApplication.willTerminateNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated {
                Station.current?.launch.save()
                Station.current?.browser.saveNow()
                FloatBrowser.shared.saveNow()
            }
        }
        #endif
    }
    /** Where the app was (LaunchLogic.swift), written on every change. */
    private(set) var launch = LaunchState()
    /** A Command center place's page moved (another #/ route): remembered for the next launch. */
    func rememberPage(_ p: Place, _ u: URL?) {
        launch.remember(p.rawValue, page: u)
        launch.save()
    }
    static let uiPort = 5847, apiPort = 47137
    /** The design-pass review inbox (design-pass `bun run inbox`): every pass waiting on a pick, multi-pick, default star, notes. */
    static let picksPort = 4377
    #if os(macOS)
    static let isMac = true
    #else
    static let isMac = false
    #endif

    /** The tailnet host this Mac answers on, for the iPhone and iPad ("box.tailXXXX.ts.net"). Empty on the Mac. */
    @AppStorage("tailnetHost") var host: String = ""
    @AppStorage("recentHosts") var recentRaw: String = ""
    @Published var links: [QuickLink] = []
    @Published var reachable: Bool? = nil
    @Published var place: Place = .command { didSet { if place != oldValue { launch.place = place.rawValue; launch.save() } } }
    /** Design passes waiting on a pick (no pick yet, or changed since), for the tab's badge. */
    @Published var pendingPicks = 0
    /** The Site PIN sheet (starfield://open?page=pin, from the Site PIN widget). iPhone and iPad only. */
    @Published var showPin = false
    /** Focus mode: the design queue asked for the app's chrome to go gray. Never saved: the queue owns the setting. */
    @Published var focusGray = false
    let browser = Browser()

    var recent: [String] { recentRaw.split(separator: "\n").map(String.init).filter { !$0.isEmpty } }

    /** Base of the Command center page: loopback on the Mac, the tailnet host elsewhere. */
    var base: URL? {
        if Station.isMac { return URL(string: "http://127.0.0.1:\(Station.uiPort)") }
        let h = Station.clean(host)
        return h.isEmpty ? nil : URL(string: "https://\(h):\(Station.uiPort)")
    }
    func pageURL(_ hash: String) -> URL? { base.flatMap { URL(string: "/command.html#\(hash)", relativeTo: $0)?.absoluteURL } }
    /** The review inbox on the same machine: loopback on the Mac, the tailnet name elsewhere. */
    var picksBase: URL? {
        if Station.isMac { return URL(string: "http://127.0.0.1:\(Station.picksPort)/") }
        let h = Station.clean(host)
        return h.isEmpty ? nil : URL(string: "https://\(h):\(Station.picksPort)/")
    }
    func url(for p: Place) -> URL? { p == .picks ? picksBase : p.hash.flatMap(pageURL) }

    /** Everything waiting on the owner (GET /api/attention): the total for the Command badge and the app icon, the
     *  designs (from the shared designs-pending list) for the Designs badge, and the top design for the daily nudge. */
    @Published var waiting = 0
    @Published var topDesign: (pass: String, title: String)?
    func refreshPicks() async {
        guard let b = base, let u = URL(string: "/api/attention", relativeTo: b) else { return }
        var req = URLRequest(url: u.absoluteURL, timeoutInterval: 6); req.cachePolicy = .reloadIgnoringLocalCacheData
        struct Open: Decodable { let kind: String; let pass: String? }
        struct Item: Decodable { let source: String; let title: String; let open: Open }
        struct R: Decodable { let count: Int; let bySource: [String: Int]; let items: [Item] }
        guard let (d, r) = try? await URLSession.shared.data(for: req), (r as? HTTPURLResponse)?.statusCode == 200, let x = try? JSONDecoder().decode(R.self, from: d) else { return }
        setCounts(total: x.count, designs: x.bySource["pass"] ?? 0)
        topDesign = x.items.first { $0.source == "pass" }.flatMap { i in i.open.pass.map { ($0, i.title) } }
        #if os(iOS)
        DailyNudge.shared.update(count: pendingPicks, top: topDesign)
        #endif
    }
    func setCounts(total: Int, designs: Int? = nil) {
        waiting = total
        if let designs { pendingPicks = designs }
        #if os(macOS)
        NSApp.dockTile.badgeLabel = total > 0 ? "\(total)" : nil
        #endif
    }
    /** Opens a link from the sky's events: a design pass in Designs, anything else in the built-in browser. */
    func openFromSky(_ url: URL) {
        if url.port == Station.picksPort {
            place = .picks
            Pages.shared.page(.picks, self).web.load(URLRequest(url: url))
        } else { open(url) }
    }
    /** Designs on one pass (the daily nudge's tap). */
    func openPass(_ pass: String) {
        guard let b = picksBase, let u = URL(string: "p/\(pass.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? pass)/", relativeTo: b) else { return }
        openFromSky(u.absoluteURL)
    }

    /** starfield://open?page=sites (command, designs, browser, newtab, agents, promo, sites, streams) or starfield://open?pass=<id>:
     *  shows that place or design pass. Only switches what the app shows; never brings the window forward by itself
     *  (the starfield MCP server sends these with `open -g`). Anything else is ignored. */
    @discardableResult
    func handle(_ url: URL) -> Bool {
        #if os(macOS)
        // starfield://float (show the floating browser) or starfield://float?url=https://… (open that page in it).
        // Sent by agents with `open -g`: the panel comes up behind what he is typing in and never takes focus.
        if url.scheme?.lowercased() == "starfield", url.host?.lowercased() == "float" {
            let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            if let u = q.first(where: { $0.name == "url" })?.value.flatMap(URL.init(string:)), u.scheme == "http" || u.scheme == "https" {
                FloatBrowser.shared.open(u, activate: false)
            } else { FloatBrowser.shared.show(activate: false) }
            return true
        }
        #endif
        guard url.scheme?.lowercased() == "starfield", url.host?.lowercased() == "open" else { return false }
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (k: String) in q.first { $0.name == k }?.value?.trimmingCharacters(in: .whitespaces) }
        if let pass = value("pass"), pass.range(of: #"^[A-Za-z0-9._-]{1,80}$"#, options: .regularExpression) != nil {
            openPass(pass); return true
        }
        guard let raw = value("page")?.lowercased() else { return false }
        if raw == "newtab" || raw == "start" { browser.bar = nil; browser.newTab(nil); place = .browser; return true }
        // The Site PIN widget: Command (its Site PIN card on the Mac); on an iPhone or iPad, the PIN sheet for this device.
        if raw == "pin" {
            place = .command
            #if os(iOS)
            showPin = true
            #endif
            return true
        }
        let p = raw == "designs" ? Place.picks : Place(rawValue: raw)
        guard let p else { return false }
        place = p
        return true
    }

    /** "https://box.tail0.ts.net:5847/" or "box.tail0.ts.net" → "box.tail0.ts.net"; only ts.net names are taken. */
    static func clean(_ raw: String) -> String {
        var h = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let u = URL(string: h), let host = u.host { h = host }
        h = h.split(separator: ":").first.map(String.init) ?? h
        h = h.trimmingCharacters(in: CharacterSet(charactersIn: "/."))
        let ok = h.range(of: #"^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$"#, options: .regularExpression) != nil
        return ok ? h : ""
    }
    func setHost(_ raw: String) -> Bool {
        let h = Station.clean(raw)
        guard !h.isEmpty else { return false }
        host = h
        recentRaw = ([h] + recent.filter { $0 != h }).prefix(5).joined(separator: "\n")
        WidgetBridge.share(host: h)
        Task { await refresh() }
        return true
    }

    /** Asks the server for the quick links (every local server, from the health list and tailscale serve). */
    func refresh() async {
        guard let b = base, let url = URL(string: "/api/station", relativeTo: b) else { reachable = nil; return }
        var req = URLRequest(url: url.absoluteURL, timeoutInterval: 4)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { reachable = false; return }
            struct R: Decodable { let host: String?; let links: [QuickLink] }
            let r = try JSONDecoder().decode(R.self, from: data)
            // One link per local port (several tailnet ports can point at the same one).
            var seen = Set<Int>()
            links = r.links.filter { seen.insert($0.port).inserted }
            reachable = true
        } catch { reachable = false }
    }

    /** Where a quick link goes from this device: loopback on the Mac, the tailnet name elsewhere. */
    func address(_ l: QuickLink) -> URL? {
        (Station.isMac ? (l.local ?? l.tailnet) : l.tailnet).flatMap(URL.init(string:))
    }

    /** Served tailnet ports: local port → its tailnet base (from the quick links). */
    var served: [Int: URL] {
        var m: [Int: URL] = [:]
        for l in links { if let t = l.tailnet.flatMap(URL.init(string:)) { m[l.port] = t } }
        return m
    }
    /** A loopback address on the Mac, made reachable from this device: as it is on the Mac, over the tailnet on
     *  the iPhone and iPad (nil when that port isn't served on the tailnet). */
    func reach(_ u: URL) -> URL? { Station.isMac ? u : BarLogic.tailnet(u, served: served) }
    func reach(_ s: String?) -> URL? { s.flatMap(URL.init(string:)).flatMap(reach) }
    /** The same page as a tailnet link (to open on the phone). */
    func tailnetLink(_ u: URL) -> URL? { BarLogic.tailnet(u, served: served) }
    /** viviv-docs (Parcels), 1112. */
    var docsBase: URL? { reach(URL(string: "http://127.0.0.1:1112/")!) }
    func docsPage(_ path: String) -> URL? { docsBase.flatMap { URL(string: path, relativeTo: $0)?.absoluteURL } }
    /** One of ozo's own pages (senes is /daw, Mixer /mixer, …) on the dev page. */
    func ozoPage(_ path: String) -> URL? { base.flatMap { URL(string: "/#\(path)", relativeTo: $0)?.absoluteURL } }

    #if os(macOS)
    /** The owner's own Mac apps that have no web page (capture, dokod the Live dock helper): launched in the
     *  background (as `open -g`), never brought in front of what he is typing in. False when not installed. */
    @discardableResult
    static func launchApp(_ bundleID: String) -> Bool {
        guard let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else { return false }
        let c = NSWorkspace.OpenConfiguration(); c.activates = false
        NSWorkspace.shared.openApplication(at: u, configuration: c)
        return true
    }
    #endif

    /** Opens a link from the bar or the new-tab page: in this tab (a blank one, or the page being edited), or a new
     *  tab when asked (⌘Return). */
    func show(_ u: URL, newTab fresh: Bool) {
        browser.bar = nil
        browser.go(u, newTab: fresh)
        place = .browser
    }
    /** Opens a link in the built-in browser (a new tab) and shows it. */
    func open(_ url: URL) {
        browser.newTab(url)
        place = .browser
    }

    /** Whether a navigation from a Command center tab stays there (same page, another place) or goes to the browser. */
    func staysInPlace(_ url: URL, place: Place = .command) -> Bool {
        if place == .picks, let pb = picksBase { return url.scheme == pb.scheme && url.host == pb.host && url.port == pb.port }
        guard let b = base else { return false }
        return url.scheme == b.scheme && url.host == b.host && url.port == b.port && (url.path == "/command.html" || url.path.hasPrefix("/api/") || url.path.hasPrefix("/@") || url.path.hasPrefix("/src/") || url.path.hasPrefix("/node_modules/"))
    }
}
