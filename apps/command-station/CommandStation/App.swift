// starfield (made by viviv; ozo calls the same page its Command center): the Command center (ozo's command.html) in its own app on the Mac, iPhone and iPad, with a
// built-in browser so links never bounce to another browser. A thin shell: everything it shows is the web module.
import SwiftUI
#if os(macOS)
import ServiceManagement
import WebKit

/** ⌘R / ⇧⌘R: reload every web view showing in the front window (the Command center, picks, a browser tab). */
enum Reload {
    @MainActor static func visible(fromOrigin: Bool) {
        guard let root = (NSApp.keyWindow ?? NSApp.mainWindow)?.contentView else { return }
        var found: [WKWebView] = []
        func walk(_ v: NSView) {
            if let w = v as? WKWebView, !w.isHiddenOrHasHiddenAncestor, w.window != nil, !w.visibleRect.isEmpty { found.append(w); return }
            v.subviews.forEach(walk)
        }
        walk(root)
        for w in found { if fromOrigin { w.reloadFromOrigin() } else { w.reload() } }
    }
}
#endif

@main
struct CommandStationApp: App {
    @StateObject private var station = Station()
    #if os(macOS)
    @StateObject private var server = ServerKeeper()
    /** The floating browser (FloatBrowser.swift): watched here so ⌘T, ⌘W and ⌘L go to it while it is in front. */
    @StateObject private var float = FloatBrowser.shared
    #endif

    var body: some Scene {
        #if os(macOS)
        Window("starfield", id: "main") {
            RootView()
                .environmentObject(station)
                .environmentObject(server)
                .frame(minWidth: 760, minHeight: 520)
                .task { await server.ensure(); await station.refresh() }
                .onOpenURL { station.handle($0) } // starfield://open?page=sites | ?pass=<id> (the starfield MCP server)
        }
        .handlesExternalEvents(matching: ["starfield"])
        .defaultSize(width: 1280, height: 860)
        .windowToolbarStyle(.unified(showsTitle: false))
        .commands {
            CommandGroup(after: .newItem) {
                let b = station.browser
                // While the floating browser is in front, the tab commands are its own.
                Button("New Tab") { if float.isKey { float.newTab(nil); float.focusAddress += 1 } else { station.place = .browser; b.bar = nil; b.newTab(nil); b.focusBar += 1 } }.keyboardShortcut("t")
                Button("Open Location…") { if float.isKey { float.focusAddress += 1 } else { station.place = .browser; b.openBar() } }.keyboardShortcut("l")
                // ⌘W: in the browser it closes the tab (as Safari does); anywhere else the system's Close closes the window.
                if station.place == .browser || float.isKey { Button("Close Tab") { if float.isKey { float.closeActive() } else { b.closeActive() } }.keyboardShortcut("w") }
                Button("Reopen Closed Tab") { station.place = .browser; b.reopenClosed() }.keyboardShortcut("t", modifiers: [.command, .shift])
                Divider()
                Button("Search Open Tabs…") { station.place = .browser; b.bar = .tabs }.keyboardShortcut("a", modifiers: [.command, .shift])
                Divider()
                Button(float.shown ? "Hide Floating Browser" : "Show Floating Browser") { float.toggle(activate: true) }.keyboardShortcut("b", modifiers: [.command, .option])
                Button("Move Tab to Floating Browser") { if let t = b.active, !t.blank { float.takeFromMain(t) } }.keyboardShortcut("b", modifiers: [.command, .option, .shift])
                    .disabled(station.place != .browser || b.active?.blank != false)
                Button(float.onTop ? "Floating Browser: Stop Floating Above Other Apps" : "Floating Browser: Float Above Other Apps") { float.onTop.toggle() }
                Button(float.railExpanded ? "Floating Browser: Collapse Rail to Icons" : "Floating Browser: Expand Rail") { float.railExpanded.toggle() }
                Button("Assistant") { station.place = .browser; b.assistantOpen.toggle() }.keyboardShortcut("j")
                Button(b.vertical ? "Tabs Along the Top" : "Tabs Down the Side") { b.vertical.toggle() }.keyboardShortcut("s", modifiers: [.command, .shift])
                Divider()
                Button("Add Page to Favorites") { if let t = b.active, !t.blank { b.pinPage(t) } }.keyboardShortcut("d")
                Button("Copy Link") { if let u = b.active?.url { Clip.copy(u.absoluteString) } }.keyboardShortcut("c", modifiers: [.command, .shift])
                Button("Reader") { if let t = b.active, !t.blank { b.toggleReader(t) } }.keyboardShortcut("r", modifiers: [.command, .option])
                Divider()
                Button("Next Tab") { b.move(by: 1) }.keyboardShortcut("]", modifiers: [.command, .shift])
                Button("Previous Tab") { b.move(by: -1) }.keyboardShortcut("[", modifiers: [.command, .shift])
                ForEach(1..<10) { n in
                    Button(n == 9 ? "Last Tab" : "Tab \(n)") { station.place = .browser; b.select(number: n) }.keyboardShortcut(KeyEquivalent(Character(String(n))))
                }
            }
            CommandGroup(before: .toolbar) {
                // The browser's tab strip is starfield's only sidebar: the standard ⌃⌘S shows or hides it.
                Button(station.place == .browser && station.browser.vertical ? "Hide Sidebar" : "Show Sidebar") { if station.place == .browser { station.browser.vertical.toggle() } else { station.place = .browser; station.browser.vertical = true } }
                    .keyboardShortcut("s", modifiers: [.command, .control])
                Divider()
                Button("Back") { if float.isKey { float.active?.web.goBack() } else { Escape.back(station) } }.keyboardShortcut("[")
                Button("Forward") { if float.isKey { float.active?.web.goForward() } else { station.browser.active?.web.goForward() } }.keyboardShortcut("]")
                Button("Reload Page") { Reload.visible(fromOrigin: false) }.keyboardShortcut("r")
                Button("Reload Page Ignoring Cache") { Reload.visible(fromOrigin: true) }.keyboardShortcut("r", modifiers: [.command, .shift])
                Divider()
            }
        }
        MenuBarExtra {
            MenuBarMenu().environmentObject(station).environmentObject(server)
        } label: {
            Image("MenuBarMark").accessibilityLabel("starfield")
        }
        Settings {
            SettingsView().environmentObject(server).frame(width: 520).padding(24).preferredColorScheme(.dark)
        }
        #else
        WindowGroup {
            RootView().environmentObject(station)
                .onAppear { _ = DailyNudge.shared } // its delegate must be in place before a nudge is tapped
                .onOpenURL { station.handle($0) }
        }
        #endif
    }
}

