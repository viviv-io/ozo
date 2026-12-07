// One bar for everything (⌘L or ⌘T): an address, a search, a starfield place, one of ozo's pages, a server, a design
// pass, a Parcel or doc (viviv-docs search), an open tab, a pin, or a command (">" first: new tab, reload, copy link,
// open Designs …). Results show as you type; ↑ ↓ to move, Return to open, ⌘Return in a new tab, Esc to close.
// Nothing leaves the Mac while typing: the docs and inbox are this Mac's own servers (the tailnet on iPhone and
// iPad); a web search is sent only when Return is pressed on it.
import SwiftUI

struct BarItem: Identifiable {
    let id: String
    let title: String
    var detail: String? = nil
    var kind: String
    var symbol: String
    var tint: Color = Star.ecto
    var score = 0
    /** Runs it; the flag asks for a new tab (⌘Return). */
    let run: (_ newTab: Bool) -> Void
}

/** A command for the bar (">"): its words, shortcut and what it does. */
struct BarCommand {
    let title: String
    var keys: String? = nil
    let symbol: String
    var words = ""
    let run: () -> Void
}

@MainActor
final class BarModel: ObservableObject {
    @Published var text = ""
    @Published var items: [BarItem] = []
    @Published var selected = 0
    @Published var docs: [DocsSearch.Hit] = []
    @Published var docsState: String?
    var tabsOnly = false
    private var docsTask: Task<Void, Never>?

    func update(_ station: Station) {
        items = BarItems.build(text, station: station, docs: docs, tabsOnly: tabsOnly)
        selected = min(selected, max(0, items.count - 1))
        if items.indices.contains(selected) == false { selected = 0 }
    }
    /** Typing: rebuild now, and ask viviv-docs after a short pause (only for words, never for addresses). */
    func typed(_ station: Station) {
        selected = 0
        update(station)
        docsTask?.cancel()
        guard !tabsOnly, case .words(let q) = BarLogic.classify(text), q.count >= 2 else { docs = []; docsState = nil; update(station); return }
        docsTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(180))
            guard !Task.isCancelled else { return }
            let hits = await DocsSearch.run(q, station: station)
            guard !Task.isCancelled, let self else { return }
            self.docs = Array((hits ?? []).prefix(6))
            self.docsState = hits == nil ? "viviv-docs isn't answering, so Parcels aren't searched" : nil
            self.update(station)
        }
    }
    func move(_ d: Int) { guard !items.isEmpty else { return }; selected = (selected + d + items.count) % items.count }
    func runSelected(newTab: Bool) -> Bool {
        guard items.indices.contains(selected) else { return false }
        items[selected].run(newTab)
        return true
    }
}

