// Debug builds only: lets an agent check the running app without bringing it forward. Post a distributed
// notification "io.viviv.ozo.probe" whose object is a command; the answer goes to ~/Library/Logs/ozo/probe.log.
//   eval:<js>     run JavaScript in every window (results, one line per window)
//   windows       list windows (title, URL, frame)
//   snap          save a PNG of every window's page to ~/Library/Logs/ozo/snap-<window>.png (WebKit's own snapshot)
//   key:<chars>   send a key equivalent (e.g. key:cmd+r) through the menu bar, as a key press would
#if DEBUG && os(macOS)
import AppKit
import WebKit

enum DebugProbe {
    static func install() {
        DistributedNotificationCenter.default().addObserver(forName: .init("io.viviv.ozo.probe"), object: nil, queue: .main) { n in
            guard let cmd = n.object as? String else { return }
            run(cmd)
        }
    }
    static let log = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/ozo/probe.log")
    static func write(_ s: String) {
        try? FileManager.default.createDirectory(at: log.deletingLastPathComponent(), withIntermediateDirectories: true)
        let line = "[\(Date().formatted(date: .omitted, time: .standard))] \(s)\n"
        if let h = try? FileHandle(forWritingTo: log) { h.seekToEndOfFile(); h.write(Data(line.utf8)); try? h.close() } else { try? line.write(to: log, atomically: true, encoding: .utf8) }
    }
    static func pages() -> [(NSWindow, WKWebView)] {
        NSApp.windows.compactMap { w in (w.contentView as? WKWebView).map { (w, $0) } }.filter { $0.0.isVisible }
    }
    static func run(_ cmd: String) {
        if cmd == "windows" {
            for (w, web) in pages() { write("window \(w.windowNumber) \"\(w.title)\" \(web.url?.absoluteString ?? "-") \(NSStringFromRect(w.frame)) key=\(w.isKeyWindow)") }
        } else if cmd == "snap" {
            for (w, web) in pages() {
                web.takeSnapshot(with: nil) { img, err in
                    guard let img, let tiff = img.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return write("snap \(w.windowNumber) error: \(String(describing: err))") }
                    let u = log.deletingLastPathComponent().appendingPathComponent("snap-\(w.windowNumber).png")
                    try? png.write(to: u)
                    write("snap \(w.windowNumber): \(u.path) occlusion=\(w.occlusionState.contains(.visible) ? "visible" : "hidden")")
                }
            }
        } else if cmd.hasPrefix("eval:") {
            let js = String(cmd.dropFirst(5))
            for (w, web) in pages() {
                web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
                    switch r { case .success(let v): write("eval \(w.windowNumber): \(String(describing: v ?? "nil"))"); case .failure(let e): write("eval \(w.windowNumber) error: \(e)") }
                }
            }
        } else if cmd.hasPrefix("key:") {
            var mods: NSEvent.ModifierFlags = []
            var chars = ""
            for part in cmd.dropFirst(4).split(separator: "+") {
                switch part { case "cmd": mods.insert(.command); case "shift": mods.insert(.shift); case "opt": mods.insert(.option); case "ctrl": mods.insert(.control); default: chars = String(part) }
            }
            let shown = mods.contains(.shift) ? chars.uppercased() : chars
            guard let e = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: pages().last?.0.windowNumber ?? 0, context: nil, characters: shown, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: 0) else { return }
            let handled = NSApp.mainMenu?.performKeyEquivalent(with: e) ?? false
            write("key \(cmd): \(handled ? "handled by the menu" : "not handled")")
        }
    }
}
#endif
