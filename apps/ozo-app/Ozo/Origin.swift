// Where ozo's pages come from, and what counts as ozo's own origin (everything else opens in the user's browser).
//
// Mac: loopback. Debug shows the dev server (Vite with hot updates, 5847); Release shows the offline build (47138).
// iPhone and iPad: they can't reach the Mac's loopback, so they reach the same two servers over the tailnet
// (https://<machine>.<tailnet>.ts.net:<port>, `tailscale serve`, tailnet only), like starfield. Debug shows the dev
// server (5847), Release the offline build (47138). The host is never written in the repo: it is typed once on the
// device, or handed over at launch (`-ozoHost <name>.ts.net`, which devhot and the install script pass), and kept.
// `OzoBase` (a full URL) overrides either on both.
// ozo Dev (Dev.xcconfig, OZO_DEV) is the same, on the dev server's own pair: Vite on 5857, the API on 47147, served from
// the dev checkout. The stable ozo stays on 5847 and 47137, served from the main checkout.
#if os(macOS)
import AppKit
#else
import UIKit
#endif

enum Origin {
    #if OZO_ISLAND
    /// The island build: the pages ship inside the app (Island.swift), on every platform. No Mac, no tailnet.
    #if os(macOS)
    static var base: URL { Island.base }
    #else
    static let pagePort = 0
    static var base: URL? { Island.base }
    static var host: String { get { "" } set {} }
    #endif
    #elseif os(macOS)
    /// Debug shows the dev server (Vite with hot updates); Release shows the offline build.
    /// `defaults write io.viviv.ozo OzoBase http://127.0.0.1:47137/` overrides either.
    static var base: URL {
        if let s = UserDefaults.standard.string(forKey: "OzoBase"), let u = URL(string: s), u.scheme?.hasPrefix("http") == true { return u }
        #if DEBUG
        return URL(string: "http://127.0.0.1:\(devPort)/")!
        #else
        return URL(string: "http://127.0.0.1:47138/")!
        #endif
    }
    #else
    /// The port the pages come from on iPhone and iPad: the dev server in Debug, the offline build in Release.
    #if DEBUG
    static let pagePort = devPort
    #else
    static let pagePort = offlinePort
    #endif
    /// The Mac's tailnet name ("box.tailXXXX.ts.net"), kept on the device. Empty until it is typed or handed over.
    static var host: String {
        get { clean(UserDefaults.standard.string(forKey: "tailnetHost") ?? "") }
        set { UserDefaults.standard.set(clean(newValue), forKey: "tailnetHost") }
    }
    /// nil until the device knows which Mac to talk to.
    static var base: URL? {
        if let s = UserDefaults.standard.string(forKey: "OzoBase"), let u = URL(string: s), u.scheme?.hasPrefix("http") == true { return u }
        let h = host
        return h.isEmpty ? nil : URL(string: "https://\(h):\(pagePort)/")
    }
    #endif

