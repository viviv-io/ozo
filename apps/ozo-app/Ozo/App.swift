#if os(macOS)
// ozo as a Mac app: every page in a real window with its own title, instead of browser tabs.
// A thin shell: everything it shows is ozo's web app (the dev server in Debug, the offline build in Release).
// Native: windows for window.open, menus and keys, Web MIDI over CoreMIDI, the Push 2 display over USB, audio that
// keeps playing in the background. It never takes focus on its own.
import AppKit
import WebKit

@main
enum Main {
    static func main() {
        let app = NSApplication.shared
        let d = AppDelegate()
        AppDelegate.shared = d
        app.delegate = d
        app.setActivationPolicy(.regular)
        app.appearance = NSAppearance(named: .darkAqua)
        app.run()
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    static var shared: AppDelegate!
    private var windows: [PageWindow] = []
    private var activity: NSObjectProtocol?

    func applicationDidFinishLaunching(_ n: Notification) {
        NSWindow.allowsAutomaticWindowTabbing = false
        // Audio and clocks keep going behind other apps: no App Nap for ozo.
        activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason: "ozo plays and records audio")
        NSApp.mainMenu = Menus.build()
        if Origin.isDev { DevServer.ensure() }
        #if OZO_ISLAND
        IslandIcon.apply() // the Dock icon picked on the island's home page
        #endif
        #if DEBUG
        DebugProbe.install()
        #endif
        newWindow(url: startURL)
    }

    /// Where the first window opens: the page you were on last, if it is still on the same server.
    private var startURL: URL {
        if let s = UserDefaults.standard.string(forKey: "lastURL"), let u = URL(string: s), Origin.isOwn(u), u.port == Origin.base.port { return u }
        return Origin.base
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { newWindow(url: startURL) }
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: windows

    func adopt(_ w: PageWindow) { windows.append(w) }
    func drop(_ w: PageWindow) { windows.removeAll { $0 === w } }
    @discardableResult func newWindow(url: URL) -> PageWindow {
        let w = PageWindow(url: url)
        adopt(w)
        w.show()
        return w
    }
    private var front: PageWindow? {
        let key = NSApp.keyWindow ?? NSApp.mainWindow
        return windows.first { $0.window === key } ?? windows.last { $0.window?.isVisible == true }
    }

    // MARK: menu actions

    @objc func newMainWindow(_ s: Any?) { newWindow(url: Origin.base) }
    @objc func newWindowHere(_ s: Any?) { newWindow(url: front?.web.url.flatMap { Origin.isOwn($0) ? $0 : nil } ?? Origin.base) }
    @objc func reloadPage(_ s: Any?) { front?.reload(ignoringCache: false) }
    @objc func reloadIgnoringCache(_ s: Any?) { front?.reload(ignoringCache: true) }
    @objc func goHome(_ s: Any?) { front?.go(hash: "/") }
    @objc func goRoute(_ s: NSMenuItem) { if let p = s.representedObject as? String { front?.go(hash: p) } }
    @objc func goBack(_ s: Any?) { front?.web.goBack() }
    @objc func goForward(_ s: Any?) { front?.web.goForward() }
    @objc func zoomIn(_ s: Any?) { if let w = front?.web { w.pageZoom = min(3, w.pageZoom + 0.1) } }
    @objc func zoomOut(_ s: Any?) { if let w = front?.web { w.pageZoom = max(0.5, w.pageZoom - 0.1) } }
    @objc func zoomReset(_ s: Any?) { front?.web.pageZoom = 1 }
    @objc func openInBrowser(_ s: Any?) { if let u = front?.web.url { NSWorkspace.shared.open(u) } }
    @objc func copyLink(_ s: Any?) {
        guard let u = front?.web.url else { return }
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(u.absoluteString, forType: .string)
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(goBack(_:)): return front?.web.canGoBack ?? false
        case #selector(goForward(_:)): return front?.web.canGoForward ?? false
        case #selector(reloadPage(_:)), #selector(reloadIgnoringCache(_:)), #selector(goHome(_:)), #selector(goRoute(_:)),
             #selector(zoomIn(_:)), #selector(zoomOut(_:)), #selector(zoomReset(_:)), #selector(openInBrowser(_:)), #selector(copyLink(_:)):
            return front != nil
        default: return true
        }
    }
}