#if os(macOS)
/** Starts ozo's dev server (API on 47137, the Command center page on 5847) when neither answers. It never stops it. */
@MainActor
final class ServerKeeper: ObservableObject {
    @AppStorage("ozoFolder") var folder: String = NSHomeDirectory() + "/singularity/viviv/open-source/ozo"
    @AppStorage("startServer") var autoStart: Bool = true
    @Published var state = "Checking…"
    @Published var loginItem = SMAppService.mainApp.status == .enabled

    static func answers(_ port: Int, _ path: String) async -> Bool {
        guard let u = URL(string: "http://127.0.0.1:\(port)\(path)") else { return false }
        var r = URLRequest(url: u, timeoutInterval: 2.5); r.cachePolicy = .reloadIgnoringLocalCacheData
        return ((try? await URLSession.shared.data(for: r))?.1 as? HTTPURLResponse).map { $0.statusCode < 500 } ?? false
    }
    func ensure() async {
        let api = await Self.answers(Station.apiPort, "/api/health"), ui = await Self.answers(Station.uiPort, "/command.html")
        if api && ui { state = "Running"; return }
        guard autoStart else { state = "Not running. Start it: devhot up (or cd ozo && bun run dev)"; return }
        start()
        for _ in 0..<40 { try? await Task.sleep(for: .seconds(1.5)); if await Self.answers(Station.uiPort, "/command.html") { state = "Running (started by the app)"; return } }
        state = "Started, not answering yet. Log: ~/Library/Logs/viviv-command-station/dev.log"
    }
    /** Through a login shell so devhot and bun are on the PATH; output to a log file. When devhot has ozo's dev server
     *  registered (ozo-dev), `devhot up` starts its watcher, so there is still only one running copy and it is the
     *  supervised one; otherwise `bun run dev` in the ozo folder. */
    func start() {
        let logs = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/viviv-command-station")
        try? FileManager.default.createDirectory(at: logs, withIntermediateDirectories: true)
        let log = logs.appendingPathComponent("dev.log")
        FileManager.default.createFile(atPath: log.path, contents: nil)
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-lc", "if command -v devhot >/dev/null && devhot ls | grep -q '^ozo-dev '; then exec devhot up; fi; cd \(Self.quote(folder)) && exec bun run dev"]
        if let h = try? FileHandle(forWritingTo: log) { p.standardOutput = h; p.standardError = h }
        do { try p.run(); state = "Starting ozo's dev server…" } catch { state = "Could not start: \(error.localizedDescription)" }
    }
    static func quote(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }
    func setLoginItem(_ on: Bool) {
        do { if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } } catch { state = "Login item: \(error.localizedDescription)" }
        loginItem = SMAppService.mainApp.status == .enabled
    }
}

struct MenuBarMenu: View {
    @EnvironmentObject var station: Station
    @EnvironmentObject var server: ServerKeeper
    @Environment(\.openWindow) private var openWindow
    var body: some View {
        Button("Open starfield") { openWindow(id: "main"); NSApp.activate() }
        Button("Floating Browser") { FloatBrowser.shared.toggle(activate: true) }
        Divider()
        ForEach(Place.allCases.filter { $0 != .browser }) { p in
            Button(p.title) { station.place = p; openWindow(id: "main"); NSApp.activate() }
        }
        Menu("Quick Links") {
            ForEach(station.links) { l in if let u = station.address(l) { Button { station.open(u); openWindow(id: "main"); NSApp.activate() } label: { Text(verbatim: "\(l.name)  :\(l.port)") } } }
        }
        Divider()
        Text("Server: \(server.state)")
        Button("Start Server") { server.start() }
        SettingsLink { Text("Settings…") }
        Divider()
        Button("Quit") { NSApp.terminate(nil) }.keyboardShortcut("q")
    }
}

struct SettingsView: View {
    @EnvironmentObject var server: ServerKeeper
    var body: some View {
        Form {
            Toggle("Open at login", isOn: Binding(get: { server.loginItem }, set: { server.setLoginItem($0) }))
                .help("Off unless you turn it on.")
            Toggle("Start ozo's dev server when it isn't running", isOn: $server.autoStart)
            TextField("ozo folder (ozo)", text: $server.folder).font(.body.monospaced())
            Text("Server: \(server.state)").foregroundStyle(.secondary)
            Text(SitePin.saved ? "Site PIN: found in the Keychain (filled for the gated sites after your passkey or code; never shown)." : "Site PIN: not in the Keychain yet. Make one on the Command center's Site PIN card.").font(.footnote).foregroundStyle(.secondary)
            Text("The app talks only to 127.0.0.1 (ports \(Station.uiPort) and \(Station.apiPort)). It stores no keys.").font(.footnote).foregroundStyle(.secondary)
        }
    }
}
#endif
