// Draws the widgets' real faces (StarfieldWidgets/Faces.swift) at their iOS point sizes into PNGs, from made-up data
// in the routes' shapes, in the three states. Run: tools/widget-shots.sh [out-dir]. Mac only; no app build needed.
import SwiftUI
import AppKit

func decode<T: Decodable>(_ t: T.Type, _ s: String) -> T { try! JSONDecoder().decode(t, from: Data(s.utf8)) }
let now = Date()
let iso = ISO8601DateFormatter()
let today = iso.string(from: now.addingTimeInterval(-40 * 60))
let att = decode(Attention.self, #"{"count":180,"bySource":{"baton":2,"waiting":175,"pass":3},"items":[{"id":"b29","source":"baton","title":"baton #29: Synths and instruments","ageDays":0.04},{"id":"b17","source":"baton","title":"baton #17: Open source audit","ageDays":0.2},{"id":"p1","source":"pass","title":"ozo: Pops Panel Placement","ageDays":0.01,"open":{"kind":"pass","pass":"ozo-pops-panel-2"}},{"id":"w4","source":"waiting","title":"Quitting Live: don't save the patch","ageDays":0},{"id":"w5","source":"waiting","title":"Go through staging: 297 items","ageDays":0},{"id":"w6","source":"waiting","title":"Choose licences","ageDays":0}]}"#)
let sites = decode(Sites.self, #"{"sites":[{"id":"ozo-site","live":{"commit":"48b3f80","at":"\#(today)","smoke":{"result":"pass"}},"health":{"state":"gated","code":401}},{"id":"ozo-fm","live":{"commit":"bd5094e","at":"\#(today)","smoke":{"result":"pass"}},"health":{"state":"gated","code":401}},{"id":"viviv-site","live":{"commit":"32271c5","at":"2026-12-06T22:28:58Z","smoke":{"result":"pass"}},"health":{"state":"gated","code":401}},{"id":"ozo-studio","live":{"commit":"0de127b","at":"2026-12-06T04:04:25Z","smoke":{"result":"pass"}},"health":{"state":"gated","code":401}}],"status":{"last":{"site":"ozo-studio","step":"done"}}}"#)
let baton = decode(Baton.self, #"{"counts":{"open":51,"claimed":1,"blocked":0,"waiting":2,"done":4},"machines":[{"host":"mini","claimed":[],"open":10,"lastMoved":"\#(today)"},{"host":"pc","claimed":[{"number":30,"title":"Updates"}],"open":19},{"host":"any","open":20}],"waiting":[{"number":17,"title":"Open source audit"},{"number":29,"title":"Synths and instruments"}]}"#)
let voice = decode(Voice.self, #"{"total":248,"heard":5,"triage":40,"left":45}"#)
let streams = decode(Streams.self, #"{"manager":true,"rows":[{"spec":{"id":"holo-main","dest":"twitch"},"status":{"state":"recording","mode":"test","kbps":7000,"outKbps":5400,"pageFps":60,"encFps":59.6,"audioDb":-14,"look":"Nebula","uptime":2530,"drops":0,"holoLuma":38}}],"build":"2540f95"}"#)

let ok = Snapshot(at: now.addingTimeInterval(-3 * 60), attention: att, sites: sites, baton: baton, voice: voice, streams: streams, fresh: true)
var needs = ok
needs.attention?.items.insert(.init(id: "d1", source: "deploy", title: "ozo-studio 6f5ed25 waits for your yes", ageDays: 0, open: nil), at: 0)
needs.attention?.bySource["deploy"] = 1
needs.sites?.sites[1].live?.smoke?.result = "fail"
needs.streams?.rows[0].status?.state = "stalled"
needs.streams?.rows[0].status?.mode = "live"
needs.streams?.rows[0].status?.outKbps = 6400
var stale = ok; stale.fresh = false; stale.at = now.addingTimeInterval(-52 * 60)

let size: [Fam: CGSize] = [.small: CGSize(width: 170, height: 170), .medium: CGSize(width: 364, height: 170), .large: CGSize(width: 364, height: 382), .xl: CGSize(width: 795, height: 378.5),
                           .circular: CGSize(width: 72, height: 72), .rectangular: CGSize(width: 172, height: 76), .inline: CGSize(width: 240, height: 22)]

struct Tile: View {
    let item: Item; let fam: Fam; let snap: Snapshot
    var body: some View {
        let st = isStale(snap, now: now)
        let s = size[fam]!
        let lock = fam == .circular || fam == .rectangular || fam == .inline
        Group {
            if fam == .xl { PoolView(pool: item.pool, snap: snap, stale: st) }
            else { FaceView(look: Look(face: face(item, snap, now: now), stale: st, at: snap.at), fam: fam) }
        }
        .padding(lock ? 0 : (fam == .small ? 14 : 16))
        .frame(width: s.width, height: s.height, alignment: .topLeading)
        .foregroundStyle(lock ? Color.white : Dial.ink)
        .background(lock ? AnyView(Color.clear) : AnyView(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Dial.face)))
        .clipShape(RoundedRectangle(cornerRadius: lock ? 0 : 22, style: .continuous))
    }
}
struct Board: View {
    let title: String
    let rows: [[AnyView]]
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(.white.opacity(0.7))
            ForEach(Array(rows.enumerated()), id: \.offset) { _, r in HStack(alignment: .top, spacing: 22) { ForEach(Array(r.enumerated()), id: \.offset) { $0.element } } }
        }
        .padding(28)
        .background(LinearGradient(colors: [Color(red: 0.07, green: 0.06, blue: 0.16), Color(red: 0.02, green: 0.02, blue: 0.04)], startPoint: .topTrailing, endPoint: .bottomLeading))
        .environment(\.colorScheme, .dark)
    }
}
func t(_ i: Item, _ f: Fam, _ s: Snapshot = ok) -> AnyView { AnyView(Tile(item: i, fam: f, snap: s)) }

@MainActor func write(_ v: some View, _ name: String, _ dir: URL) {
    let r = ImageRenderer(content: v); r.scale = 2
    guard let cg = r.cgImage else { print("no image: \(name)"); return }
    let rep = NSBitmapImageRep(cgImage: cg)
    try! rep.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(name))
    print("wrote \(name) \(cg.width)x\(cg.height)")
}

let out = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? "shots")
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
MainActor.assumeIsolated {
    drawLinksAsLabels = true
    write(Board(title: "Command Center · small, medium, large", rows: [
        [t(.needs, .small), t(.deploys, .small), t(.designs, .small), t(.voice, .small), t(.machines, .small), t(.pin, .small)],
        [t(.baton, .medium), t(.sites, .medium), t(.builds, .medium)],
        [t(.needs, .large), t(.baton, .large), t(.sites, .large)],
    ]), "command.png", out)
    write(Board(title: "Stream Center · small, medium, large", rows: [
        [t(.live, .small), t(.audience, .small), t(.scene, .small), t(.fm, .small), t(.audio, .small), t(.rec, .small), t(.health, .small)],
        [t(.live, .medium), t(.health, .medium), t(.scene, .medium)],
        [t(.health, .large)],
    ]), "stream.png", out)
    write(Board(title: "Lock Screen · circular, rectangular, inline", rows: [
        Item.command.map { t($0, .circular) }, Item.stream.map { t($0, .circular) },
        [t(.needs, .rectangular), t(.deploys, .rectangular), t(.baton, .rectangular), t(.live, .rectangular)],
        [t(.needs, .inline), t(.deploys, .inline), t(.live, .inline)],
    ]), "lock.png", out)
    write(Board(title: "iPad · extra large", rows: [[t(.needs, .xl)], [t(.live, .xl)]]), "xl.png", out)
    write(Board(title: "States · normal · something needs you · stale (Mac not reachable)", rows: [
        [t(.needs, .small), t(.deploys, .medium), t(.live, .small), t(.needs, .circular)],
        [t(.needs, .small, needs), t(.deploys, .medium, needs), t(.live, .small, needs), t(.needs, .circular, needs)],
        [t(.needs, .small, stale), t(.deploys, .medium, stale), t(.live, .small, stale), t(.needs, .circular, stale)],
        [t(.sites, .medium, needs), t(.health, .medium, needs), t(.needs, .rectangular, stale)],
    ]), "states.png", out)
}