/// The menu bar. Keys a page handles itself reach the page first; these run only when it didn't take them.
enum Menus {
    static func build() -> NSMenu {
        let bar = NSMenu()
        let d = AppDelegate.shared!
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let m = NSMenu(title: title)
            items.forEach(m.addItem)
            let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            top.submenu = m
            bar.addItem(top)
            return m
        }
        func item(_ t: String, _ a: Selector?, _ k: String = "", _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: a, keyEquivalent: k)
            i.keyEquivalentModifierMask = mods
            i.target = target
            return i
        }
        let sep = { NSMenuItem.separator() }

        menu("ozo", [
            item("About ozo", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            sep(),
            // Preferences (7 Dec 2026): the page's own #/preferences, Look and feel first. ⌘, reaches the page first
            // (its registry opens the same page); this item runs when the page didn't take it.
            {
                let i = item("Settings…", #selector(AppDelegate.goRoute(_:)), ",", target: d)
                i.representedObject = "/preferences"
                return i
            }(),
            sep(),
            {
                let s = NSMenuItem(title: "Services", action: nil, keyEquivalent: ""); let m = NSMenu(); s.submenu = m; NSApp.servicesMenu = m; return s
            }(),
            sep(),
            item("Hide ozo", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            sep(),
            item("Quit ozo", #selector(NSApplication.terminate(_:)), "q"),
        ])
        menu("File", [
            item("New Window", #selector(AppDelegate.newMainWindow(_:)), "n", target: d),
            item("New Window on This Page", #selector(AppDelegate.newWindowHere(_:)), "n", [.command, .shift], target: d),
            sep(),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
            sep(),
            item("Copy Link to Page", #selector(AppDelegate.copyLink(_:)), "c", [.command, .shift], target: d),
            item("Open Page in Browser", #selector(AppDelegate.openInBrowser(_:)), "", target: d),
        ])
        menu("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            sep(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        menu("View", [
            item("Reload Page", #selector(AppDelegate.reloadPage(_:)), "r", target: d),
            item("Reload Page Ignoring Cache", #selector(AppDelegate.reloadIgnoringCache(_:)), "r", [.command, .shift], target: d),
            sep(),
            item("Actual Size", #selector(AppDelegate.zoomReset(_:)), "0", target: d),
            item("Zoom In", #selector(AppDelegate.zoomIn(_:)), "+", target: d),
            item("Zoom Out", #selector(AppDelegate.zoomOut(_:)), "-", target: d),
            sep(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        var go: [NSMenuItem] = [
            item("Back", #selector(AppDelegate.goBack(_:)), "[", target: d),
            item("Forward", #selector(AppDelegate.goForward(_:)), "]", target: d),
            sep(),
            item("Home", #selector(AppDelegate.goHome(_:)), "h", [.command, .shift], target: d),
        ]
        for r in Origin.routes where !r.key.isEmpty {
            let i = item(r.name, #selector(AppDelegate.goRoute(_:)), r.key, target: d)
            i.representedObject = r.path
            go.append(i)
        }
        menu("Go", go)
        let win = menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            sep(),
            item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))),
        ])
        NSApp.windowsMenu = win
        let help = menu("Help", [])
        NSApp.helpMenu = help
        return bar
    }
}

/// Debug only: when ozo's server isn't answering, asks devhot to start every registered watcher (`devhot up`), which
/// runs the stable pair (5847, 47137, main checkout) and the dev pair (5857, 47147, dev checkout) once each; without
/// devhot it starts `bun run dev` in the folder as before. It never stops anything.
enum DevServer {
    static let devhot = NSHomeDirectory() + "/singularity/quasar/devhot/devhot"
    static var folder: String { UserDefaults.standard.string(forKey: "ozoFolder") ?? NSHomeDirectory() + "/singularity/viviv/open-source/ozo" }
    static func ensure() {
        var r = URLRequest(url: Origin.base, timeoutInterval: 2); r.httpMethod = "HEAD"
        URLSession.shared.dataTask(with: r) { _, resp, _ in
            guard resp == nil, UserDefaults.standard.object(forKey: "startServer") as? Bool ?? true else { return }
            let logs = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/ozo")
            try? FileManager.default.createDirectory(at: logs, withIntermediateDirectories: true)
            let log = logs.appendingPathComponent("dev.log")
            FileManager.default.createFile(atPath: log.path, contents: nil)
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/bin/zsh")
            p.arguments = FileManager.default.isExecutableFile(atPath: devhot) ? ["-lc", "exec '\(devhot)' up"]
                : ["-lc", "cd '\(folder.replacingOccurrences(of: "'", with: "'\\''"))' && exec bun run dev"]
            if let h = try? FileHandle(forWritingTo: log) { p.standardOutput = h; p.standardError = h }
            try? p.run()
        }.resume()
    }
}
#endif
