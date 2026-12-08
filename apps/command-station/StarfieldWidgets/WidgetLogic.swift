// starfield widgets: the plain logic (no SwiftUI), tested by tools/test-widgets.sh.
// What the read routes send (GET /api/attention, /api/sites, /api/baton, /api/voice-queue, /api/streams on the Mac's
// tailnet name), the snapshot kept in the app group as the last good read, and one Face per widget item: the title,
// the big value, the ring's share, a few lines, an alert when something needs the owner, and the buttons.
// Buttons only ever open starfield (a starfield:// link) or refresh the widget. A widget never deploys, approves, goes
// live, rolls back, spends or deletes: those open starfield at the page whose confirm does it. No PIN or token is read
// here; the Site PIN widget only opens the PIN card.
// Look C, Ring Dials (picked 7 Dec 2026, design pass starfield-ios-widgets).
import Foundation

// ---------------------------------------------------------------- what the routes send (every field optional where it can be missing)
struct Attention: Codable, Equatable {
    struct Open: Codable, Equatable { var kind: String?; var pass: String?; var path: String? }
    struct Item: Codable, Equatable { var id: String; var source: String; var title: String; var ageDays: Double?; var open: Open? }
    var count: Int
    var bySource: [String: Int]
    var items: [Item]
}
struct Sites: Codable, Equatable {
    struct Smoke: Codable, Equatable { var result: String? }
    struct Live: Codable, Equatable { var commit: String?; var at: String?; var smoke: Smoke? }
    struct Health: Codable, Equatable { var state: String?; var code: Int? }
    struct Site: Codable, Equatable { var id: String; var live: Live?; var health: Health? }
    struct Run: Codable, Equatable { var site: String?; var target: String?; var commit: String?; var startedAt: String?; var step: String? }
    struct Status: Codable, Equatable { var running: Run?; var last: Run? }
    var sites: [Site]
    var status: Status?
}
struct Baton: Codable, Equatable {
    struct Counts: Codable, Equatable { var open: Int; var claimed: Int; var blocked: Int; var waiting: Int; var done: Int }
    struct Job: Codable, Equatable { var number: Int; var title: String }
    struct Machine: Codable, Equatable { var host: String; var claimed: [Job]?; var open: Int?; var lastHandoff: String?; var lastMoved: String?; var quietHours: Int? }
    var counts: Counts
    var machines: [Machine]?
    var waiting: [Job]?
}
struct Voice: Codable, Equatable { var total: Int?; var heard: Int?; var triage: Int?; var left: Int? }
struct Streams: Codable, Equatable {
    struct Spec: Codable, Equatable { var id: String; var dest: String? }
    struct Status: Codable, Equatable {
        var state: String; var mode: String?; var kbps: Double?; var outKbps: Double?; var pageFps: Double?; var encFps: Double?
        var audioDb: Double?; var look: String?; var uptime: Double?; var drops: Int?; var holoLuma: Double?
    }
    struct Row: Codable, Equatable { var spec: Spec; var status: Status? }
    var manager: Bool?
    var rows: [Row]
    var build: String?
}

// ---------------------------------------------------------------- the snapshot: one read of every route, kept as the last good one
struct Snapshot: Codable, Equatable {
    var at: Date
    var attention: Attention?
    var sites: Sites?
    var baton: Baton?
    var voice: Voice?
    var streams: Streams?
    /** Why streams are missing: "tailnet" when the Mac keeps them to itself (403), "down" when nothing answered. */
    var streamsWhy: String?
    /** True when this read reached the Mac; false for a cached copy shown because the Mac did not answer. */
    var fresh: Bool

    static let empty = Snapshot(at: .distantPast, fresh: false)
    /** Fills in what this read missed from the last good one, so a route that blinked does not blank a widget. */
    func merged(over old: Snapshot?) -> Snapshot {
        guard let old else { return self }
        var s = self
        s.attention = attention ?? old.attention; s.sites = sites ?? old.sites; s.baton = baton ?? old.baton
        s.voice = voice ?? old.voice; s.streams = streams ?? (streamsWhy == "tailnet" ? nil : old.streams)
        return s
    }
}

