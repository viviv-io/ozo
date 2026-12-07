// The new-tab page: the owner's home base, a start page like Safari's but dark and his own (6 Dec 2026: "more like
// safari but for my links, big projects get bigger tiles"). A big bar (focused), a first-run card with the five
// shortcuts, then Favorites as a tile wall (the big projects as big tiles; his pins grow big once visited often;
// drag a link or a tab in to pin it, drag tiles to reorder), what needs him (waiting-on-you, designs, the sky,
// sites), Recently viewed cards with snapshots, Suggestions (the named servers and ozo's pages) and the stray
// served ports folded under Other servers. Edit (bottom right) chooses the sections. It shows the last saved answer
// at once, then refreshes; each part says when its data is missing, and nothing is invented.
import SwiftUI

struct NewTabPage: View {
    @EnvironmentObject var station: Station
    @ObservedObject var browser: Browser
    @ObservedObject private var home = HomeStore.shared
    @AppStorage("newTabHintsDone") private var hintsDone = false
    @State private var editingPins = false
    @State private var editSections = false
    @State private var otherOpen = false
    @State private var titles: [Int: String] = [:]
    @AppStorage("newTabHidden") private var hiddenRaw = ""

    @Environment(\.horizontalSizeClass) private var size

    private var cols: [GridItem] { [GridItem(.adaptive(minimum: size == .compact ? 280 : 340), spacing: 16, alignment: .top)] }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                BarView(browser: browser, big: true)
                    .frame(maxWidth: 760)
                    .padding(.top, size == .compact ? 8 : 36)
                freshness
                if !hintsDone { hints.frame(maxWidth: 760) }
                VStack(alignment: .leading, spacing: 22) {
                    if shown(.favorites) { favorites }
                    let now: [Section] = [.needs, .designs, .sky, .sites].filter(shown)
                    if !now.isEmpty {
                        LazyVGrid(columns: cols, alignment: .leading, spacing: 16) {
                            if shown(.needs) { card { needsYou } }
                            if shown(.designs) { card { designs } }
                            if shown(.sky) { card { sky } }
                            if shown(.sites) { card { sites } }
                        }
                    }
                    if shown(.recent) { recent }
                    if shown(.suggestions) { card { servers } }
                    if shown(.pages) { card { ozoPages } }
                    if shown(.other) { otherServers }
                }
                .frame(maxWidth: 1280)
                footer
            }
            .padding(.horizontal, size == .compact ? 12 : 24).padding(.bottom, 28)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await home.refresh(station) }
        .task {
            while !Task.isCancelled {
                await home.refresh(station)
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    private func card<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        c().padding(16).starBacking(18).glassPanel(18)
    }

    // MARK: freshness and hints

    private var freshness: some View {
        HStack(spacing: 8) {
            if home.loading { ProgressView().controlSize(.mini).accessibilityLabel("Refreshing") }
            if let e = home.error {
                StarMissing(text: home.data == nil ? e : "Showing what was saved \(home.age ?? "earlier"). \(e)")
            } else if let a = home.age {
                Text("Updated \(a)").font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Button { Task { await home.refresh(station) } } label: { Label("Refresh", systemImage: "arrow.clockwise").font(.caption) }
                .buttonStyle(.plain).foregroundStyle(.secondary).frame(minHeight: Star.target)
        }
        .frame(maxWidth: 760)
    }

    private var hints: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(size == .compact ? "Five things to know" : "Five keys to know").font(.headline)
                Spacer()
                Button("Got it") { hintsDone = true }.buttonStyle(.borderedProminent).tint(Star.ecto.opacity(0.35)).frame(minHeight: Star.target)
                    .accessibilityLabel("Got it, hide these hints")
            }
            let touch = size == .compact
            let rows: [(String, String)] = touch ? [
                ("Bar", "Tap it: an address, a search, a page, a Parcel, or > for commands"),
                ("＋", "A new tab opens this page with the bar ready"),
                ("Tabs", "The stack button finds an open tab"),
                ("✦", "The sparkle asks the assistant about this page and your tabs"),
                ("Hold", "Hold a tile to pin it, move it or open it in a new tab"),
            ] : [
                ("⌘T", "New tab, with this bar ready: type anything"),
                ("⌘L", "The bar on any page: address, search, pages, Parcels, > commands"),
                ("⇧⌘T", "Bring back the tab you just closed"),
                ("⇧⌘A", "Find an open tab"),
                ("⌘J", "Ask the assistant about this page and your tabs"),
            ]
            ForEach(rows, id: \.0) { r in
                HStack(spacing: 12) { StarKey(keys: r.0).frame(width: 64, alignment: .leading); Text(r.1).font(.callout) }
                    .accessibilityElement(children: .combine)
            }
            if !touch { Text("Also: ⌘1 to ⌘9 jump to a tab, ⇧⌘S puts the tabs down the side, ⌘D pins a page here.").font(.caption).foregroundStyle(.secondary) }
        }
        .padding(16).starBacking(18).glassPanel(18)
    }

    // MARK: sections

    private var needsYou: some View {
        let w = home.data?.waiting
        return StarSection(title: "Needs you", symbol: "hand.raised", missing: missingNote(w?.data, w?.why, none: noData), trailing: {
            Button(w?.count.map { "All \($0)" } ?? "Open") { open(station.docsPage("/docs/parcels/waiting-on-you")) }.buttonStyle(.plain).foregroundStyle(Star.ecto).frame(minHeight: Star.target)
                .accessibilityLabel(w?.count.map { "Open all \($0) waiting-on-you items" } ?? "Open waiting-on-you")
        }) {
            let items = Array((w?.items ?? []).prefix(5))
            if items.isEmpty { Text("Nothing waiting on you.").foregroundStyle(.secondary) }
            ForEach(items) { i in
                StarRow(title: i.item, detail: i.why, tag: "P\(i.priority) · \(i.group)", tagColor: i.priority <= 1 ? Star.pink : i.priority == 2 ? Star.amber : Star.violet, hint: "Opens waiting-on-you") {
                    open(station.docsPage("/docs/parcels/waiting-on-you"))
                }
            }
        }
    }

    private var designs: some View {
        let d = home.data?.designs
        return StarSection(title: "Designs waiting", symbol: "checkmark.seal", missing: missingNote(d?.data, d?.why, none: noData), trailing: {
            Button("Queue") { station.place = .picks }.buttonStyle(.plain).foregroundStyle(Star.ecto).frame(minHeight: Star.target).accessibilityLabel("Open the design queue")
        }) {
            if d?.inboxUp == false { StarMissing(text: "The design queue (port \(Station.picksPort)) isn't answering, so a pass won't open until it is back.") }
            let items = d?.items ?? []
            if items.isEmpty { Text("Nothing waiting on a pick.").foregroundStyle(.secondary) }
            ForEach(items) { i in
                StarRow(title: i.title, detail: [i.project, i.blocking.map { "blocking \($0)" }, i.ageDays.map(ageText)].compactMap { $0 }.joined(separator: " · "), tag: "Pick", tagColor: Star.pink, hint: "Opens the pass in Designs") {
                    station.openPass(i.pass)
                }
            }
        }
    }

    private var sky: some View {
        let a = home.data?.attention
        return StarSection(title: "Today in the sky", symbol: "sparkles", missing: missingNote(a?.data, a?.why, none: noData), trailing: {
            Button("Sky") { station.place = .command }.buttonStyle(.plain).foregroundStyle(Star.ecto).frame(minHeight: Star.target).accessibilityLabel("Open the Command center's sky")
        }) {
            // The sky's events, other than the waiting-on-you rows already listed above.
            let items = Array((a?.items ?? []).filter { $0.source != "waiting" }.prefix(6))
            let more = (a?.count ?? 0) - items.count
            if items.isEmpty { Text(a?.count ?? 0 > 0 ? "Only waiting-on-you items today (\(a?.count ?? 0)), listed under Needs you." : "Nothing in the sky right now.").foregroundStyle(.secondary) }
            ForEach(items) { i in
                StarRow(title: i.title, detail: i.detail, tag: sourceName(i.source), tagColor: Star.violet) { openAttention(i) }
            }
            if !items.isEmpty && more > 0 { Text("and \(more) more in the sky").font(.caption).foregroundStyle(.secondary) }
        }
    }

    private var sites: some View {
        let s = home.data?.sites
        return StarSection(title: "Live sites", symbol: "globe", missing: missingNote(s?.data, s?.why, none: noData), trailing: {
            Button("Sites") { station.place = .sites }.buttonStyle(.plain).foregroundStyle(Star.ecto).frame(minHeight: Star.target).accessibilityLabel("Open Sites")
        }) {
            if s?.data == "partial", let why = s?.why { StarMissing(text: why) }
            if let r = s?.running {
                StarRow(title: r.waitingForOwner != nil ? "A deploy of \(r.site ?? "a site") is waiting for your yes" : "Deploying \(r.site ?? "a site")", detail: r.waitingForOwner ?? r.step, tag: "Deploy", tagColor: Star.amber) { station.place = .sites }
            }
            let list = s?.sites ?? []
            if list.isEmpty { Text("No sites in the deploy record.").foregroundStyle(.secondary) }
            ForEach(list) { site in
                let h = site.health?.state
                StarRow(title: site.id,
                        detail: [site.live?.commit.map { "live \($0)" }, site.smoke?.result.map { "smoke \($0)" }, site.notDeployed.flatMap { $0 > 0 ? "\($0) commits not deployed" : nil }].compactMap { $0 }.joined(separator: " · "),
                        tag: h ?? "health missing", tagColor: h == nil ? .secondary : h == "up" || h == "ok" ? Star.ecto : h == "gated" ? Star.violet : Star.pink,
                        hint: "Opens the site") {
                    open(site.address.flatMap(URL.init(string:)))
                }
            }
        }
    }

    private var servers: some View {
        let s = home.data?.servers
        return StarSection(title: "Servers", symbol: "server.rack", missing: missingNote(s?.data, s?.why, none: noData), trailing: {
            if let sum = s?.summary { Text(sum.components(separatedBy: ";").first ?? sum).font(.caption).foregroundStyle(.secondary) }
        }) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 6, alignment: .leading)], alignment: .leading, spacing: 6) {
                ForEach(s?.services ?? []) { x in
                    let u = (Station.isMac ? x.url : x.tailnet).flatMap(URL.init(string:))
                    StarChip(title: x.name, state: x.up ? .up : (x.optional == true ? .idle : .down), detail: ":\(x.port)", action: u == nil ? nil : { open(u) })
                        .help(u == nil ? "On the Mac only (not served on the tailnet)" : "Open \(x.name)")
                }
            }
        }
    }

    // MARK: Favorites: a tile wall, big projects big

    /** A favorite: one of the built-in places, or one of his pins. */
    struct Fav: Identifiable {
        let id: String
        let title: String
        var subtitle: String?
        let symbol: String
        var tint: Color = Star.ecto
        var big: Bool
        var alert = false
        var pin: SavedPage?
        let open: () -> Void
    }

    /** The rule for size: the big projects are big; a pin grows big once its site has 25 visits. */
    static let bigVisits = 25

    private var favs: [Fav] {
        let d = home.data
        let up = { (port: Int) -> Bool? in d?.servers?.services?.first { $0.port == port }?.up }
        let state = { (port: Int) -> String? in up(port).map { $0 ? "up" : "down" } }
        var f: [Fav] = [
            Fav(id: "ozo", title: "ozo", subtitle: state(Station.uiPort).map { "dev page, \($0)" } ?? "dev page", symbol: "music.note", tint: Star.ecto, big: true, alert: up(Station.uiPort) == false) { open(station.base) },
            Fav(id: "senes", title: "senes", subtitle: "songs as clips and scenes", symbol: "square.grid.3x3", tint: Star.violet, big: true) { open(station.ozoPage("/daw")) },
            Fav(id: "agents", title: "Agents", subtitle: "what's running now", symbol: "person.3.sequence", tint: Star.violet, big: true) { station.place = .agents },
            Fav(id: "docs", title: "viviv-docs", subtitle: "Parcels and docs", symbol: "book", tint: Star.ecto, big: true, alert: up(1112) == false) { open(station.docsBase) },
            Fav(id: "inbox", title: "Design queue", subtitle: d?.designs.map { "\($0.count ?? 0) waiting on a pick" } ?? "design passes", symbol: "checkmark.seal", tint: Star.pink, big: true, alert: (d?.designs?.count ?? 0) > 0) { station.place = .picks },
            Fav(id: "sites", title: "Sites", subtitle: siteLine, symbol: "globe", tint: Star.amber, big: true, alert: d?.sites?.running?.waitingForOwner != nil) { station.place = .sites },
            Fav(id: "waiting", title: "Waiting on you", subtitle: d?.waiting?.count.map { "\($0) open" }, symbol: "hand.raised", tint: Star.pink, big: false) { open(station.docsPage("/docs/parcels/waiting-on-you")) },
            Fav(id: "promo", title: "Promo kit", symbol: "megaphone", tint: Star.amber, big: false) { station.place = .promo },
            Fav(id: "command", title: "Command", subtitle: "the sky", symbol: "command", big: false) { station.place = .command },
            Fav(id: "streams", title: "Streams", symbol: "dot.radiowaves.left.and.right", big: false) { station.place = .streams },
        ]
        #if os(macOS)
        f.append(Fav(id: "capture", title: "capture", subtitle: "opens in the background", symbol: "record.circle", tint: Star.violet, big: false) { Clip.note(Station.launchApp("io.viviv.capture") ? "capture is open" : "capture isn't installed on this Mac") })
        f.append(Fav(id: "dokod", title: "dokod", subtitle: "the Live dock helper", symbol: "dock.rectangle", tint: Star.violet, big: false) { Clip.note(Station.launchApp("io.viviv.livedock") ? "dokod is open" : "dokod isn't installed on this Mac") })
        #endif
        for p in browser.pins {
            f.append(Fav(id: "pin-\(p.id)", title: p.title, subtitle: BarLogic.shortHost(p.url), symbol: tabSymbol(p.url), tint: Star.amber, big: browser.visitCount(p.url) >= Self.bigVisits, pin: p) { open(p.url) })
        }
        return f
    }
    private var siteLine: String? {
        guard let s = home.data?.sites else { return nil }
        if s.running?.waitingForOwner != nil { return "a deploy waits for your yes" }
        guard let list = s.sites, !list.isEmpty else { return nil }
        let behind = list.reduce(0) { $0 + ($1.notDeployed ?? 0) }
        return "\(list.count) live" + (behind > 0 ? ", \(behind) commits not deployed" : "")
    }

    private var favorites: some View {
        let all = favs
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Favorites").font(.title3.weight(.semibold)).accessibilityAddTraits(.isHeader)
                Spacer()
                if !browser.pins.isEmpty {
                    Button(editingPins ? "Done" : "Edit pins") { editingPins.toggle() }.buttonStyle(.plain).foregroundStyle(Star.ecto).frame(minHeight: Star.target)
                }
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: size == .compact ? 150 : 210), spacing: 12)], spacing: 12) {
                ForEach(all.filter(\.big)) { f in favTile(f, big: true) }
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 132), spacing: 10)], spacing: 10) {
                ForEach(all.filter { !$0.big }) { f in favTile(f, big: false) }
            }
            Text(browser.pins.isEmpty ? "Drag a link or a tab here to pin it, or press ⌘D on a page." : "Drag a link or a tab here to pin it; drag pins to reorder. A pin grows big after \(Self.bigVisits) visits.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(16).starBacking(20).glassPanel(20)
        .dropDestination(for: URL.self) { urls, _ in
            urls.forEach { browser.addPin($0) }
            return !urls.isEmpty
        }
    }

    @ViewBuilder private func favTile(_ f: Fav, big: Bool) -> some View {
        let tile = Group {
            if big {
                StarBigTile(title: f.title, subtitle: f.subtitle, symbol: f.symbol, tint: f.tint, alert: f.alert, action: f.open)
            } else {
                StarTile(title: f.title, subtitle: f.subtitle, symbol: f.symbol, tint: f.tint, editing: editingPins && f.pin != nil, onRemove: { if let p = f.pin { browser.unpin(p) } }, action: f.open)
            }
        }
        if let p = f.pin {
            tile
                .draggable(p.url)
                .dropDestination(for: URL.self) { urls, _ in
                    let at = browser.pins.firstIndex(of: p)
                    urls.forEach { browser.addPin($0, at: at) }
                    return !urls.isEmpty
                }
                .contextMenu {
                    Button("Open in a new tab") { station.show(p.url, newTab: true) }
                    Button("Move earlier") { browser.movePin(p, by: -1) }
                    Button("Move later") { browser.movePin(p, by: 1) }
                    Button("Remove from Favorites", role: .destructive) { browser.unpin(p) }
                }
        } else {
            tile
        }
    }

    // MARK: Recently viewed

    private var recent: some View {
        let pins = Set(browser.pins.map(\.url))
        let list = Array(browser.recent.filter { !pins.contains($0.url) }.prefix(8))
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Recently viewed").font(.title3.weight(.semibold)).accessibilityAddTraits(.isHeader)
                Spacer()
                if !list.isEmpty { Button("Clear") { browser.clearRecent() }.buttonStyle(.plain).foregroundStyle(.secondary).frame(minHeight: Star.target).accessibilityLabel("Clear recently viewed") }
            }
            if list.isEmpty { Text("Pages you open show up here.").font(.callout).foregroundStyle(.secondary) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 190), spacing: 12)], spacing: 12) {
                ForEach(list) { p in
                    Button { open(p.url) } label: {
                        VStack(alignment: .leading, spacing: 0) {
                            ZStack {
                                Rectangle().fill(Star.fill)
                                if let img = Thumbs.image(p.url) { img.resizable().scaledToFill() } else { StarGlyph(symbol: tabSymbol(p.url), tint: Star.ecto.opacity(0.8), size: 34) }
                            }
                            .frame(height: 104).clipped()
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.title).font(.callout.weight(.medium)).lineLimit(1)
                                Text(BarLogic.shortHost(p.url)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }.padding(10)
                        }
                        .background(RoundedRectangle(cornerRadius: 14).fill(Star.fill))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Star.line))
                        .contentShape(RoundedRectangle(cornerRadius: 14))
                    }
                    .buttonStyle(StarPressStyle())
                    .accessibilityLabel("\(p.title), \(BarLogic.shortHost(p.url))")
                    .draggable(p.url)
                    .contextMenu {
                        Button("Open in a new tab") { station.show(p.url, newTab: true) }
                        Button("Add to Favorites") { browser.addPin(p.url, title: p.title) }
                    }
                }
            }
        }
        .padding(16).starBacking(20).glassPanel(20)
    }

    // MARK: ozo's pages, other servers

    private var ozoPages: some View {
        let pg = home.data?.pages
        return StarSection(title: "ozo pages", symbol: "music.note.list", missing: (pg?.items?.isEmpty ?? true) ? (missingNote(pg?.data, pg?.why, none: noData) ?? "ozo lists no pages") : nil) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 6, alignment: .leading)], alignment: .leading, spacing: 6) {
                ForEach(pg?.items ?? []) { p in
                    Button { open(station.ozoPage(p.path)) } label: {
                        Text(p.title).font(.callout).lineLimit(1).padding(.horizontal, 10).frame(maxWidth: .infinity, minHeight: Star.target, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 9).fill(Star.fill)).overlay(RoundedRectangle(cornerRadius: 9).stroke(Star.line)).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).help(p.line).accessibilityLabel("ozo page: \(p.title)").accessibilityHint(p.line)
                }
            }
        }
    }

    /** Served ports nobody named in the health list: one each (by port), folded away, named by their page title. */
    private var strays: [QuickLink] {
        var seen = Set<Int>()
        return station.links.filter { $0.group == "served" && seen.insert($0.port).inserted }.sorted { $0.port < $1.port }
    }
    private var otherServers: some View {
        let list = strays
        return DisclosureGroup(isExpanded: $otherOpen) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 170), spacing: 6, alignment: .leading)], alignment: .leading, spacing: 6) {
                ForEach(list) { l in
                    let u = station.address(l)
                    StarChip(title: titles[l.port] ?? "Port \(String(l.port))", state: .idle, detail: ":" + String(l.port), action: u == nil ? nil : { open(u) })
                        .help(u == nil ? "On the Mac only" : (u?.absoluteString ?? ""))
                }
            }
            .padding(.top, 8)
            .task(id: otherOpen) { if otherOpen { await nameStrays(list) } }
        } label: {
            Text("Other servers (\(String(list.count)))").font(.callout).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 16).padding(.vertical, 10).starBacking(16).glassPanel(16)
    }
    /** Each stray port's page title, asked once (a quick GET; loopback on the Mac, the tailnet elsewhere). */
    private func nameStrays(_ list: [QuickLink]) async {
        await withTaskGroup(of: (Int, String?).self) { g in
            for l in list where titles[l.port] == nil {
                guard let u = station.address(l) else { continue }
                g.addTask {
                    var r = URLRequest(url: u, timeoutInterval: 2)
                    r.cachePolicy = .reloadIgnoringLocalCacheData
                    guard let (d, _) = try? await URLSession.shared.data(for: r), let html = String(data: d.prefix(20000), encoding: .utf8),
                          let m = html.range(of: #"(?is)<title[^>]*>(.*?)</title>"#, options: .regularExpression) else { return (l.port, nil) }
                    let t = String(html[m]).replacingOccurrences(of: #"(?is)</?title[^>]*>"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
                    return (l.port, t.isEmpty ? nil : String(t.prefix(40)))
                }
            }
            for await (p, t) in g { if let t { titles[p] = t } }
        }
    }

    // MARK: footer and sections

    enum Section: String, CaseIterable, Identifiable {
        case favorites, needs, designs, sky, sites, recent, suggestions, pages, other
        var id: String { rawValue }
        var title: String {
            switch self {
            case .favorites: "Favorites"; case .needs: "Needs you"; case .designs: "Designs waiting"; case .sky: "Today in the sky"; case .sites: "Live sites"
            case .recent: "Recently viewed"; case .suggestions: "Servers"; case .pages: "ozo pages"; case .other: "Other servers"
            }
        }
    }
    private func shown(_ s: Section) -> Bool { !hiddenRaw.split(separator: ",").contains(Substring(s.rawValue)) }
    private func setShown(_ s: Section, _ on: Bool) {
        var h = Set(hiddenRaw.split(separator: ",").map(String.init))
        if on { h.remove(s.rawValue) } else { h.insert(s.rawValue) }
        hiddenRaw = h.sorted().joined(separator: ",")
    }

    private var footer: some View {
        HStack(spacing: 10) {
            Picker("Search with", selection: $browser.engine) {
                ForEach(SearchEngine.allCases) { Text($0.title).tag($0) }
            }
            .fixedSize()
            .accessibilityLabel("Search engine for the bar")
            Spacer()
            if hintsDone { Button("Show the key hints") { hintsDone = false }.buttonStyle(.plain).foregroundStyle(.secondary).frame(minHeight: Star.target) }
            Button { editSections = true } label: { Label("Edit", systemImage: "slider.horizontal.3").frame(minHeight: Star.target) }
                .buttonStyle(.bordered)
                .accessibilityLabel("Choose the sections on this page")
                .popover(isPresented: $editSections) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Show on the start page").font(.headline)
                        ForEach(Section.allCases) { s in
                            Toggle(s.title, isOn: Binding(get: { shown(s) }, set: { setShown(s, $0) })).frame(minHeight: Star.target)
                        }
                    }
                    .padding(16).frame(minWidth: 240).preferredColorScheme(.dark)
                }
        }
        .font(.callout)
        .frame(maxWidth: 1280)
    }

    // MARK: helpers

    private var noData: String { home.error ?? "Loading…" }
    private func open(_ u: URL?) {
        guard let u else { Clip.note("Not reachable from this device"); return }
        station.show(u, newTab: false)
    }
    private func openAttention(_ i: HomeData.AItem) {
        guard let o = i.opens else { return }
        if o.hasPrefix("design pass ") { station.openPass(String(o.dropFirst("design pass ".count))) } else { open(station.reach(o)) }
    }
    private func sourceName(_ s: String) -> String {
        switch s { case "pass": "Design"; case "staging": "Staging"; case "deploy": "Deploy"; case "waiting": "Waiting"; case "experimental": "Try"; default: s.capitalized }
    }
    private func ageText(_ d: Double) -> String { d < 1 / 24 ? "just now" : d < 1 ? "\(Int(d * 24)) h" : "\(Int(d)) d" }
    private func countText(_ n: Int?, _ word: String) -> String? { n.map { "\($0) \(word)" } }
}