    /// "https://box.tail0.ts.net:5847/" or "box.tail0.ts.net." → "box.tail0.ts.net"; only tailnet (ts.net) names are taken.
    static func clean(_ raw: String) -> String {
        var h = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let u = URL(string: h), let host = u.host { h = host }
        h = h.split(separator: ":").first.map(String.init) ?? h
        h = h.trimmingCharacters(in: CharacterSet(charactersIn: "/."))
        let ok = h.range(of: #"^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$"#, options: .regularExpression) != nil
        return ok ? h : ""
    }

    #if OZO_DEV
    static let devPort = 5857, apiPort = 47147, offlinePort = 47138
    #else
    static let devPort = 5847, apiPort = 47137, offlinePort = 47138
    #endif
    #if OZO_ISLAND
    static var isDev: Bool { false }
    #elseif os(macOS)
    static var isDev: Bool { base.port == devPort }
    #else
    static var isDev: Bool { base?.port == devPort }
    #endif

    /// ozo's own pages: loopback on the dev, API or offline port (or the override's port) on the Mac; on iPhone and
    /// iPad the same ports on the Mac's tailnet name (or the override's host and port).
    static func isOwn(_ u: URL?) -> Bool {
        #if OZO_ISLAND
        return Island.isOwn(u)
        #elseif os(macOS)
        return isOwn(u, hosts: ["127.0.0.1", "localhost", "::1", "[::1]"], extraPort: base.port)
        #else
        var hosts = [host]
        if let b = base?.host?.lowercased() { hosts.append(b) }
        return isOwn(u, hosts: Set(hosts.filter { !$0.isEmpty }), extraPort: base?.port)
        #endif
    }
    /// The check itself, with the hosts given (so both platforms' rules can be tested on the Mac).
    static func isOwn(_ u: URL?, hosts: Set<String>, extraPort: Int?) -> Bool {
        guard let u, let host = u.host?.lowercased(), u.scheme == "http" || u.scheme == "https" else { return false }
        guard hosts.contains(host) else { return false }
        let p = u.port ?? (u.scheme == "https" ? 443 : 80)
        return [devPort, apiPort, offlinePort, extraPort ?? 0].contains(p)
    }
    static func isOwn(_ o: WKSecurityOriginLike) -> Bool {
        var c = URLComponents(); c.scheme = o.protocolName; c.host = o.hostName; c.port = o.portNumber == 0 ? nil : o.portNumber
        return isOwn(c.url)
    }

    /// The window title: the page's own title when it has one of its own, else the route's name.
    static func title(page: String?, url: URL?) -> String {
        if let t = page?.trimmingCharacters(in: .whitespaces), !t.isEmpty, !["ozo", "vavav"].contains(t.lowercased()) { return t }
        guard let u = url else { return "ozo" }
        if u.path.hasSuffix(".html"), u.path != "/index.html" { return u.deletingPathExtension().lastPathComponent }
        let frag = u.fragment ?? ""
        let path = frag.split(separator: "?").first.map(String.init) ?? ""
        let query = frag.split(separator: "?").dropFirst().first.map(String.init) ?? ""
        guard let r = routes.first(where: { "#\($0.path)" == "#" + path || path.hasPrefix($0.path + "/") }) else { return "ozo" }
        if r.path == "/daw", let pane = query.split(separator: "&").first(where: { $0.hasPrefix("pane=") })?.dropFirst(5), !pane.isEmpty {
            return "senes · \(pane.capitalized)"
        }
        return r.name
    }

    struct Route { let path: String; let name: String; let key: String }
    /// The Go menu (⌘1 to ⌘9) and window titles. Names are the public ones (src/routes.tsx).
    static let routes: [Route] = [
        Route(path: "/daw", name: "senes", key: "1"),
        Route(path: "/instruments", name: "Instruments", key: "2"),
        Route(path: "/generate", name: "Generate", key: "3"),
        Route(path: "/create", name: "Create", key: "4"),
        Route(path: "/keys", name: "Keys", key: "5"),
        Route(path: "/market", name: "sukus marketplace", key: "6"),
        Route(path: "/library", name: "Library", key: "7"),
        Route(path: "/mixer", name: "Mixer", key: "8"),
        Route(path: "/command", name: "Command center", key: "9"),
        Route(path: "/kepek", name: "welew", key: ""),
        Route(path: "/pipip", name: "pipip", key: ""),
        Route(path: "/eq", name: "beleb EQ", key: ""),
        Route(path: "/fx", name: "kerek FX", key: ""),
        Route(path: "/folof", name: "folof shaders", key: ""),
        Route(path: "/holo", name: "Holo", key: ""),
        Route(path: "/songs", name: "Song flow", key: ""),
        Route(path: "/review", name: "Review", key: ""),
        Route(path: "/projects", name: "Projects", key: ""),
        Route(path: "/docs", name: "Docs", key: ""),
        Route(path: "/setup", name: "Setup", key: ""),
    ]

    /// The frame-autosave name for a window showing this URL: one per route, so senes' second window comes back where it was.
    static func frameKey(_ u: URL?) -> String {
        guard let u else { return "ozo.window" }
        let frag = (u.fragment ?? "").split(separator: "?").first.map(String.init) ?? ""
        let first = frag.split(separator: "/").first.map(String.init) ?? ""
        let page = u.path.hasSuffix(".html") && u.path != "/index.html" ? u.lastPathComponent : ""
        return "ozo.window." + (page.isEmpty ? (first.isEmpty ? "home" : first) : page)
    }
}

import WebKit
/// WKSecurityOrigin, behind a protocol so the origin check can be tested without WebKit objects.
protocol WKSecurityOriginLike { var protocolName: String { get }; var hostName: String { get }; var portNumber: Int { get } }
extension WKSecurityOrigin: WKSecurityOriginLike {
    var protocolName: String { self.protocol }
    var hostName: String { host }
    var portNumber: Int { port }
}

/// The ground every window and page sits on (dark only).
enum Ground {
    #if os(macOS)
    static let color = NSColor(srgbRed: 5 / 255, green: 5 / 255, blue: 10 / 255, alpha: 1)
    #else
    static let color = UIColor(red: 5 / 255, green: 5 / 255, blue: 10 / 255, alpha: 1)
    #endif
    static let css = "#05050a"
}
