// The browser's chrome: tabs along the top or down the side (remembered), a calm toolbar whose address opens the bar,
// the floating bar (⌘L, ⇧⌘A for tabs), link previews on hover, the downloads shelf and the assistant panel (⌘J).
import SwiftUI
import WebKit

struct BrowserView: View {
    @EnvironmentObject var station: Station
    var body: some View { BrowserBody(browser: station.browser) }
}

struct BrowserBody: View {
    @EnvironmentObject var station: Station
    @ObservedObject var browser: Browser
    @ObservedObject private var toast = Toast.shared
    @Environment(\.horizontalSizeClass) private var size
    private var compact: Bool { size == .compact }

    var body: some View {
        HStack(spacing: 0) {
            if browser.vertical && !compact {
                TabSidebar(browser: browser).frame(width: 236).glassPanel(0)
            }
            VStack(spacing: 0) {
                if !browser.vertical || compact { TabStrip(browser: browser) }
                if let t = browser.active { TabContent(tab: t, browser: browser).id(t.id) } else { NewTabPage(browser: browser) }
                DownloadShelfView()
            }
            if browser.assistantOpen && !compact {
                AssistantPanel { browser.assistantOpen = false }.frame(width: 340).glassPanel(0)
            }
        }
        .overlay {
            if let scope = browser.bar {
                ZStack(alignment: .top) {
                    Color.black.opacity(0.45).ignoresSafeArea().onTapGesture { browser.bar = nil }
                        .accessibilityLabel("Close the bar").accessibilityAddTraits(.isButton)
                    BarView(browser: browser, tabsOnly: scope == .tabs, initial: { if case .all(let s) = scope { return s }; return "" }(), onClose: { browser.bar = nil })
                        .frame(maxWidth: 700).padding(.horizontal, 16).padding(.top, compact ? 12 : 64)
                        .shadow(color: .black.opacity(0.5), radius: 30, y: 10)
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let s = toast.text {
                Text(s).font(.callout.weight(.medium)).padding(.horizontal, 14).padding(.vertical, 8)
                    .background(Capsule().fill(Star.ground.opacity(0.9))).overlay(Capsule().stroke(Star.ecto.opacity(0.5)))
                    .padding(.bottom, 24).allowsHitTesting(false)
            }
        }
        #if os(iOS)
        .sheet(isPresented: Binding(get: { browser.assistantOpen && compact }, set: { browser.assistantOpen = $0 })) {
            AssistantPanel { browser.assistantOpen = false }.presentationDetents([.medium, .large]).preferredColorScheme(.dark)
        }
        .background { KeyShortcuts(browser: browser) }
        .sheet(isPresented: $browser.scanning) { ScannerSheet() }
        #endif
    }
}

/** A tab's page, or the new-tab page while it has none. */
struct TabContent: View {
    @ObservedObject var tab: BrowserTab
    @ObservedObject var browser: Browser
    var body: some View {
        if tab.blank {
            NewTabPage(browser: browser)
        } else {
            VStack(spacing: 0) {
                AddressBar(tab: tab, browser: browser).padding(.vertical, 4).glassPanel(0)
                WebView(web: tab.web)
                    .overlay(alignment: .bottomLeading) {
                        if let h = tab.hover {
                            VStack(alignment: .leading, spacing: 1) {
                                if !h.text.isEmpty { Text(h.text).font(.caption.weight(.medium)).lineLimit(1) }
                                Text(BarLogic.shortHost(h.url) + h.url.path).font(.caption2.monospaced()).foregroundStyle(.secondary).lineLimit(1)
                            }
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(RoundedRectangle(cornerRadius: 8).fill(Star.ground.opacity(0.92)))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Star.line))
                            .frame(maxWidth: 460, alignment: .leading)
                            .padding(8).allowsHitTesting(false)
                            .accessibilityHidden(true)
                        }
                    }
            }
        }
    }
}

/** A small glyph for a tab, by where it points (docs, designs, ozo, a server, the web). */
func tabSymbol(_ u: URL?) -> String {
    guard let u else { return "sparkle.magnifyingglass" }
    switch u.port {
    case 1112, 1113: return "book"
    case 4377: return "checkmark.seal"
    case 5847, 47137, 47138: return "music.note"
    default: return u.host == "127.0.0.1" || u.host == "localhost" || u.host?.hasSuffix(".ts.net") == true ? "server.rack" : "globe"
    }
}