@MainActor
enum BarItems {
    static func build(_ raw: String, station: Station, docs: [DocsSearch.Hit], tabsOnly: Bool) -> [BarItem] {
        let b = station.browser, home = HomeStore.shared
        let typed = BarLogic.classify(raw)
        var out: [BarItem] = []
        func open(_ u: URL?) -> (Bool) -> Void { { fresh in if let u { station.show(u, newTab: fresh) } } }

        // Open tabs (switching to one never reloads it).
        let q: String = { switch typed { case .words(let w): w; case .address(let u): u.absoluteString; case .command, .empty: "" } }()
        if case .command = typed {} else {
            for t in b.tabs where !t.blank {
                let s = BarLogic.score(q, title: t.title, extra: t.url?.absoluteString ?? "")
                if s > 0 && (tabsOnly || !q.isEmpty) {
                    out.append(BarItem(id: "tab-\(t.id)", title: t.title, detail: t.url.map(BarLogic.shortHost), kind: "Open tab", symbol: t.pinned ? "pin.fill" : "square.on.square", tint: Star.violet, score: s + 15) { _ in
                        b.current = t.id; b.bar = nil; station.place = .browser
                    })
                }
            }
        }
        if tabsOnly { return out.sorted { $0.score > $1.score } }

        switch typed {
        case .empty:
            return []
        case .command(let c):
            return commands(station).compactMap { cmd in
                let s = BarLogic.score(c, title: cmd.title, extra: cmd.words)
                return s > 0 ? BarItem(id: "cmd-\(cmd.title)", title: cmd.title, detail: cmd.keys, kind: "Command", symbol: cmd.symbol, tint: Star.amber, score: s) { _ in cmd.run() } : nil
            }.sorted { $0.score > $1.score }
        case .address(let u):
            out.insert(BarItem(id: "go", title: "Open \(u.absoluteString)", detail: BarLogic.shortHost(u), kind: "Address", symbol: "arrow.up.right.square", score: 1000, run: open(u)), at: 0)
        case .words:
            break
        }

        // starfield's places, ozo's pages, servers, pins, recent, designs, docs.
        func add(_ id: String, _ title: String, _ detail: String?, _ kind: String, _ symbol: String, _ tint: Color = Star.ecto, extra: String = "", bonus: Int = 0, run: @escaping (Bool) -> Void) {
            let s = BarLogic.score(q, title: title, extra: extra + " " + kind)
            if s > 0 { out.append(BarItem(id: id, title: title, detail: detail, kind: kind, symbol: symbol, tint: tint, score: s + bonus, run: run)) }
        }
        for p in Place.allCases where p != .browser {
            add("place-\(p.rawValue)", p == .picks ? "Designs (the design queue)" : p.title, p == .command ? "the Command center and its sky" : nil, "Place", p.symbol, extra: p == .picks ? "passes picks queue inbox design" : "", bonus: 10) { _ in
                station.place = p; b.bar = nil
            }
        }
        add("waiting", "Waiting on you", "the Parcel: everything that needs you", "Parcel", "hand.raised", Star.pink, extra: "needs todo asks", bonus: 10, run: open(station.docsPage("/docs/parcels/waiting-on-you")))
        add("docs", "viviv-docs", "every Parcel and doc", "Docs", "book", extra: "parcels", run: open(station.docsBase))
        for pg in home.data?.pages?.items ?? [] {
            add("ozo-\(pg.path)", pg.title, pg.line, "ozo page", "music.note", Star.violet, extra: pg.path + " " + pg.group, bonus: 5, run: open(station.ozoPage(pg.path)))
        }
        for s in home.data?.servers?.services ?? [] {
            let u = Station.isMac ? s.url : s.tailnet
            add("srv-\(s.id)", s.name, "\(s.up ? "up" : "down") · :\(s.port)\(u == nil ? " · on the Mac only" : "")", "Server", "server.rack", s.up ? Star.ecto : Star.pink, extra: "\(s.port) \(s.group ?? "")", run: open(u.flatMap(URL.init(string:))))
        }
        for p in b.pins { add("pin-\(p.id)", p.title, BarLogic.shortHost(p.url), "Pinned", "pin", Star.amber, extra: p.url.absoluteString, bonus: 8, run: open(p.url)) }
        var seenRecent = Set(b.pins.map(\.url))
        for r in b.recent.prefix(30) where seenRecent.insert(r.url).inserted {
            add("rec-\(r.id)", r.title, BarLogic.shortHost(r.url), "Recent", "clock", .secondary, extra: r.url.absoluteString, run: open(r.url))
        }
        var passSeen = Set<String>()
        for d in home.data?.designs?.items ?? [] where passSeen.insert(d.pass).inserted {
            add("pass-\(d.pass)", d.title, "waiting on a pick\(d.project.map { " · \($0)" } ?? "")", "Design pass", "checkmark.seal", Star.pink, extra: d.pass, bonus: 12) { _ in station.openPass(d.pass); b.bar = nil }
        }
        for p in home.passes where passSeen.insert(p.name).inserted {
            add("pass-\(p.name)", p.title, p.name, "Design pass", "checkmark.seal", Star.violet, extra: p.name) { _ in station.openPass(p.name); b.bar = nil }
        }
        for (i, h) in docs.enumerated() {
            let title = h.heading.map { "\(h.title): \($0)" } ?? h.title
            out.append(BarItem(id: "doc-\(h.path)", title: title, detail: h.place ?? h.group, kind: h.group == "Parcels" ? "Parcel" : "Doc", symbol: "doc.text", tint: Star.ecto, score: 30 - i, run: open(station.docsPage(h.path))))
        }
        // Commands that match plain words too ("reload", "copy link"), below the pages.
        if case .words(let w) = typed {
            for cmd in commands(station) {
                let s = BarLogic.score(w, title: cmd.title, extra: cmd.words)
                if s >= 60 { out.append(BarItem(id: "cmd-\(cmd.title)", title: cmd.title, detail: cmd.keys, kind: "Command", symbol: cmd.symbol, tint: Star.amber, score: s / 3) { _ in cmd.run() }) }
            }
        }
        out.sort { $0.score > $1.score }
        out = Array(out.prefix(14))
        // The web search: last when something here matched, first when nothing did.
        if case .words(let w) = typed {
            let search = BarItem(id: "search", title: "Search \(b.engine.title) for “\(w)”", detail: "sent only when you press Return", kind: "Web", symbol: "magnifyingglass", tint: .secondary, run: open(b.engine.url(w)))
            if out.isEmpty || out[0].score < 40 { out.insert(search, at: 0) } else { out.append(search) }
        }
        return out
    }