/** A snapshot is stale when the Mac did not answer this time, or the last answer is older than `limit`. */
func isStale(_ s: Snapshot, now: Date, limit: TimeInterval = 20 * 60) -> Bool {
    !s.fresh || now.timeIntervalSince(s.at) > limit
}

// ---------------------------------------------------------------- items and faces
enum Pool: String, Codable { case command, stream }
enum Item: String, CaseIterable, Codable {
    case needs, deploys, baton, designs, voice, sites, builds, machines, pin
    case live, audience, scene, fm, audio, rec, health
    var pool: Pool { [.live, .audience, .scene, .fm, .audio, .rec, .health].contains(self) ? .stream : .command }
    static var command: [Item] { allCases.filter { $0.pool == .command } }
    static var stream: [Item] { allCases.filter { $0.pool == .stream } }
}
/** The glyphs (drawn in Glyphs.swift, the engine-icon family on a 48 grid). */
enum GlyphKey: String, Codable {
    case needs, deploy, baton, designs, voice, sites, build, machines, pin, live, eye, chat, scene, fm, speaker, mute, rec, pulse, out, chev, off, refresh, star
}
enum Tone: String, Codable { case ok, warn, bad }
/** tap: runs in the widget and is safe to undo (only Refresh today). open: opens starfield at a page. confirm: opens
 *  starfield at the page whose confirm does it (Go Live, approving a deploy); the widget itself never does it. */
enum ActKind: String, Codable { case tap, open, confirm }
struct Act: Equatable { var label: String; var kind: ActKind; var glyph: GlyphKey; var link: URL? }
struct FaceLine: Equatable { var t: String; var v: String? = nil; var tone: Tone? = nil }
struct Face: Equatable {
    var item: Item
    var title: String
    var glyph: GlyphKey
    var hero: String
    var unit: String
    /** 0...1: how full the ring is. */
    var share: Double
    var lines: [FaceLine] = []
    /** Set when something needs the owner: the face turns red and this line shows. */
    var alert: String? = nil
    var acts: [Act] = []
    /** What a Lock Screen circle shows (a few characters). */
    var circ: String
    /** The Lock Screen's one line above the clock. */
    var inline: String
    /** Nothing to show (the route is missing): the face says why instead of a number. */
    var missing: String? = nil
}

