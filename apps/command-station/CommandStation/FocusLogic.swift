// Focus mode's plain logic (7 Dec 2026): while the Design Queue place is open, the design queue can ask the app to gray its own chrome so the designs stand out. The queue posts {gray: true|false} to the starfieldFocus handler.
// The app remembers nothing: the queue owns the setting, and the gray lifts on false, when the queue page reloads and when
// the place is left. Plain Foundation, so tools/test-logic.sh runs it without building the app.
import Foundation

enum FocusGray {
    static let handler = "starfieldFocus"
    /** The design queue's own address on this Mac (Station.picksPort). */
    static let queuePort = 4377

    /** What a message from a page asks: its `gray` flag, or nil for anything that is not a focus message. */
    static func parse(_ body: Any) -> Bool? {
        guard let d = body as? [String: Any] else { return nil }
        if let t = d["type"] as? String, t != "design-pass:focus" { return nil }
        if let b = d["gray"] as? Bool { return b }
        if let n = d["gray"] as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() { return n.boolValue }
        return nil
    }

    /** Only the queue's own page may ask: this Mac's loopback on the queue's port. */
    static func ownPage(host: String, port: Int) -> Bool {
        ["127.0.0.1", "localhost", "::1", "[::1]"].contains(host) && port == queuePort
    }

    /** Whether the chrome is gray: asked for, and only while the Design Queue place is the one showing. */
    static func isGray(asked: Bool, onQueue: Bool) -> Bool { asked && onQueue }
}
