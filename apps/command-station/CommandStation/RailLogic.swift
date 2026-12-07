// The floating browser's side rail as plain logic (Foundation only, so tools/test-logic.sh tests it without the app).
// Asked for on 7 Dec 2026: "a floating version of the browser with a side rail I can dock tabs to and expand so I can
// keep track of web stuff better". Docked tabs live in fold groups (Sites, Cloudflare, Docs, Other) in one JSON file,
// ~/.config/ozo/web-rail.json, which the web Command center's "Web stuff" rail reads and writes too (through ozo's dev
// server, modules/web-rail), so docking in one shows in the other. The panel's own open tabs, its rail width and whether
// it floats are this Mac's (FloatSession, kept in UserDefaults).
import Foundation

/** One docked tab: where it points, what it is called and which group it sits in. */
struct RailItem: Codable, Equatable, Identifiable {
    var id: String
    var url: String
    var title: String
    var group: String
}

/** The docked list, as the file holds it. Order of `items` is the order on the rail (within each group). */
struct RailStore: Codable, Equatable {
    var version = 1
    var items: [RailItem] = []
    /** Groups folded shut (shared, so a fold in one rail shows in the other). */
    var folded: [String] = []

    static let groups = ["Sites", "Cloudflare", "Docs", "Other"]

    /** The four standard groups, then any other an item names (in the order they first appear). */
    var groupOrder: [String] {
        var out = RailStore.groups
        for i in items where !out.contains(i.group) { out.append(i.group) }
        return out
    }
    /** Groups that hold something, in order, each with its items in order. */
    func grouped() -> [(group: String, items: [RailItem])] {
        groupOrder.compactMap { g in
            let xs = items.filter { $0.group == g }
            return xs.isEmpty ? nil : (g, xs)
        }
    }

    /** The same page whatever the case of the host or a trailing slash ("#/command/sites" routes stay apart). */
    static func key(_ raw: String) -> String {
        guard var c = URLComponents(string: raw) else { return raw }
        c.scheme = c.scheme?.lowercased()
        c.host = c.host?.lowercased()
        if c.path.count > 1, c.path.hasSuffix("/") { c.path.removeLast() }
        if c.path == "/" { c.path = "" }
        return c.string ?? raw
    }
    func item(for url: String?) -> RailItem? {
        guard let url else { return nil }
        let k = RailStore.key(url)
        return items.first { RailStore.key($0.url) == k }
    }
    func isDocked(_ url: String?) -> Bool { item(for: url) != nil }

    /** Where a page belongs when it is docked without a group: Cloudflare's dashboard and docs, docs sites and
     *  viviv-docs, the owner's own sites (viviv.io, ozo, Pages previews, the dev pages), else Other. */
    static func guessGroup(_ raw: String) -> String {
        guard let u = URL(string: raw), let h = u.host?.lowercased() else { return "Other" }
        if h == "dash.cloudflare.com" || h.hasSuffix(".cloudflare.com") || h == "cloudflare.com" { return h.hasPrefix("developers.") ? "Docs" : "Cloudflare" }
        if [1111, 1112, 1113].contains(u.port ?? 0) || h.hasPrefix("docs.") || h.hasPrefix("developer.") || h.hasPrefix("developers.") || h == "developer.mozilla.org" { return "Docs" }
        if h == "viviv.io" || h.hasSuffix(".viviv.io") || h.hasSuffix(".pages.dev") { return "Sites" }
        if (h == "127.0.0.1" || h == "localhost" || h.hasSuffix(".ts.net")) && [5847, 47137, 4377, 8757].contains(u.port ?? 0) { return "Sites" }
        return "Other"
    }

    /** Docks a page (at the end of its group). Docking one already there updates its title and keeps its place. */
    @discardableResult
    mutating func dock(url: String, title: String, group: String? = nil, id: String = UUID().uuidString) -> RailItem {
        if let i = items.firstIndex(where: { RailStore.key($0.url) == RailStore.key(url) }) {
            if !title.isEmpty { items[i].title = title }
            if let group, group != items[i].group { setGroup(items[i].id, group) }
            return items.first { $0.id == items[i].id }!
        }
        let g = group ?? RailStore.guessGroup(url)
        let it = RailItem(id: id, url: url, title: title.isEmpty ? (URL(string: url)?.host ?? url) : title, group: g)
        if let last = items.lastIndex(where: { $0.group == g }) { items.insert(it, at: last + 1) } else { items.append(it) }
        return it
    }
    mutating func undock(_ id: String) { items.removeAll { $0.id == id } }
    mutating func rename(_ id: String, _ title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !t.isEmpty, let i = items.firstIndex(where: { $0.id == id }) { items[i].title = t }
    }