// MARK: tabs along the top

struct TabStrip: View {
    @EnvironmentObject var station: Station
    @ObservedObject var browser: Browser
    @State private var pinSheet = false
    @State private var lookSheet = false
    @Environment(\.horizontalSizeClass) private var size
    var body: some View {
        HStack(spacing: 4) {
            if size != .compact {
                StarIconButton(symbol: "sidebar.left", label: "Show tabs down the side", help: "Tabs down the side (⇧⌘S)") { browser.vertical = true }
            }
            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(browser.tabs) { t in
                            TabChip(tab: t, browser: browser, on: t.id == browser.active?.id).id(t.id)
                        }
                    }.padding(.horizontal, 6)
                }
                .onChange(of: browser.current) { if let c = browser.current { proxy.scrollTo(c) } }
            }
            StarIconButton(symbol: "rectangle.stack", label: "Search open tabs", help: "Search open tabs (⇧⌘A)") { browser.bar = .tabs }
            #if os(iOS)
            StarIconButton(symbol: "sparkles", label: "Assistant", on: browser.assistantOpen) { browser.assistantOpen.toggle() }
            Menu {
                Button { browser.scanning = true } label: { Label("Scan a QR code", systemImage: "qrcode.viewfinder") }
                Button { lookSheet = true } label: { Label("Look", systemImage: "paintpalette") }
                Button { pinSheet = true } label: { Label("Site PIN on this device", systemImage: "key") }
            } label: { Image(systemName: "ellipsis.circle").frame(width: 44, height: 44) }
                .accessibilityLabel("More")
                .sheet(isPresented: $lookSheet) { LookPanel() }
                .sheet(isPresented: $pinSheet) { PinSheet() }
            #endif
            StarIconButton(symbol: "plus", label: "New tab", help: "New tab (⌘T)") { browser.newTab(nil); browser.focusBar += 1 }
        }
        .padding(.vertical, 4).padding(.horizontal, 4)
        .glassPanel(0)
    }
}

struct TabChip: View {
    @EnvironmentObject var station: Station
    @ObservedObject var tab: BrowserTab
    @ObservedObject var browser: Browser
    let on: Bool
    var body: some View {
        HStack(spacing: 2) {
            Button { browser.current = tab.id } label: {
                HStack(spacing: 6) {
                    Image(systemName: tab.pinned ? "pin.fill" : tabSymbol(tab.url)).font(.caption).foregroundStyle(tab.pinned ? Star.amber : Star.ecto.opacity(0.8))
                    if !tab.pinned { Text(tab.title).lineLimit(1).frame(maxWidth: 170, alignment: .leading) }
                    if tab.loading { ProgressView().controlSize(.mini).accessibilityHidden(true) }
                }
                .padding(.leading, 10).padding(.trailing, tab.pinned ? 10 : 2)
                .frame(minHeight: Star.target)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(tab.pinned ? "Pinned tab" : "Tab"): \(tab.title)")
            .accessibilityAddTraits(on ? .isSelected : [])
            .help(tab.url?.absoluteString ?? tab.title)
            if !tab.pinned {
                Button { browser.close(tab.id) } label: { Image(systemName: "xmark").font(.caption2).frame(width: Star.target, height: Star.target).contentShape(Rectangle()) }
                    .buttonStyle(.plain).accessibilityLabel("Close \(tab.title)").opacity(on ? 1 : 0.55)
            }
        }
        .background(RoundedRectangle(cornerRadius: 9).fill(on ? Star.fillOn : Star.fill))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(on ? Star.ecto.opacity(0.6) : Star.line))
        .contextMenu { TabMenu(tab: tab, browser: browser) }
    }
}