enum Links {
    static func page(_ p: String) -> URL? { URL(string: "starfield://open?page=\(p)") }
    static func pass(_ id: String) -> URL? {
        guard id.range(of: #"^[A-Za-z0-9._-]{1,80}$"#, options: .regularExpression) != nil else { return page("designs") }
        return URL(string: "starfield://open?pass=\(id)")
    }
}

private func plural(_ n: Int, _ one: String, _ many: String) -> String { n == 1 ? one : many }
private func short(_ s: String, _ n: Int = 34) -> String { s.count <= n ? s : String(s.prefix(n - 1)) + "…" }
private func clamp(_ x: Double) -> Double { max(0, min(1, x)) }
/** A count on a ring that never fills: 0 empty, about half at `half`. */
func ringShare(_ n: Int, half: Int) -> Double { n <= 0 ? 0 : clamp(Double(n) / Double(n + max(1, half))) }
/** "2026-12-07T17:25:00Z" → "17:25" today, "yesterday", or "7 Dec". */
func when(_ iso: String?, now: Date, cal: Calendar = .current) -> String? {
    guard let iso else { return nil }
    let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return nil }
    if cal.isDate(d, inSameDayAs: now) { let h = cal.component(.hour, from: d), m = cal.component(.minute, from: d); return String(format: "%02d:%02d", h, m) }
    if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(d, inSameDayAs: y) { return "yesterday" }
    let df = DateFormatter(); df.dateFormat = "d MMM"; df.locale = Locale(identifier: "en_GB"); return df.string(from: d)
}
private func age(_ days: Double?) -> String? {
    guard let d = days else { return nil }
    let m = Int(d * 24 * 60)
    return m < 60 ? (m < 2 ? "now" : "\(m) min") : m < 48 * 60 ? "\(m / 60) h" : "\(m / 1440) d"
}
private func tidyTitle(_ t: String) -> String { t.replacingOccurrences(of: #"^baton #(\d+): "#, with: "#$1 ", options: .regularExpression) }

/** Every face from one snapshot. Missing routes give a face that says so rather than a made-up number. */
func face(_ item: Item, _ s: Snapshot, now: Date = Date()) -> Face {
    switch item {
    case .needs:
        guard let a = s.attention else { return gone(item, "Needs You", .needs, "Command center not answering") }
        let deploy = a.items.first { $0.source == "deploy" }
        return Face(item: item, title: "Needs You", glyph: .needs, hero: "\(a.count)", unit: "waiting on you", share: ringShare(a.count, half: 40),
                    lines: a.items.prefix(6).map { FaceLine(t: short(tidyTitle($0.title)), v: age($0.ageDays)) },
                    alert: deploy.map { "Deploy waiting: \(short(tidyTitle($0.title), 24))" },
                    acts: [Act(label: "Open", kind: .open, glyph: .chev, link: Links.page("command"))],
                    circ: "\(a.count)", inline: "Needs You \(a.count)")
    case .deploys:
        guard let a = s.attention else { return gone(item, "Deploys", .deploy, "Command center not answering") }
        let waiting = a.items.filter { $0.source == "deploy" }
        let n = a.bySource["deploy"] ?? waiting.count
        let lines: [FaceLine] = n > 0 ? waiting.prefix(3).map { FaceLine(t: short(tidyTitle($0.title)), v: age($0.ageDays), tone: .warn) }
            : (s.sites?.sites ?? []).prefix(3).map { FaceLine(t: $0.id, v: $0.live?.commit, tone: $0.live?.smoke?.result == "fail" ? .bad : .ok) }
        return Face(item: item, title: "Deploys", glyph: .deploy, hero: "\(n)", unit: n == 1 ? "waiting for your yes" : n == 0 ? "waiting for a yes" : "waiting for your yes", share: n > 0 ? 1 : 0,
                    lines: lines, alert: n > 0 ? "\(n) \(plural(n, "deploy", "deploys")) to approve" : nil,
                    acts: n > 0 ? [Act(label: "Open to approve", kind: .confirm, glyph: .out, link: Links.page("sites"))] : [Act(label: "Sites", kind: .open, glyph: .chev, link: Links.page("sites"))],
                    circ: "\(n)", inline: n > 0 ? "\(n) \(plural(n, "deploy", "deploys")) to approve" : "No deploy waiting")
    case .baton:
        guard let b = s.baton else { return gone(item, "Baton", .baton, "baton not answering") }
        var lines = (b.machines ?? []).map { m -> FaceLine in
            let c = m.claimed?.count ?? 0
            return FaceLine(t: m.host, v: "\(m.open ?? 0) open" + (c > 0 ? " · \(c) running" : ""))
        }
        if b.counts.waiting > 0 { lines.insert(FaceLine(t: "Waiting on you", v: "\(b.counts.waiting)", tone: .warn), at: 0) }
        lines += (b.waiting ?? []).prefix(3).map { FaceLine(t: short("#\($0.number) \($0.title)")) }
        return Face(item: item, title: "Baton", glyph: .baton, hero: "\(b.counts.open)", unit: "open jobs", share: ringShare(b.counts.open, half: 40),
                    lines: lines, alert: b.counts.waiting > 0 ? "\(b.counts.waiting) \(plural(b.counts.waiting, "job waits", "jobs wait")) on you" : nil,
                    acts: [Act(label: "Open", kind: .open, glyph: .chev, link: Links.page("baton"))],
                    circ: "\(b.counts.open)", inline: "Baton \(b.counts.open) open" + (b.counts.waiting > 0 ? " · \(b.counts.waiting) wait" : ""))
    case .designs:
        guard let a = s.attention else { return gone(item, "Design Passes", .designs, "Command center not answering") }
        let passes = a.items.filter { $0.source == "pass" }
        let n = a.bySource["pass"] ?? passes.count
        let top = passes.first?.open?.pass
        return Face(item: item, title: "Design Passes", glyph: .designs, hero: "\(n)", unit: "waiting on a pick", share: ringShare(n, half: 3),
                    lines: passes.prefix(3).map { FaceLine(t: short($0.title), v: age($0.ageDays)) },
                    acts: [Act(label: "Pick", kind: .open, glyph: .chev, link: top.flatMap(Links.pass) ?? Links.page("designs"))],
                    circ: "\(n)", inline: n == 0 ? "No designs to pick" : "\(n) \(plural(n, "design", "designs")) to pick")
    case .voice:
        guard let v = s.voice, let t = v.triage else { return gone(item, "Voice Queue", .voice, "voice queue not answering") }
        return Face(item: item, title: "Voice Queue", glyph: .voice, hero: "\(t)", unit: "to triage", share: ringShare(t, half: 20),
                    lines: [FaceLine(t: "Left", v: v.left.map(String.init)), FaceLine(t: "Heard", v: v.heard.map(String.init)), FaceLine(t: "In the queue", v: v.total.map(String.init))],
                    acts: [Act(label: "Open", kind: .open, glyph: .chev, link: Links.page("command"))],
                    circ: "\(t)", inline: "Voice \(t) to triage")
    case .sites:
        guard let x = s.sites, !x.sites.isEmpty else { return gone(item, "Site Health", .sites, "Sites not answering") }
        let failing = x.sites.filter { $0.live?.smoke?.result == "fail" || $0.health?.state == "down" }
        let up = x.sites.count - failing.count
        let lines = (failing + x.sites.filter { f in !failing.contains(where: { $0.id == f.id }) }).map { site -> FaceLine in
            let bad = failing.contains { $0.id == site.id }
            let smoke = site.live?.smoke?.result.map { "smoke \($0)" } ?? "no smoke yet"
            return FaceLine(t: site.id, v: smoke + (site.health?.code.map { " · \($0)" } ?? ""), tone: bad ? .bad : .ok)
        }
        return Face(item: item, title: "Site Health", glyph: .sites, hero: "\(up)/\(x.sites.count)", unit: failing.isEmpty ? "up, behind the PIN" : "up", share: Double(up) / Double(x.sites.count),
                    lines: lines, alert: failing.first.map { "\($0.id): \($0.live?.smoke?.result == "fail" ? "smoke test fails" : "down")" },
                    acts: [Act(label: "Refresh", kind: .tap, glyph: .refresh, link: nil)],
                    circ: "\(up)/\(x.sites.count)", inline: "Sites \(up)/\(x.sites.count) up")
    case .builds:
        guard let x = s.sites, !x.sites.isEmpty else { return gone(item, "Last Builds", .build, "Sites not answering") }
        let last = x.status?.last
        let sorted = x.sites.sorted { ($0.live?.at ?? "") > ($1.live?.at ?? "") }
        let newest = sorted.first
        let failed = last?.step == "failed" || last?.step == "fail"
        return Face(item: item, title: "Last Builds", glyph: .build, hero: newest?.live?.commit ?? "—", unit: newest.map { "\($0.id) · \(when($0.live?.at, now: now) ?? "")" } ?? "no deploys",
                    share: failed ? 0.25 : 1,
                    lines: sorted.map { FaceLine(t: $0.id, v: [$0.live?.commit, when($0.live?.at, now: now)].compactMap { $0 }.joined(separator: " · "), tone: $0.live?.smoke?.result == "fail" ? .bad : .ok) },
                    alert: failed ? "\(last?.site ?? "a site") build failed" : nil,
                    acts: [Act(label: "Open", kind: .open, glyph: .chev, link: Links.page("sites"))],
                    circ: "\(x.sites.count)", inline: newest.map { "\($0.id) \($0.live?.commit ?? "")" } ?? "No builds")
    case .machines:
        guard let b = s.baton, let ms = b.machines, !ms.isEmpty else { return gone(item, "Machines", .machines, "baton not answering") }
        // baton knows each machine's jobs and when it last moved one; it does not know whether the machine is on.
        let real = ms.filter { $0.host != "any" }
        let busy = real.filter { ($0.claimed?.count ?? 0) > 0 }.count
        return Face(item: item, title: "Machines", glyph: .machines, hero: "\(busy)/\(real.count)", unit: "working on a job", share: real.isEmpty ? 0 : Double(busy) / Double(real.count),
                    lines: real.map { m in FaceLine(t: m.host, v: (m.claimed?.first.map { "#\($0.number)" } ?? "idle") + (when(m.lastMoved, now: now).map { " · moved \($0)" } ?? "")) },
                    acts: [Act(label: "Open", kind: .open, glyph: .chev, link: Links.page("agents"))],
                    circ: "\(busy)/\(real.count)", inline: real.map(\.host).joined(separator: " · "))
    case .pin:
        return Face(item: item, title: "Site PIN", glyph: .pin, hero: "", unit: "Opens the PIN card in starfield", share: 0,
                    acts: [Act(label: "Open card", kind: .open, glyph: .chev, link: Links.page("pin"))],
                    circ: "", inline: "Site PIN")
    case .live, .audience, .scene, .fm, .audio, .rec, .health:
        return streamFace(item, s, now: now)
    }
}

private func gone(_ item: Item, _ title: String, _ g: GlyphKey, _ why: String) -> Face {
    Face(item: item, title: title, glyph: g, hero: "—", unit: why, share: 0, acts: [Act(label: "Open", kind: .open, glyph: .chev, link: Links.page(item.pool == .stream ? "streams" : "command"))], circ: "–", inline: "\(title) –", missing: why)
}
private func uptime(_ s: Double?) -> String {
    guard let s else { return "" }
    let n = Int(s); return n < 60 ? "\(n) s" : n < 3600 ? "\(n / 60) min" : "\(n / 3600) h \((n % 3600) / 60) min"
}
private func clock(_ s: Double?) -> String {
    guard let s else { return "--:--" }
    let n = Int(s); return n >= 3600 ? String(format: "%d:%02d:%02d", n / 3600, (n % 3600) / 60, n % 60) : String(format: "%02d:%02d", n / 60, n % 60)
}
/** Twitch's ceiling for video plus audio (the Streams page draws the same line). */
let capKbps = 6000.0

private func streamFace(_ item: Item, _ s: Snapshot, now: Date) -> Face {
    let titles: [Item: (String, GlyphKey)] = [.live: ("Live", .live), .audience: ("Audience", .eye), .scene: ("Scene", .scene), .fm: ("ozo fm", .fm), .audio: ("Audio", .speaker), .rec: ("Recording", .rec), .health: ("Stream Health", .pulse)]
    let (title, g) = titles[item]!
    guard let st = s.streams else {
        return gone(item, title, g, s.streamsWhy == "tailnet" ? "Streams are kept to the Mac" : "Streams not answering")
    }
    let streams = Links.page("streams")
    let row = st.rows.first { $0.status?.mode == "live" } ?? st.rows.first { $0.status != nil } ?? st.rows.first
    let x = row?.status
    let running = x?.state == "recording"
    let mode = x?.mode == "live" ? "Live" : running ? "Test" : "Stopped"
    switch item {
    case .live:
        let stalled = x?.state == "stalled" || x?.state == "error"
        let hero = stalled ? (x?.state == "error" ? "Error" : "Stalled") : (row == nil ? "None" : mode)
        return Face(item: item, title: title, glyph: g, hero: hero, unit: row.map { "\($0.spec.id) · \(running ? "running \(uptime(x?.uptime))" : x?.state ?? "stopped")" } ?? "no streams yet",
                    share: x?.mode == "live" ? 1 : running ? 0.6 : 0,
                    lines: [FaceLine(t: "Stream", v: row?.spec.id), FaceLine(t: "To", v: row?.spec.dest), FaceLine(t: "Build", v: st.build)],
                    alert: stalled ? "\(row?.spec.id ?? "Stream") \(x?.state ?? "")" : nil,
                    acts: x?.mode == "live" ? [Act(label: "Streams", kind: .open, glyph: .chev, link: streams)] : [Act(label: "Go Live", kind: .confirm, glyph: .out, link: streams)],
                    circ: x?.mode == "live" ? "LIVE" : running ? "TEST" : "OFF", inline: row.map { "\(mode) · \($0.spec.id)" } ?? "No streams")
    case .audience:
        // No route sends viewers or chat yet: the face says so rather than inventing a number.
        return Face(item: item, title: title, glyph: g, hero: "—", unit: "no viewer count yet", share: 0, lines: [FaceLine(t: "Mode", v: mode)],
                    acts: [Act(label: "Streams", kind: .open, glyph: .chev, link: streams)], circ: "–", inline: "Audience –", missing: "no viewer count yet")
    case .scene:
        return Face(item: item, title: title, glyph: g, hero: x?.look ?? "—", unit: x?.look == nil ? "no look on screen" : "on screen now", share: x?.look == nil ? 0 : 1,
                    lines: st.rows.prefix(3).map { FaceLine(t: $0.spec.id, v: $0.status?.look) },
                    acts: [Act(label: "Change", kind: .open, glyph: .chev, link: streams)], circ: "◆", inline: "Scene: \(x?.look ?? "–")")
    case .fm:
        return Face(item: item, title: title, glyph: g, hero: "—", unit: "no now-playing route yet", share: 0,
                    acts: [Act(label: "Streams", kind: .open, glyph: .chev, link: streams)], circ: "♪", inline: "ozo fm", missing: "no now-playing route yet")
    case .audio:
        let db = x?.audioDb
        let silent = running && (db ?? -99) < -55
        return Face(item: item, title: title, glyph: silent ? .mute : g, hero: db.map { String(format: "%.0f", $0).replacingOccurrences(of: "-", with: "−") } ?? "—", unit: "dBFS out", share: clamp(((db ?? -60) + 60) / 60),
                    alert: silent ? "Silent while the stream runs" : nil,
                    acts: [Act(label: "Streams", kind: .open, glyph: .chev, link: streams)], circ: db.map { String(format: "%.0f", $0) } ?? "–", inline: "Audio \(db.map { String(format: "%.0f dB", $0) } ?? "–")")
    case .rec:
        return Face(item: item, title: title, glyph: g, hero: running ? clock(x?.uptime) : "Off", unit: running ? (x?.mode == "live" ? "live, and kept on the Mac" : "to a file on the Mac") : "not recording", share: running ? 1 : 0,
                    acts: [Act(label: "Streams", kind: .open, glyph: .chev, link: streams)], circ: running ? "REC" : "OFF", inline: running ? "REC \(clock(x?.uptime))" : "Not recording")
    case .health:
        let fps = x?.encFps ?? x?.pageFps
        let kbps = x?.outKbps ?? x?.kbps
        let over = (kbps ?? 0) > capKbps && x?.mode == "live"
        let dark = (x?.holoLuma ?? 99) < 8
        var lines = [FaceLine(t: "Bitrate", v: kbps.map { String(format: "%.1f of 6 Mb/s", $0 / 1000) }, tone: over ? .bad : .ok)]
        lines.append(FaceLine(t: "Audio", v: x?.audioDb.map { String(format: "%.0f dBFS", $0) }, tone: .ok))
        lines.append(FaceLine(t: "Picture", v: x?.holoLuma.map { dark ? "near black" : String(format: "ok · luma %.0f", $0) }, tone: dark ? .warn : .ok))
        lines.append(FaceLine(t: "Dropped", v: x?.drops.map(String.init), tone: (x?.drops ?? 0) > 0 ? .warn : .ok))
        return Face(item: item, title: title, glyph: g, hero: fps.map { String(format: "%.0f", $0) } ?? "—", unit: "fps", share: clamp((fps ?? 0) / 60), lines: lines,
                    alert: over ? "Bitrate over the cap" : dark ? "Picture near black" : nil,
                    acts: [Act(label: "Open", kind: .open, glyph: .chev, link: streams)], circ: fps.map { String(format: "%.0f", $0) } ?? "–", inline: "\(fps.map { String(format: "%.0f fps", $0) } ?? "–")")
    default:
        return gone(item, title, g, "")
    }
}

/** The extra large face: six tiles of a pool. */
func poolTiles(_ pool: Pool, _ s: Snapshot, now: Date = Date()) -> [Face] {
    (pool == .command ? [Item.needs, .deploys, .baton, .designs, .voice, .sites] : [.live, .audience, .scene, .fm, .audio, .health]).map { face($0, s, now: now) }
}

/** The Mac's tailnet name as the app keeps it ("box.tail0.ts.net"); only ts.net names. Same rule as Station.clean. */
func cleanHost(_ raw: String?) -> String {
    var h = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if let u = URL(string: h), let host = u.host { h = host }
    h = h.split(separator: ":").first.map(String.init) ?? h
    h = h.trimmingCharacters(in: CharacterSet(charactersIn: "/."))
    return h.range(of: #"^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$"#, options: .regularExpression) != nil ? h : ""
}