    /** Alt+Up / Alt+Down: one place up or down inside its group. False at the edge. */
    @discardableResult
    mutating func move(_ id: String, by d: Int) -> Bool {
        guard let it = items.first(where: { $0.id == id }) else { return false }
        let idx = items.indices.filter { items[$0].group == it.group }
        guard let at = idx.firstIndex(where: { items[$0].id == id }), idx.indices.contains(at + d) else { return false }
        items.swapAt(idx[at], idx[at + d])
        return true
    }
    /** A drag: puts the item just before `target` (taking its group), or at the end of `group` when there's no target. */
    mutating func move(_ id: String, before target: String?, group: String? = nil) {
        guard id != target, var it = items.first(where: { $0.id == id }) else { return }
        items.removeAll { $0.id == id }
        if let target, let j = items.firstIndex(where: { $0.id == target }) {
            it.group = items[j].group
            items.insert(it, at: j)
        } else {
            it.group = group ?? it.group
            if let last = items.lastIndex(where: { $0.group == it.group }) { items.insert(it, at: last + 1) } else { items.append(it) }
        }
    }
    mutating func setGroup(_ id: String, _ group: String) { move(id, before: nil, group: group) }

    func isFolded(_ g: String) -> Bool { folded.contains(g) }
    mutating func toggleFold(_ g: String) { if isFolded(g) { folded.removeAll { $0 == g } } else { folded.append(g) } }

    // MARK: the file

    static var defaultPath: URL {
        if let p = ProcessInfo.processInfo.environment["OZO_WEB_RAIL"], !p.isEmpty { return URL(fileURLWithPath: p) }
        return URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(".config/ozo/web-rail.json")
    }
    /** A missing or broken file reads as an empty rail (a broken file is never overwritten until something changes). */
    static func decode(_ d: Data) -> RailStore? {
        guard var s = try? JSONDecoder().decode(RailStore.self, from: d) else { return nil }
        s.items = s.items.filter { URL(string: $0.url)?.scheme.map { ["http", "https"].contains($0) } ?? false }
        return s
    }
    func encoded() -> Data {
        let e = JSONEncoder(); e.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return ((try? e.encode(self)) ?? Data("{}".utf8)) + Data("\n".utf8)
    }
    static func read(_ path: URL = defaultPath) -> RailStore {
        (try? Data(contentsOf: path)).flatMap(decode) ?? RailStore()
    }
    func write(_ path: URL = defaultPath) throws {
        try FileManager.default.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true)
        try encoded().write(to: path, options: .atomic)
    }
}

/** One of the floating panel's open tabs, as saved for relaunch. */
struct FloatTabState: Codable, Equatable {
    var url: String?
    var title: String
    var muted = true
}

/** Where a floating-browser tab is: in the panel, expanded into a starfield tab, or in its own window. */
enum TabHome: String, Codable { case floating, main, window
    /** Sound is off by default only in the floating panel. */
    var mutedByDefault: Bool { self == .floating }
}

/** The floating panel as saved: its tabs, the one in front, the rail's width and whether it floats above other apps. */
struct FloatSession: Codable, Equatable {
    var tabs: [FloatTabState] = []
    var current: Int?
    var railExpanded = true
    var onTop = true
    var shown = false

    static let railIcons: Double = 52, railFull: Double = 248
    var railWidth: Double { railExpanded ? FloatSession.railFull : FloatSession.railIcons }
    mutating func toggleRail() { railExpanded.toggle() }

    /** Saved from the live tabs: blank ones are left out; the current index follows. */
    static func make(tabs: [FloatTabState], current: Int?, railExpanded: Bool, onTop: Bool, shown: Bool) -> FloatSession {
        var kept: [FloatTabState] = [], cur: Int?
        for (i, t) in tabs.enumerated() where t.url != nil {
            if i == current { cur = kept.count }
            kept.append(t)
        }
        return FloatSession(tabs: kept, current: cur ?? (kept.isEmpty ? nil : kept.count - 1), railExpanded: railExpanded, onTop: onTop, shown: shown)
    }
}
