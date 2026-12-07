// The browser's plain logic (Foundation only, so tools/test-logic.sh can test it without the app): what typed text
// means (an address, a command, a search), search engines, clean links, loopback ↔ tailnet addresses, and matching.
import Foundation

/** Where a typed search goes. DuckDuckGo by default; changed on the new-tab page or with "> search with …". Nothing
 *  is sent anywhere while typing: a search only goes out when Return is pressed on it. */
enum SearchEngine: String, CaseIterable, Identifiable, Codable {
    case duckduckgo, kagi, startpage, brave, google
    var id: String { rawValue }
    var title: String {
        switch self { case .duckduckgo: "DuckDuckGo"; case .kagi: "Kagi"; case .startpage: "Startpage"; case .brave: "Brave Search"; case .google: "Google" }
    }
    func url(_ q: String) -> URL? {
        let e = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+=?#"))) ?? q
        switch self {
        case .duckduckgo: return URL(string: "https://duckduckgo.com/?q=\(e)")
        case .kagi: return URL(string: "https://kagi.com/search?q=\(e)")
        case .startpage: return URL(string: "https://www.startpage.com/do/search?q=\(e)")
        case .brave: return URL(string: "https://search.brave.com/search?q=\(e)")
        case .google: return URL(string: "https://www.google.com/search?q=\(e)")
        }
    }
}

enum Typed: Equatable {
    case empty
    case address(URL)
    case command(String)   // after ">"
    case words(String)
}

enum BarLogic {
    /** What the bar's text is: ">…" a command, something address-shaped an address, anything else words. */
    static func classify(_ raw: String) -> Typed {
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return .empty }
        if t.hasPrefix(">") { return .command(String(t.dropFirst()).trimmingCharacters(in: .whitespaces)) }
        if let u = address(t) { return .address(u) }
        return .words(t)
    }

    /** Address-shaped text → a URL: full http(s) addresses as they are; "host.tld/…", "host:port", localhost and
     *  127.0.0.1 get a scheme (http for loopback, https elsewhere). Text with spaces is never an address. */
    static func address(_ t: String) -> URL? {
        if t.contains(" ") { return nil }
        if let u = URL(string: t), let s = u.scheme?.lowercased(), ["http", "https"].contains(s), u.host != nil { return u }
        if t.contains("://") { return nil }
        let host = String(t.split(separator: "/", maxSplits: 1).first ?? "")
        let bare = String(host.split(separator: ":").first ?? "")
        let loop = bare == "127.0.0.1" || bare == "localhost" || bare.hasSuffix(".localhost")
        let hasPort = host.range(of: #":\d{2,5}$"#, options: .regularExpression) != nil
        let dotted = bare.range(of: #"^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$"#, options: .regularExpression) != nil
        let ip = bare.range(of: #"^\d{1,3}(\.\d{1,3}){3}$"#, options: .regularExpression) != nil
        guard loop || dotted || ip || (hasPort && !bare.isEmpty && bare.range(of: #"^[A-Za-z0-9.-]+$"#, options: .regularExpression) != nil) else { return nil }
        return URL(string: (loop || ip ? "http://" : "https://") + t)
    }

    /** A link without its trackers (utm_*, fbclid, gclid, …); the rest of the query and the #anchor stay. */
    static func clean(_ u: URL) -> URL {
        guard var c = URLComponents(url: u, resolvingAgainstBaseURL: false) else { return u }
        let drop: Set<String> = ["fbclid", "gclid", "dclid", "gbraid", "wbraid", "msclkid", "mc_cid", "mc_eid", "igshid", "si", "ref_src", "ref_url", "_hsenc", "_hsmi", "yclid", "twclid", "s_cid", "spm"]
        let kept = (c.queryItems ?? []).filter { q in
            let n = q.name.lowercased()
            return !(n.hasPrefix("utm_") || drop.contains(n))
        }
        c.queryItems = kept.isEmpty ? nil : kept
        return c.url ?? u
    }

    /** A loopback address on this Mac → the same page over the tailnet, from the served ports (local port → tailnet
     *  base). nil when that port is not served on the tailnet. Non-loopback addresses come back as they are. */
    static func tailnet(_ u: URL, served: [Int: URL]) -> URL? {
        guard let h = u.host, h == "127.0.0.1" || h == "localhost" else { return u }
        guard let port = u.port, let base = served[port], var c = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        let src = URLComponents(url: u, resolvingAgainstBaseURL: false)
        c.path = u.path.isEmpty ? "/" : u.path
        c.percentEncodedQuery = src?.percentEncodedQuery
        c.fragment = src?.fragment
        return c.url
    }

    /** Every word must appear; a title that starts with the query, or a word that does, ranks first. 0 = no match. */
    static func score(_ query: String, title: String, extra: String = "") -> Int {
        let q = query.lowercased().trimmingCharacters(in: .whitespaces)
        if q.isEmpty { return 1 }
        let t = title.lowercased(), all = t + " " + extra.lowercased()
        let words = q.split(separator: " ").map(String.init)
        guard words.allSatisfy({ all.contains($0) }) else { return 0 }
        if t == q { return 100 }
        if t.hasPrefix(q) { return 80 }
        if t.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).contains(where: { $0.hasPrefix(words[0]) }) { return 60 }
        if t.contains(q) { return 40 }
        return 20
    }

    /** The short host for a link preview ("127.0.0.1:1112", "ozo-site.pages.dev"). */
    static func shortHost(_ u: URL) -> String {
        guard let h = u.host else { return u.absoluteString }
        let host = h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
        return u.port.map { "\(host):\($0)" } ?? host
    }
}