struct TabMenu: View {
    @EnvironmentObject var station: Station
    @ObservedObject var tab: BrowserTab
    @ObservedObject var browser: Browser
    var body: some View {
        Button(tab.pinned ? "Unpin tab" : "Pin tab") { browser.togglePin(tab) }
        if let u = tab.url {
            Button("Copy link") { Clip.copy(u.absoluteString) }
            Button("Copy clean link") { Clip.copy(BarLogic.clean(u).absoluteString) }
            if let tl = station.tailnetLink(u), tl != u { Button("Copy tailnet link") { Clip.copy(tl.absoluteString) } }
            Button(browser.isPinned(u) ? "Remove from pinned pages" : "Add to pinned pages") { browser.pinPage(tab) }
            #if os(macOS)
            Divider()
            Button("Move to floating browser") { FloatBrowser.shared.takeFromMain(tab) }
            Button("Open in its own window") { FloatBrowser.shared.expandToWindow(tab) }
            #endif
        }
        Divider()
        Button("Close tab") { browser.close(tab.id) }
    }
}

// MARK: tabs down the side

struct TabSidebar: View {
    @EnvironmentObject var station: Station
    @ObservedObject var browser: Browser
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { browser.newTab(nil); browser.focusBar += 1 } label: {
                HStack { Image(systemName: "plus"); Text("New tab"); Spacer(); StarKey(keys: "⌘T").font(.caption) }
                    .padding(.horizontal, 10).frame(minHeight: 40)
                    .background(RoundedRectangle(cornerRadius: 10).fill(Star.ecto.opacity(0.10)))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Star.ecto.opacity(0.35)))
                    .contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("New tab")
            Button { browser.bar = .tabs } label: {
                HStack { Image(systemName: "magnifyingglass"); Text("Find a tab").foregroundStyle(.secondary); Spacer(); StarKey(keys: "⇧⌘A").font(.caption) }
                    .padding(.horizontal, 10).frame(minHeight: Star.target).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("Find a tab")

            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    let pinned = browser.tabs.filter(\.pinned)
                    if !pinned.isEmpty {
                        Text("Pinned").font(.caption.weight(.semibold)).foregroundStyle(.secondary).padding(.horizontal, 8).padding(.top, 6)
                        ForEach(pinned) { t in SideTab(tab: t, browser: browser, on: t.id == browser.active?.id) }
                        Divider().overlay(Star.line).padding(.vertical, 4)
                    }
                    ForEach(browser.tabs.filter { !$0.pinned }) { t in SideTab(tab: t, browser: browser, on: t.id == browser.active?.id) }
                    if browser.canReopen {
                        Button { browser.reopenClosed() } label: {
                            Label("Reopen closed tab", systemImage: "arrow.uturn.backward").font(.caption).foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading).padding(.horizontal, 8).contentShape(Rectangle())
                        }.buttonStyle(.plain).help("⇧⌘T")
                    }
                }
            }
            Spacer(minLength: 0)
            HStack(spacing: 2) {
                StarIconButton(symbol: "rectangle.topthird.inset.filled", label: "Show tabs along the top", help: "Tabs along the top (⇧⌘S)") { browser.vertical = false }
                Menu {
                    ForEach(station.links) { l in if let u = station.address(l) { Button { station.show(u, newTab: true) } label: { Text(verbatim: "\(l.name)  :\(l.port)") } } }
                    if station.links.isEmpty { Text("No servers found yet") }
                } label: { Image(systemName: "square.grid.2x2").frame(width: Star.target, height: Star.target) }
                    .menuStyle(.borderlessButton).fixedSize().accessibilityLabel("Quick links to every local server")
                Spacer()
                StarIconButton(symbol: "sparkles", label: browser.assistantOpen ? "Hide the assistant" : "Ask the assistant", help: "Assistant (⌘J)", on: browser.assistantOpen) { browser.assistantOpen.toggle() }
            }
        }
        .padding(10)
    }
}