    /** Every command the bar knows (">"). Each also has a menu item or a button. */
    static func commands(_ station: Station) -> [BarCommand] {
        let b = station.browser
        let t = b.active.flatMap { $0.blank ? nil : $0 }
        var c: [BarCommand] = [
            BarCommand(title: "New tab", keys: "⌘T", symbol: "plus.square", words: "open blank") { b.bar = nil; b.newTab(nil); station.place = .browser },
            BarCommand(title: "Reopen closed tab", keys: "⇧⌘T", symbol: "arrow.uturn.backward", words: "undo restore") { b.bar = nil; b.reopenClosed(); station.place = .browser },
            BarCommand(title: "Search open tabs", keys: "⇧⌘A", symbol: "rectangle.stack", words: "find tab switch") { b.bar = .tabs },
            BarCommand(title: b.vertical ? "Tabs along the top" : "Tabs down the side", keys: "⇧⌘S", symbol: "sidebar.left", words: "sidebar vertical tabs strip") { b.bar = nil; b.vertical.toggle() },
            BarCommand(title: b.assistantOpen ? "Hide the assistant" : "Ask the assistant", keys: "⌘J", symbol: "sparkles", words: "assistant ask question ai") { b.bar = nil; b.assistantOpen.toggle(); station.place = .browser },
            BarCommand(title: "Open Designs (the design queue)", symbol: "checkmark.seal", words: "passes picks queue") { b.bar = nil; station.place = .picks },
            BarCommand(title: "Open Sites", symbol: "globe", words: "deploys live") { b.bar = nil; station.place = .sites },
            BarCommand(title: "Open Cloudflare", symbol: "cloud", words: "pages rollback domains dns analytics r2") { b.bar = nil; station.place = .cloudflare },
            BarCommand(title: "Open baton", symbol: "flag.2.crossed", words: "agents jobs queue issues handoffs waiting") { b.bar = nil; station.place = .baton },
            BarCommand(title: "Open Command", symbol: "command", words: "command center sky") { b.bar = nil; station.place = .command },
            BarCommand(title: "Open Promo", symbol: "megaphone", words: "promo kit") { b.bar = nil; station.place = .promo },
            BarCommand(title: "Open Streams", symbol: "dot.radiowaves.left.and.right", words: "stream") { b.bar = nil; station.place = .streams },
            BarCommand(title: "Open Agents", symbol: "person.3.sequence", words: "agents sessions usage mcp tools spend traceability") { b.bar = nil; station.place = .agents },
            BarCommand(title: "Open Waiting on you", symbol: "hand.raised", words: "needs you todo") { b.bar = nil; if let u = station.docsPage("/docs/parcels/waiting-on-you") { station.show(u, newTab: false) } },
        ]
        if let t {
            c += [
                BarCommand(title: "Reload", keys: "⌘R", symbol: "arrow.clockwise", words: "refresh") { b.bar = nil; t.web.reload() },
                BarCommand(title: "Close tab", keys: "⌘W", symbol: "xmark.square", words: "close") { b.bar = nil; b.close(t.id) },
                BarCommand(title: "Copy link", keys: "⇧⌘C", symbol: "link", words: "copy url address") { b.bar = nil; if let u = t.url { Clip.copy(u.absoluteString) } },
                BarCommand(title: "Copy clean link", symbol: "link.badge.plus", words: "copy without trackers utm") { b.bar = nil; if let u = t.url { Clip.copy(BarLogic.clean(u).absoluteString) } },
                BarCommand(title: t.reader ? "Leave reader" : "Reader mode", keys: "⌥⌘R", symbol: "doc.plaintext", words: "read article parcel") { b.bar = nil; b.toggleReader(t) },
                BarCommand(title: t.pinned ? "Unpin tab" : "Pin tab", symbol: t.pinned ? "pin.slash" : "pin", words: "keep") { b.bar = nil; b.togglePin(t) },
                BarCommand(title: b.isPinned(t.url) ? "Remove from Favorites" : "Add to Favorites", keys: "⌘D", symbol: "star", words: "bookmark pin favourite") { b.bar = nil; b.pinPage(t) },
            ]
            if let u = t.url, let tl = station.tailnetLink(u) {
                c += [
                    BarCommand(title: "Copy tailnet link", symbol: "iphone", words: "phone tailscale share") { b.bar = nil; Clip.copy(tl.absoluteString) },
                    BarCommand(title: "Open tailnet link", symbol: "iphone.and.arrow.forward", words: "phone tailscale") { b.bar = nil; b.newTab(tl) },
                ]
            }
        }
        for e in SearchEngine.allCases where e != b.engine {
            c.append(BarCommand(title: "Search with \(e.title)", symbol: "magnifyingglass", words: "search engine default") { b.engine = e; b.bar = nil })
        }
        #if os(iOS)
        c.append(BarCommand(title: "Scan a QR code", symbol: "qrcode.viewfinder", words: "camera tailnet connect qr") { b.bar = nil; b.scanning = true })
        #endif
        #if os(macOS)
        c += [
            BarCommand(title: "Start voice queue", symbol: "waveform.and.mic", words: "voice queue call claude ideas talk session") { b.bar = nil; Clip.note(VoiceQueue.start().message) },
            BarCommand(title: "Floating browser", keys: "⌥⌘B", symbol: "macwindow.on.rectangle", words: "float panel rail dock pip") { b.bar = nil; FloatBrowser.shared.toggle(activate: true) },
            BarCommand(title: "Move tab to floating browser", keys: "⇧⌥⌘B", symbol: "rectangle.portrait.and.arrow.right", words: "float panel rail dock pip") { b.bar = nil; if let t { FloatBrowser.shared.takeFromMain(t) } },
            BarCommand(title: "Open capture", symbol: "record.circle", words: "capture app screen") { b.bar = nil; if !Station.launchApp("io.viviv.capture") { Clip.note("capture isn't installed on this Mac") } },
            BarCommand(title: "Open dokod (the Live dock helper)", symbol: "dock.rectangle", words: "live dock ableton helper livedock") { b.bar = nil; if !Station.launchApp("io.viviv.livedock") { Clip.note("dokod isn't installed on this Mac") } },
            BarCommand(title: "Show Downloads folder", symbol: "arrow.down.circle", words: "downloads files") { b.bar = nil; NSWorkspace.shared.open(FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]) },
        ]
        #endif
        return c
    }
}

