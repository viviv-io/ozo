// Checks for StarfieldWidgets/WidgetLogic.swift (the widgets' plain logic). Run: tools/test-widgets.sh
// The fixtures are small, made up, and in the same shape as the read routes (GET /api/attention, /api/sites, ...).
import Foundation
var fails = 0, runs = 0
func check(_ ok: Bool, _ what: String, line: Int = #line) { runs += 1; if !ok { fails += 1; print("FAIL line \(line): \(what)") } }
func decode<T: Decodable>(_ t: T.Type, _ s: String) -> T? { try? JSONDecoder().decode(t, from: Data(s.utf8)) }

let now = ISO8601DateFormatter().date(from: "2026-12-07T18:00:00Z")!
var utc = Calendar(identifier: .gregorian); utc.timeZone = TimeZone(identifier: "UTC")!

let att = decode(Attention.self, #"{"count":5,"bySource":{"baton":1,"waiting":2,"pass":2},"items":[{"id":"baton-17","source":"baton","title":"baton #17: Open source audit","ageDays":0.2,"weight":4,"open":{"kind":"page","port":5847,"path":"/#/command/baton"}},{"id":"p1","source":"pass","title":"ozo: Pops Panel","ageDays":0.01,"open":{"kind":"pass","pass":"ozo-pops-panel-2"}},{"id":"p2","source":"pass","title":"Deck","open":{"kind":"pass","pass":"bad id/../x"}}]}"#)
check(att != nil, "attention decodes, extra fields ignored")
let sites = decode(Sites.self, #"{"dir":"x","sites":[{"id":"ozo-site","live":{"commit":"48b3f80","at":"2026-12-07T17:25:00Z","smoke":{"result":"pass"}},"health":{"state":"gated","code":401}},{"id":"ozo-fm","live":{"commit":"bd5094e","at":"2026-12-06T11:33:00Z","smoke":{"result":"fail"}},"health":{"state":"gated","code":401}},{"id":"ozo-studio"}],"status":{"running":null,"last":{"site":"ozo-studio","step":"done"}}}"#)
check(sites != nil, "sites decode with a site that has no live deploy")
let baton = decode(Baton.self, #"{"counts":{"open":51,"claimed":1,"blocked":0,"waiting":2,"done":4},"machines":[{"host":"mini","claimed":[],"open":10,"lastMoved":"2026-12-07T17:37:04Z"},{"host":"pc","claimed":[{"number":30,"title":"Updates"}],"open":19},{"host":"any","open":20}],"waiting":[{"number":17,"title":"Open source audit","url":"u"}]}"#)
check(baton != nil, "baton decodes")
let voice = decode(Voice.self, #"{"data":"ok","total":248,"heard":5,"triage":40,"left":45}"#)
let streams = decode(Streams.self, #"{"manager":true,"rows":[{"spec":{"id":"holo-main","dest":"twitch"},"status":{"state":"recording","mode":"test","kbps":7000,"outKbps":5400,"pageFps":60,"encFps":59.6,"audioDb":-14,"look":"Nebula","uptime":2530,"drops":0,"holoLuma":38}}],"build":"2540f95"}"#)
check(streams != nil, "streams decode")

var s = Snapshot(at: now, attention: att, sites: sites, baton: baton, voice: voice, streams: streams, fresh: true)

// Needs You
let needs = face(.needs, s, now: now)
check(needs.hero == "5" && needs.alert == nil, "needs: count, no alert without a deploy")
check(needs.lines.first?.t == "#17 Open source audit", "baton titles tidied: \(needs.lines.first?.t ?? "")")
check(needs.lines.first?.v == "4 h", "age in hours: \(needs.lines.first?.v ?? "")")
check(needs.acts.first?.link?.absoluteString == "starfield://open?page=command", "needs opens Command")

// Deploys: none waiting, then one
var d = face(.deploys, s, now: now)
check(d.hero == "0" && d.alert == nil && d.acts.first?.kind == .open, "no deploy: plain open")
var s2 = s
s2.attention?.items.append(.init(id: "deploy-1", source: "deploy", title: "ozo-studio 6f5ed25 waits for your yes", ageDays: 0, open: nil))
s2.attention?.bySource["deploy"] = 1
d = face(.deploys, s2, now: now)
check(d.hero == "1" && d.alert != nil, "a deploy waiting: count and alert")
check(d.acts.first?.kind == .confirm && d.acts.first?.link?.absoluteString == "starfield://open?page=sites", "approve only opens Sites (its confirm)")
check(face(.needs, s2, now: now).alert?.hasPrefix("Deploy waiting") == true, "Needs You flags the deploy")

// Every action only opens starfield or refreshes: nothing in a widget deploys, approves or goes live
for item in Item.allCases {
    for a in face(item, s2, now: now).acts {
        check(a.kind == .tap ? a.link == nil : a.link?.scheme == "starfield", "\(item): \(a.label) only opens starfield")
        if a.kind == .tap { check(a.label == "Refresh", "\(item): the only one-tap action is Refresh") }
    }
}

// Baton and machines
let b = face(.baton, s, now: now)
check(b.hero == "51" && b.alert == "2 jobs wait on you", "baton: open and waiting: \(b.alert ?? "")")
check(b.lines.first?.t == "Waiting on you", "waiting first")
let m = face(.machines, s, now: now)
check(m.hero == "1/2", "machines: busy of real machines (not 'any'): \(m.hero)")
check(m.lines.contains { $0.t == "pc" && $0.v?.hasPrefix("#30") == true }, "pc shows its job")
check(m.unit == "working on a job", "machines never claims a machine is online")

// Designs: a bad pass id falls back to the Designs page
let des = face(.designs, s, now: now)
check(des.hero == "2" && des.acts.first?.link?.absoluteString == "starfield://open?pass=ozo-pops-panel-2", "designs opens the top pass")
check(Links.pass("bad id/../x")?.absoluteString == "starfield://open?page=designs", "unsafe pass id goes to Designs")

// Sites and builds
let site = face(.sites, s, now: now)
check(site.hero == "2/3" && site.alert == "ozo-fm: smoke test fails", "sites: failing first: \(site.hero) \(site.alert ?? "")")
check(site.lines.first?.tone == .bad, "failing site on top")
check(site.acts.first?.kind == .tap, "sites: Refresh is the one tap")
let bl = face(.builds, s, now: now)
check(bl.hero == "48b3f80", "newest live commit: \(bl.hero)")
check(when("2026-12-07T17:25:00Z", now: now, cal: utc) == "17:25", "today as a clock")
check(when("2026-12-06T11:33:00Z", now: now, cal: utc) == "yesterday", "yesterday")
check(when("2026-12-01T11:33:00Z", now: now, cal: utc) == "1 Dec", "older as a date")

// Voice and the PIN (never the PIN)
check(face(.voice, s, now: now).hero == "40", "voice triage")
let pin = face(.pin, s, now: now)
check(pin.hero.isEmpty && pin.acts.first?.link?.absoluteString == "starfield://open?page=pin", "the PIN widget only opens the card")

// Streams
let live = face(.live, s, now: now)
check(live.hero == "Test" && live.acts.first?.kind == .confirm && live.acts.first?.label == "Go Live", "test running: Go Live opens the confirm")
check(face(.health, s, now: now).hero == "60", "fps rounds")
check(face(.health, s, now: now).alert == nil, "test over the cap is not a problem (live re-encodes)")
check(face(.rec, s, now: now).hero == "42:10", "recording clock: \(face(.rec, s, now: now).hero)")
check(face(.scene, s, now: now).hero == "Nebula", "scene is the look")
check(face(.audience, s, now: now).missing != nil, "no viewer route: says so")
var s3 = s; s3.streams = nil; s3.streamsWhy = "tailnet"
check(face(.live, s3, now: now).unit == "Streams are kept to the Mac", "403 on the tailnet: says why")

// Missing routes say so instead of a number
var s4 = s; s4.attention = nil
check(face(.needs, s4, now: now).hero == "—" && face(.needs, s4, now: now).missing != nil, "no attention: a dash and why")

// Stale and merging the last good read
check(!isStale(s, now: now), "fresh read")
check(isStale(s, now: now.addingTimeInterval(30 * 60)), "old read is stale")
var cached = s; cached.fresh = false
check(isStale(cached, now: now), "a cached copy is stale")
var blink = Snapshot(at: now, attention: nil, sites: nil, baton: baton, voice: nil, streams: nil, streamsWhy: "tailnet", fresh: true)
blink = blink.merged(over: s)
check(blink.attention == att && blink.sites == sites && blink.streams == nil, "merge keeps the last good routes, not streams the Mac now keeps to itself")

// Ring shares
check(ringShare(0, half: 10) == 0 && ringShare(10, half: 10) == 0.5 && ringShare(1000, half: 10) < 1, "ring share")
check(poolTiles(.command, s, now: now).count == 6 && poolTiles(.stream, s, now: now).count == 6, "six tiles a pool")

// Host
check(cleanHost("https://Box.tail0.ts.net:5847/") == "box.tail0.ts.net", "host cleaned")
check(cleanHost("example.com") == "", "only ts.net names")

// The snapshot survives the cache round trip
let enc = JSONEncoder(), dec = JSONDecoder()
check((try? dec.decode(Snapshot.self, from: enc.encode(s))) == s, "snapshot round-trips")

print(fails == 0 ? "widgets logic: \(runs) checks passed" : "widgets logic: \(fails) of \(runs) checks failed")
exit(fails == 0 ? 0 : 1)