struct SideTab: View {
    @ObservedObject var tab: BrowserTab
    @ObservedObject var browser: Browser
    let on: Bool
    @State private var hovering = false
    var body: some View {
        HStack(spacing: 4) {
            Button { browser.current = tab.id } label: {
                HStack(spacing: 8) {
                    Image(systemName: tab.pinned ? "pin.fill" : tabSymbol(tab.url)).font(.caption).foregroundStyle(tab.pinned ? Star.amber : Star.ecto.opacity(0.8)).frame(width: 16)
                    Text(tab.title).lineLimit(1)
                    Spacer(minLength: 0)
                    if tab.loading { ProgressView().controlSize(.mini).accessibilityHidden(true) }
                }
                .padding(.leading, 8).frame(minHeight: 34).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(tab.pinned ? "Pinned tab" : "Tab"): \(tab.title)")
            .accessibilityAddTraits(on ? .isSelected : [])
            .help(tab.url?.absoluteString ?? tab.title)
            if hovering || on {
                Button { browser.close(tab.id) } label: { Image(systemName: "xmark").font(.caption2).frame(width: Star.target, height: Star.target).contentShape(Rectangle()) }
                    .buttonStyle(.plain).accessibilityLabel("Close \(tab.title)")
            }
        }
        .background(RoundedRectangle(cornerRadius: 8).fill(on ? Star.fillOn : hovering ? Star.fill : .clear))
        .overlay(alignment: .leading) { if on { Capsule().fill(Star.ecto).frame(width: 3, height: 18).offset(x: -6) } }
        .onHover { hovering = $0 }
        .contextMenu { TabMenu(tab: tab, browser: browser) }
    }
}

// MARK: the toolbar

struct AddressBar: View {
    @EnvironmentObject var station: Station
    @ObservedObject var tab: BrowserTab
    @ObservedObject var browser: Browser
    @Environment(\.horizontalSizeClass) private var size
    var body: some View {
        HStack(spacing: 2) {
            StarIconButton(symbol: "chevron.backward", label: "Back", help: "Back (⌘[)") { tab.web.goBack() }.disabled(!tab.canBack)
            if size != .compact { StarIconButton(symbol: "chevron.forward", label: "Forward", help: "Forward (⌘])") { tab.web.goForward() }.disabled(!tab.canForward) }
            StarIconButton(symbol: tab.loading ? "xmark" : "arrow.clockwise", label: tab.loading ? "Stop" : "Reload", help: tab.loading ? "Stop" : "Reload (⌘R)") {
                if tab.loading { tab.web.stopLoading() } else { tab.web.reload() }
            }
            Button { browser.bar = .all(tab.url?.absoluteString ?? "") } label: {
                HStack(spacing: 6) {
                    Image(systemName: tab.url?.scheme == "https" ? "lock.fill" : tabSymbol(tab.url)).font(.caption).foregroundStyle(.secondary)
                    Text(tab.url.map { BarLogic.shortHost($0) } ?? "").foregroundStyle(.primary)
                    Text(tab.url.map { $0.path == "/" ? "" : $0.path } ?? "").foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 0)
                    if size != .compact { StarKey(keys: "⌘L").font(.caption2).opacity(0.7) }
                }
                .padding(.horizontal, 12).frame(minHeight: Star.target)
                .background(RoundedRectangle(cornerRadius: 10).fill(Star.fill))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Star.line))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Address: \(tab.url?.absoluteString ?? "none"). Opens the bar")
            .help("Type an address, a search, a page or > for commands (⌘L)")
            StarIconButton(symbol: "doc.plaintext", label: tab.reader ? "Leave reader" : "Reader mode", help: "Reader (⌥⌘R)", on: tab.reader) { browser.toggleReader(tab) }
            StarIconButton(symbol: browser.isPinned(tab.url) ? "star.fill" : "star", label: browser.isPinned(tab.url) ? "Remove from pinned pages" : "Add to pinned pages", help: "Pinned pages (⌘D)", on: browser.isPinned(tab.url)) { browser.pinPage(tab) }
            Menu {
                if let u = tab.url {
                    Button { Clip.copy(u.absoluteString) } label: { Label("Copy link", systemImage: "link") }
                    Button { Clip.copy(BarLogic.clean(u).absoluteString) } label: { Label("Copy clean link (no trackers)", systemImage: "link.badge.plus") }
                    if let tl = station.tailnetLink(u), tl != u {
                        Button { Clip.copy(tl.absoluteString) } label: { Label("Copy tailnet link (for the phone)", systemImage: "iphone") }
                        Button { browser.newTab(tl) } label: { Label("Open tailnet link", systemImage: "iphone.and.arrow.forward") }
                    }
                    ShareLink(item: u) { Label("Share…", systemImage: "square.and.arrow.up") }
                }
            } label: { Image(systemName: "link").frame(width: Star.target, height: Star.target) }
                .menuStyle(.borderlessButton).fixedSize().accessibilityLabel("Copy or share the link")
            #if os(macOS)
            if !browser.vertical {
                StarIconButton(symbol: "sparkles", label: browser.assistantOpen ? "Hide the assistant" : "Ask the assistant", help: "Assistant (⌘J)", on: browser.assistantOpen) { browser.assistantOpen.toggle() }
            }
            #endif
        }
        .padding(.horizontal, 6)
    }
}