/** Copy to the clipboard, with a short note on screen that it happened. */
@MainActor
enum Clip {
    static func copy(_ s: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(s, forType: .string)
        #else
        UIPasteboard.general.string = s
        #endif
        note("Copied")
    }
    static func note(_ s: String) { Toast.shared.show(s) }
}

@MainActor
final class Toast: ObservableObject {
    static let shared = Toast()
    @Published var text: String?
    private var hide: Task<Void, Never>?
    func show(_ s: String) {
        text = s
        hide?.cancel()
        hide = Task { try? await Task.sleep(for: .seconds(2)); if !Task.isCancelled { text = nil } }
        #if os(macOS)
        NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: s, .priority: NSAccessibilityPriorityLevel.high.rawValue])
        #else
        UIAccessibility.post(notification: .announcement, argument: s)
        #endif
    }
}

/** The bar itself: the field and its results. Big on the new-tab page, a floating panel over a page (⌘L). */
struct BarView: View {
    @EnvironmentObject var station: Station
    @ObservedObject var browser: Browser
    var big = false
    var tabsOnly = false
    var initial = ""
    var onClose: (() -> Void)? = nil
    @StateObject private var model = BarModel()
    @ObservedObject private var home = HomeStore.shared
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: tabsOnly ? "rectangle.stack" : "sparkle.magnifyingglass").font(big ? .title2 : .title3).foregroundStyle(Star.ecto).accessibilityHidden(true)
                TextField(tabsOnly ? "Search open tabs" : "Search, type an address, a page, a Parcel, or > for commands", text: $model.text)
                    .textFieldStyle(.plain)
                    .font(big ? .title2 : .title3)
                    .focused($focused)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .keyboardType(.webSearch)
                    .submitLabel(.go)
                    #endif
                    .accessibilityLabel(tabsOnly ? "Search open tabs" : "Address and search bar")
                    .accessibilityHint("Type an address, a search, a page or Parcel name, or a greater-than sign for commands. Up and down arrows move through results.")
                    .onChange(of: model.text) { model.typed(station) }
                    .onSubmit { if !model.runSelected(newTab: false) { close() } else { done() } }
                    .onKeyPress(.downArrow) { model.move(1); return .handled }
                    .onKeyPress(.upArrow) { model.move(-1); return .handled }
                    .onKeyPress(.escape) { if model.text.isEmpty || onClose != nil { close() } else { model.text = "" }; return .handled }
                    .onKeyPress(keys: [.return]) { press in
                        guard press.modifiers.contains(.command) else { return .ignored }
                        if model.runSelected(newTab: true) { done() }
                        return .handled
                    }
                if !model.text.isEmpty {
                    StarIconButton(symbol: "xmark.circle.fill", label: "Clear the bar") { model.text = ""; focused = true }
                }
            }
            .padding(.horizontal, 16).frame(minHeight: big ? 60 : 50)

            if !model.items.isEmpty || model.docsState != nil {
                Divider().overlay(Star.line)
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 2) {
                            ForEach(Array(model.items.enumerated()), id: \.element.id) { i, item in
                                BarRow(item: item, on: i == model.selected) { model.selected = i; item.run(false); done() }
                                    .id(item.id)
                            }
                            if let s = model.docsState { StarMissing(text: s).padding(10) }
                        }.padding(6)
                    }
                    .frame(maxHeight: big ? 380 : 420)
                    .onChange(of: model.selected) { if model.items.indices.contains(model.selected) { proxy.scrollTo(model.items[model.selected].id) } }
                }
                Text(Station.isMac ? "↑ ↓ move · Return opens · ⌘Return opens in a new tab · Esc closes" : "Tap a result, or Go for the first one")
                    .font(.caption).foregroundStyle(.secondary).padding(.horizontal, 16).padding(.bottom, 8)
                    .accessibilityHidden(true)
            }
        }
        .background(RoundedRectangle(cornerRadius: 18).fill(Star.ground.opacity(0.82)))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(focused ? Star.ecto.opacity(0.55) : Star.line, lineWidth: focused ? 1.5 : 1))
        .onAppear {
            model.tabsOnly = tabsOnly
            model.text = initial
            model.update(station)
            DispatchQueue.main.async { focused = true }
            Task { await home.refreshPasses(station) }
        }
        .onChange(of: browser.bar) { if browser.bar != nil && !big { focused = true } }
        .onChange(of: browser.focusBar) { if big { focused = true } }
        .onChange(of: home.passes.count) { model.update(station) }
    }
    private func done() { model.text = ""; focused = false; onClose?() }
    private func close() { model.text = ""; onClose?() }
}

struct BarRow: View {
    let item: BarItem
    let on: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: item.symbol).foregroundStyle(item.tint).frame(width: 22).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(item.title).lineLimit(1)
                    if let d = item.detail { Text(d).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer(minLength: 8)
                Text(item.kind).font(.caption).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 10).frame(minHeight: 44)
            .background(RoundedRectangle(cornerRadius: 10).fill(on ? Star.ecto.opacity(0.14) : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(item.title), \(item.kind)\(item.detail.map { ", \($0)" } ?? "")")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
