// Start voice queue (the owner, 7 Dec 2026: "a button … on the very initial screen of starfield that's like start voice queue
// and if that could just launch … claude"). The Command center's first card and the bar command "Start voice queue" open
// a Claude Code session in the project with /voice-queue; the owner then starts the voice call from it.
//
// How, in order (checked on this Mac, 7 Dec 2026):
//   1. The Claude desktop app's link claude://code/new?folder=<project>&q=/voice-queue: a new Claude Code session draft
//      in that folder with the prompt typed in. He presses Send, then the mic. (The app asks to trust the folder the
//      first time.)
//   2. If no app opens claude:// links: Terminal running Tools/voice-queue.command (claude "/voice-queue").
// The owner pressed it, so the window it opens takes focus (the no-focus-stealing rule is about agents launching things).
// The same steps run on the dev server for a plain browser (./modules/voice-queue).
#if os(macOS)
import AppKit
import WebKit

enum VoiceQueue {
    static let handler = "starfieldVoiceQueue"
    static let prompt = "/voice-queue"

    struct Result { let started: Bool; let via: String?; let message: String }

    /** The project the session opens in: the app's projectFolder setting, else the working folder in its usual place. */
    static func projectFolder() -> URL {
        let p = UserDefaults.standard.string(forKey: "projectFolder") ?? NSHomeDirectory()
        return URL(fileURLWithPath: p)
    }

    /** claude://code/new?folder=…&q=/voice-queue&source=starfield */
    static func desktopLink(_ folder: URL) -> URL? {
        var c = URLComponents()
        c.scheme = "claude"; c.host = "code"; c.path = "/new"
        c.queryItems = [URLQueryItem(name: "folder", value: folder.path), URLQueryItem(name: "q", value: prompt), URLQueryItem(name: "source", value: "starfield")]
        return c.url
    }

    @MainActor static func start() -> Result {
        let folder = projectFolder()
        if let link = desktopLink(folder), NSWorkspace.shared.urlForApplication(toOpen: link) != nil {
            let c = NSWorkspace.OpenConfiguration(); c.activates = true
            NSWorkspace.shared.open(link, configuration: c)
            return Result(started: true, via: "desktop", message: "Opened a Claude Code session in the Claude app with /voice-queue typed in. Press Send, then the mic.")
        }
        let script = folder.appendingPathComponent("Tools/voice-queue.command")
        guard FileManager.default.isExecutableFile(atPath: script.path) else {
            return Result(started: false, via: nil, message: "The Claude app isn't here, and Tools/voice-queue.command is missing.")
        }
        guard let term = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Terminal") else {
            return Result(started: false, via: nil, message: "Neither the Claude app nor Terminal is on this Mac.")
        }
        let c = NSWorkspace.OpenConfiguration(); c.activates = true
        NSWorkspace.shared.open([script], withApplicationAt: term, configuration: c)
        return Result(started: true, via: "terminal", message: "Opened Terminal running claude \"/voice-queue\".")
    }

    /** Only starfield's own pages (the ozo dev server on this Mac) may ask. */
    static func ownPage(_ o: WKSecurityOrigin) -> Bool {
        ["127.0.0.1", "localhost", "::1", "[::1]"].contains(o.host) && (o.port == Station.uiPort || o.port == Station.apiPort)
    }
}

/** The Command center card's press: answers {started, via, message} to the page's postMessage('start'). Added only to
 *  the places' own web views (PlacePage), never to browser tabs. */
final class VoiceQueueHandler: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard m.frameInfo.isMainFrame, (m.body as? String) == "start", VoiceQueue.ownPage(m.frameInfo.securityOrigin) else {
            replyHandler(nil, "Only starfield's own Command center can start a voice queue."); return
        }
        MainActor.assumeIsolated {
            let r = VoiceQueue.start()
            replyHandler(["started": r.started, "via": r.via ?? NSNull(), "message": r.message] as [String: Any], nil)
        }
    }
}

/** Focus mode: the design queue asks the app to gray its own chrome ({gray: Bool}). Added only to the Designs place's web
 *  view; the queue's own page on this Mac only, main frame only (FocusLogic.swift). */
final class FocusHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        let o = m.frameInfo.securityOrigin
        guard m.frameInfo.isMainFrame, FocusGray.ownPage(host: o.host, port: o.port), let gray = FocusGray.parse(m.body) else { return }
        MainActor.assumeIsolated { Station.current?.focusGray = gray }
    }
}
#endif
