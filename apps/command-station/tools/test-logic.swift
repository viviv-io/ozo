// Checks for CommandStation/BrowserLogic.swift (the browser's plain logic). Run: tools/test-logic.sh
import Foundation
var fails = 0, runs = 0
func check(_ ok: Bool, _ what: String, line: Int = #line) { runs += 1; if !ok { fails += 1; print("FAIL line \(line): \(what)") } }

check(BarLogic.classify("") == .empty, "empty")
check(BarLogic.classify("> new tab") == .command("new tab"), "command")
check(BarLogic.classify("127.0.0.1:1112") == .address(URL(string: "http://127.0.0.1:1112")!), "loopback gets http")
check(BarLogic.classify("ozo-site.pages.dev/x") == .address(URL(string: "https://ozo-site.pages.dev/x")!), "domain gets https")
check(BarLogic.classify("https://a.b/c?d=1") == .address(URL(string: "https://a.b/c?d=1")!), "full address as it is")
check(BarLogic.classify("localhost:5847/#/daw") == .address(URL(string: "http://localhost:5847/#/daw")!), "localhost with hash")
check(BarLogic.classify("senes") == .words("senes"), "a word is words")
check(BarLogic.classify("how to tune a sub 37") == .words("how to tune a sub 37"), "a sentence is words")
check(BarLogic.classify("v1.2") == .words("v1.2"), "a version is not an address")
check(BarLogic.classify("box.tail0.ts.net:1112") == .address(URL(string: "https://box.tail0.ts.net:1112")!), "tailnet name gets https")

let dirty = URL(string: "https://x.com/a?utm_source=t&id=3&fbclid=abc&si=9#h")!
check(BarLogic.clean(dirty).absoluteString == "https://x.com/a?id=3#h", "clean keeps id and anchor: \(BarLogic.clean(dirty))")
check(BarLogic.clean(URL(string: "https://x.com/a?utm_medium=e")!).absoluteString == "https://x.com/a", "clean drops an empty query")

let served = [1112: URL(string: "https://box.tail0.ts.net:1112/")!]
check(BarLogic.tailnet(URL(string: "http://127.0.0.1:1112/docs/parcels/x?q=1#top")!, served: served)?.absoluteString == "https://box.tail0.ts.net:1112/docs/parcels/x?q=1#top", "tailnet keeps path, query, anchor")
check(BarLogic.tailnet(URL(string: "http://127.0.0.1:9/")!, served: served) == nil, "unserved port has no tailnet link")
check(BarLogic.tailnet(URL(string: "https://a.dev/")!, served: served)?.absoluteString == "https://a.dev/", "public stays")

check(BarLogic.score("sen", title: "senes") == 80, "prefix")
check(BarLogic.score("eq", title: "beleb EQ") == 60, "word prefix")
check(BarLogic.score("zzz", title: "senes") == 0, "no match")
check(BarLogic.score("stems mixer", title: "Mixer", extra: "a song's stems") > 0, "words across title and extra")
check(SearchEngine.duckduckgo.url("a&b c")!.absoluteString == "https://duckduckgo.com/?q=a%26b%20c", "search encodes & and space")
check(BarLogic.shortHost(URL(string: "https://www.example.com/x")!) == "example.com", "short host")

// Title-bar double-click (ChromeLogic.swift): System Settings > Desktop & Dock.
check(TitleBarAction.from(setting: "Maximize", legacyMinimize: nil) == .zoom, "Maximize zooms")
check(TitleBarAction.from(setting: "Minimize", legacyMinimize: nil) == .minimize, "Minimize minimises")
check(TitleBarAction.from(setting: "None", legacyMinimize: true) == .none, "None does nothing, whatever the old key says")
check(TitleBarAction.from(setting: nil, legacyMinimize: true) == .minimize, "old key alone: minimise")
check(TitleBarAction.from(setting: nil, legacyMinimize: nil) == .zoom, "nothing set: zoom")

// The floating browser's rail (RailLogic.swift): dock, reorder, groups, folding, the shared file, expand and collapse.
var rail = RailStore()
let cf = rail.dock(url: "https://dash.cloudflare.com/abc/pages", title: "Pages")
check(cf.group == "Cloudflare", "dash.cloudflare.com docks under Cloudflare")
rail.dock(url: "http://127.0.0.1:1112/docs/parcels/starfield", title: "starfield")
rail.dock(url: "https://ozo.viviv.io/", title: "ozo")
rail.dock(url: "https://fm.ozo.viviv.io", title: "fm")
rail.dock(url: "https://example.com/a", title: "")
check(rail.items.first { $0.url.contains("1112") }?.group == "Docs", "viviv-docs docks under Docs")
check(rail.items.first { $0.url.contains("example") }?.title == "example.com", "an empty title becomes the host")
check(rail.grouped().map(\.group) == ["Sites", "Cloudflare", "Docs", "Other"], "groups in the standard order: \(rail.grouped().map(\.group))")
check(rail.grouped()[0].items.map(\.title) == ["ozo", "fm"], "a group keeps docking order")
let again = rail.dock(url: "https://OZO.viviv.io", title: "ozo home")
check(rail.items.count == 5 && again.title == "ozo home", "docking the same page again updates it, never twice")
check(rail.isDocked("https://ozo.viviv.io/") && !rail.isDocked("https://ozo.viviv.io/x"), "matching ignores host case and a trailing slash only")
let fm = rail.items.first { $0.title == "fm" }!.id, ozo = again.id
check(rail.move(fm, by: -1) && rail.grouped()[0].items.map(\.title) == ["fm", "ozo home"], "Alt+Up moves within the group")
check(!rail.move(fm, by: -1), "Alt+Up at the top of a group does nothing")
check(!rail.move(ozo, by: 1), "Alt+Down at the bottom of a group does nothing (never jumps groups)")
let ex = rail.items.first { $0.url.contains("example") }!.id
rail.move(ex, before: fm)
check(rail.grouped()[0].items.map(\.title) == ["example.com", "fm", "ozo home"] && rail.items.first { $0.id == ex }?.group == "Sites", "a drag onto an item takes its place and group")
rail.setGroup(ex, "Other")
check(rail.grouped().last?.items.map(\.title) == ["example.com"], "moving to a group puts it at the end")
rail.dock(url: "https://news.example.org", title: "News", group: "Reading")
check(rail.groupOrder.last == "Reading", "a custom group comes after the standard four")
rail.toggleFold("Docs"); check(rail.isFolded("Docs"), "fold"); rail.toggleFold("Docs"); check(!rail.isFolded("Docs"), "unfold")
rail.toggleFold("Sites")
rail.undock(cf.id)
check(!rail.isDocked("https://dash.cloudflare.com/abc/pages") && rail.grouped().allSatisfy { $0.group != "Cloudflare" }, "undock; an empty group is not shown")
// Persistence: the same JSON the web rail reads (modules/web-rail), written and read back from a file.
let tmpRail = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("rail-\(UUID().uuidString)/web-rail.json")
try? rail.write(tmpRail)
let back = RailStore.read(tmpRail)
check(back == rail, "the rail round-trips through its file")
check(RailStore.read(tmpRail.appendingPathExtension("missing")) == RailStore(), "a missing file is an empty rail")
check(RailStore.decode(Data("not json".utf8)) == nil, "a broken file is not read as a rail")
let webJSON = #"{"version":1,"items":[{"id":"w1","url":"https://viviv.io/","title":"viviv","group":"Sites"},{"id":"bad","url":"javascript:alert(1)","title":"x","group":"Other"}],"folded":["Docs"]}"#
let fromWeb = RailStore.decode(Data(webJSON.utf8))
check(fromWeb?.items.map(\.id) == ["w1"] && fromWeb?.folded == ["Docs"], "a list docked from the web reads here; non-web links are dropped")
try? FileManager.default.removeItem(at: tmpRail.deletingLastPathComponent())
// Expand and collapse: the rail's width, where sound is off, and the saved panel.
var fs = FloatSession()
check(fs.railWidth == FloatSession.railFull, "the rail starts expanded")
fs.toggleRail(); check(fs.railWidth == FloatSession.railIcons, "collapsed: icons only"); fs.toggleRail(); check(fs.railExpanded, "and back")
check(TabHome.floating.mutedByDefault && !TabHome.main.mutedByDefault && !TabHome.window.mutedByDefault, "muted by default only in the floating panel")
let saved = FloatSession.make(tabs: [FloatTabState(url: "https://a.dev", title: "a"), FloatTabState(url: nil, title: "New tab"), FloatTabState(url: "https://b.dev", title: "b", muted: false)], current: 2, railExpanded: false, onTop: false, shown: true)
check(saved.tabs.count == 2 && saved.current == 1 && saved.tabs[1].muted == false, "blank tabs are left out and the current one follows")
let enc = try? JSONEncoder().encode(saved)
check(enc.flatMap { try? JSONDecoder().decode(FloatSession.self, from: $0) } == saved, "the floating panel round-trips (tabs, mute, rail, on top, shown)")
check(FloatSession.make(tabs: [FloatTabState(url: nil, title: "x")], current: 0, railExpanded: true, onTop: true, shown: false).current == nil, "nothing open: no current tab")

// Relaunch lands where he was (LaunchLogic.swift): the place and each place's page, saved and read back.
let places = ["command", "picks", "browser", "agents", "promo", "sites", "cloudflare", "streams"]
check(LaunchState.place(nil, valid: places, fallback: "command") == "command", "a first launch opens on Command")
check(LaunchState.place("sites", valid: places, fallback: "command") == "sites", "a relaunch opens the place he was on")
check(LaunchState.place("gone", valid: places, fallback: "command") == "command", "a place that no longer exists falls back")
let home = URL(string: "http://127.0.0.1:5847/command.html#/command/sites")!
check(LaunchState.resume("http://127.0.0.1:5847/command.html#/command/records", home: home)?.absoluteString == "http://127.0.0.1:5847/command.html#/command/records", "the page and its hash route come back")
check(LaunchState.resume("http://127.0.0.1:9999/x", home: home) == nil, "a page on another server is not resumed")
check(LaunchState.resume("https://box.tail0.ts.net:5847/command.html", home: URL(string: "https://other.tail0.ts.net:5847/command.html")!) == nil, "nor one from another tailnet host")
check(LaunchState.resume(nil, home: home) == nil, "nothing saved: the home page")
var ls = LaunchState(place: "promo")
ls.remember("command", page: URL(string: "http://127.0.0.1:5847/command.html#/command/timeline"))
ls.remember("command", page: URL(string: "about:blank"))
check(ls.pages["command"]?.hasSuffix("#/command/timeline") == true, "about:blank never replaces a real page")
let suite = "starfield-test-\(UUID().uuidString)"
let defaults = UserDefaults(suiteName: suite)!
ls.save(defaults)
check(LaunchState.load(defaults) == ls, "launch state round-trips through UserDefaults")
check(LaunchState.load(UserDefaults(suiteName: suite + "-empty")!) == LaunchState(), "nothing saved reads as a first launch")
defaults.removePersistentDomain(forName: suite)

// Focus mode (FocusLogic.swift)
check(FocusGray.parse(["type": "design-pass:focus", "gray": true]) == true, "focus on")
check(FocusGray.parse(["gray": false]) == false, "focus off without a type")
check(FocusGray.parse(["type": "other", "gray": true]) == nil, "another type is not a focus message")
check(FocusGray.parse(["gray": "yes"]) == nil, "a string is not a flag")
check(FocusGray.parse("gray") == nil, "a bare string is not a focus message")
check(FocusGray.parse(["gray": 1]) == nil, "a number is not a flag")
check(FocusGray.ownPage(host: "127.0.0.1", port: 4377), "the queue on loopback may ask")
check(!FocusGray.ownPage(host: "127.0.0.1", port: 5847), "another local port may not")
check(!FocusGray.ownPage(host: "evil.example", port: 4377), "another host may not")
check(FocusGray.isGray(asked: true, onQueue: true), "gray on the queue")
check(!FocusGray.isGray(asked: true, onQueue: false), "never gray off the queue")
check(!FocusGray.isGray(asked: false, onQueue: true), "not asked, not gray")

// ---- SplashLogic (SplashLogic.swift): timelines and data
func chk(_ what: String, _ ok: Bool, line: Int = #line) { check(ok, what, line: line) }
do {
    chk("resume is under 400 ms", SplashTime.resumeMs < 400)
    let r0 = SplashLogic.resume(0)
    chk("resume starts formed and not handed over (never black)", r0.form == 1 && r0.p == 0 && r0.resume)
    chk("resume is over at resumeMs", SplashLogic.resume(SplashTime.resumeMs).p == 1)
    chk("a boot loops until it is told to resolve", SplashLogic.boot(10, resolveAt: nil).p == 0)
    chk("a boot resolves in SplashTime.resolve", SplashLogic.boot(5 + SplashTime.resolve, resolveAt: 5).p == 1)
    chk("the intro plays before a boot resolves", SplashLogic.resolveStart(ready: true, c: 0.5, current: nil) == nil && SplashLogic.resolveStart(ready: true, c: 1.5, current: nil) == 1.5 && SplashLogic.resolveStart(ready: false, c: 3, current: nil) == nil)
    chk("the resolve start sticks", SplashLogic.resolveStart(ready: true, c: 9, current: 2) == 2)
    chk("a short trip away does not play the resume, a long one does, never mid-boot", !SplashLogic.shouldResume(away: 0.5, booting: false) && SplashLogic.shouldResume(away: 2, booting: false) && !SplashLogic.shouldResume(away: 9, booting: true))
    chk("the whole boot intro is short", SplashTime.minLoad + SplashTime.resolve < 2.5)
    chk("the warp only speeds up", SplashLogic.warpPhase(0.9) < SplashLogic.warpPhase(1.2) && SplashLogic.warpPhase(1.2) < SplashLogic.warpPhase(1.4) && SplashLogic.warpPhase(2.0) - SplashLogic.warpPhase(1.9) > SplashLogic.warpPhase(0.5) - SplashLogic.warpPhase(0.4))
    chk("the seeded stars and motes are the same every time", SplashLogic.stars.count == 260 && SplashLogic.motes.count == 280 && SplashLogic.stars[0].th == SplashLogic.stars[0].th)
    var r = SplashRNG(1), r2 = SplashRNG(1)
    chk("the generator repeats", r.next() == r2.next())
    chk("every mote lands on the mark", SplashLogic.motes.allSatisfy { abs($0.tx) < 22 && abs($0.ty) < 20 })
}

print(fails == 0 ? "logic: \(runs) checks pass" : "logic: \(fails) of \(runs) failed")
exit(fails == 0 ? 0 : 1)