// MARK: downloads

struct DownloadShelfView: View {
    @ObservedObject var shelf = DownloadShelf.shared
    var body: some View {
        if !shelf.items.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: "arrow.down.circle").foregroundStyle(Star.ecto).accessibilityHidden(true)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(shelf.items) { d in DownloadChip(item: d) }
                    }
                }
                Button("Clear") { shelf.clear() }.buttonStyle(.plain).foregroundStyle(.secondary).frame(minHeight: Star.target)
                    .accessibilityLabel("Clear finished downloads")
            }
            .padding(.horizontal, 10).padding(.vertical, 4)
            .glassPanel(0)
            .accessibilityElement(children: .contain).accessibilityLabel("Downloads")
        }
    }
}

struct DownloadChip: View {
    let item: DownloadItem
    var body: some View {
        HStack(spacing: 6) {
            if !item.done && !item.failed { ProgressView().controlSize(.mini).accessibilityLabel("Downloading") }
            Text(item.file.lastPathComponent).lineLimit(1).frame(maxWidth: 200, alignment: .leading)
            if item.failed { Text("failed").font(.caption).foregroundStyle(Star.pink) }
            if item.done {
                #if os(macOS)
                Button("Open") { NSWorkspace.shared.open(item.file) }.buttonStyle(.plain).foregroundStyle(Star.ecto).accessibilityLabel("Open \(item.file.lastPathComponent)")
                Button("Show") { NSWorkspace.shared.activateFileViewerSelecting([item.file]) }.buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Show \(item.file.lastPathComponent) in Finder")
                #else
                ShareLink(item: item.file) { Text("Open") }.accessibilityLabel("Open or share \(item.file.lastPathComponent)")
                #endif
            }
            Button { DownloadShelf.shared.dismiss(item) } label: { Image(systemName: "xmark").font(.caption2).frame(width: Star.target, height: Star.target).contentShape(Rectangle()) }
                .buttonStyle(.plain).accessibilityLabel("Dismiss \(item.file.lastPathComponent)")
        }
        .padding(.horizontal, 10)
        .frame(minHeight: Star.target)
        .background(Capsule().fill(Star.fill)).overlay(Capsule().stroke(Star.line))
    }
}

#if os(iOS)
/** iPad with a keyboard: the same shortcuts as the Mac's menus. */
struct KeyShortcuts: View {
    @EnvironmentObject var station: Station
    @ObservedObject var browser: Browser
    var body: some View {
        Group {
            Button("New tab") { browser.newTab(nil); browser.focusBar += 1 }.keyboardShortcut("t")
            Button("Bar") { browser.openBar() }.keyboardShortcut("l")
            Button("Reopen closed tab") { browser.reopenClosed() }.keyboardShortcut("t", modifiers: [.command, .shift])
            Button("Search tabs") { browser.bar = .tabs }.keyboardShortcut("a", modifiers: [.command, .shift])
            Button("Assistant") { browser.assistantOpen.toggle() }.keyboardShortcut("j")
            Button("Close tab") { browser.closeActive() }.keyboardShortcut("w")
            Button("Reload") { browser.active?.web.reload() }.keyboardShortcut("r")
            ForEach(1..<10) { n in Button("Tab \(n)") { browser.select(number: n) }.keyboardShortcut(KeyEquivalent(Character("\(n)"))) }
        }
        .opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
    }
}
#endif
