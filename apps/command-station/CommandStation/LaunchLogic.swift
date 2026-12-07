// Where starfield was, so a relaunch lands there again (Foundation only; tested by tools/test-logic.sh). Asked for on
// 7 Dec 2026: "whenever starfield hot reloads and refreshes, it takes me back to the Command center homepage, and it
// interrupts my flow". devhot rebuilds and relaunches the Mac app on every Swift save, without warning, so the place on
// show and each Command center place's page (its #/ route) are written on every change. The browser's tabs
// (Browser.saveNow) and the floating browser (FloatSession) keep their own. A first launch still opens on Command.
import Foundation

struct LaunchState: Codable, Equatable {
    /** The place on show (Place.rawValue). */
    var place: String?
    /** Each Command center place's page as it was last (full address, hash route included), by place. */
    var pages: [String: String] = [:]

    /** The saved place if it is still one of the app's places, else the default (a first launch, a removed place). */
    static func place(_ saved: String?, valid: [String], fallback: String) -> String {
        guard let saved, valid.contains(saved) else { return fallback }
        return saved
    }
    /** A saved page comes back only on the same server as the place's home (scheme, host and port): never a page
     *  from somewhere else, never one from a tailnet host this device no longer uses. */
    static func resume(_ saved: String?, home: URL) -> URL? {
        guard let saved, let u = URL(string: saved), u.scheme == home.scheme, u.host == home.host, u.port == home.port else { return nil }
        return u
    }
    mutating func remember(_ place: String, page: URL?) {
        guard let page, page.scheme == "http" || page.scheme == "https" else { return }
        pages[place] = page.absoluteString
    }

    static let key = "launch.state"
    static func load(_ d: UserDefaults = .standard) -> LaunchState {
        d.data(forKey: key).flatMap { try? JSONDecoder().decode(LaunchState.self, from: $0) } ?? LaunchState()
    }
    func save(_ d: UserDefaults = .standard) {
        if let data = try? JSONEncoder().encode(self) { d.set(data, forKey: LaunchState.key) }
    }
}
