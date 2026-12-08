// starfield widgets: reading the Mac. The app keeps the Mac's tailnet name in the shared app group (WidgetBridge.swift
// in the app); the widget asks the same read-only routes the app does, all at once, each with a short timeout, and
// keeps the last good answer in the app group so a widget shows what it last knew (marked stale) when the Mac is
// asleep or off the tailnet. Nothing here sends a token or reads the Keychain.
import Foundation
import WidgetKit

enum Shared {
    static let group = "group.io.viviv.command-station"
    static let hostKey = "tailnetHost"
    static var defaults: UserDefaults? { UserDefaults(suiteName: group) }
    static var host: String { cleanHost(defaults?.string(forKey: hostKey)) }
    private static var cacheURL: URL? { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appendingPathComponent("widget-snapshot.json") }
    static func load() -> Snapshot? {
        guard let u = cacheURL, let d = try? Data(contentsOf: u) else { return nil }
        let dec = JSONDecoder(); dec.dateDecodingStrategy = .secondsSince1970
        return try? dec.decode(Snapshot.self, from: d)
    }
    static func save(_ s: Snapshot) {
        guard let u = cacheURL else { return }
        let enc = JSONEncoder(); enc.dateEncodingStrategy = .secondsSince1970
        try? enc.encode(s).write(to: u, options: .atomic)
    }
}

enum Feed {
    static let uiPort = 5847
    private static func get<T: Decodable>(_ t: T.Type, _ path: String, host: String) async -> (T?, Int?) {
        guard let u = URL(string: "https://\(host):\(uiPort)\(path)") else { return (nil, nil) }
        var req = URLRequest(url: u, timeoutInterval: 6); req.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (d, r) = try? await URLSession.shared.data(for: req), let code = (r as? HTTPURLResponse)?.statusCode else { return (nil, nil) }
        return (code == 200 ? try? JSONDecoder().decode(t, from: d) : nil, code)
    }
    /** One read of every route; merged over the last good read and kept. Without a host, the cached copy (or empty). */
    static func read(now: Date = Date()) async -> Snapshot {
        let old = Shared.load()
        let host = Shared.host
        guard !host.isEmpty else { var s = old ?? .empty; s.fresh = false; return s }
        async let a = get(Attention.self, "/api/attention", host: host)
        async let si = get(Sites.self, "/api/sites", host: host)
        async let b = get(Baton.self, "/api/baton", host: host)
        async let v = get(Voice.self, "/api/voice-queue", host: host)
        async let st = get(Streams.self, "/api/streams", host: host)
        let (att, sites, baton, voice, streams) = await (a, si, b, v, st)
        let answered = [att.1, sites.1, baton.1, voice.1, streams.1].contains { $0 != nil }
        guard answered else { var s = old ?? .empty; s.fresh = false; return s }
        let s = Snapshot(at: now, attention: att.0, sites: sites.0, baton: baton.0, voice: voice.0, streams: streams.0,
                         streamsWhy: streams.1 == 403 ? "tailnet" : streams.0 == nil ? "down" : nil, fresh: true).merged(over: old)
        Shared.save(s)
        return s
    }
}

struct DialEntry: TimelineEntry {
    let date: Date
    let snap: Snapshot
    let item: Item
    var stale: Bool { isStale(snap, now: date) }
    var noHost: Bool { Shared.host.isEmpty }
}

/** Every 15 minutes (WidgetKit may stretch it); a stale entry is added for when the read is 20 minutes old. */
func dialTimeline(item: Item, snap: Snapshot, now: Date = Date()) -> Timeline<DialEntry> {
    var entries = [DialEntry(date: now, snap: snap, item: item)]
    if snap.fresh { entries.append(DialEntry(date: snap.at.addingTimeInterval(20 * 60 + 1), snap: snap, item: item)) }
    return Timeline(entries: entries, policy: .after(now.addingTimeInterval(15 * 60)))
}
