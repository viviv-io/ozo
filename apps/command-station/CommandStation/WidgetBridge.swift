// starfield: what the iPhone and iPad widgets (StarfieldWidgets) need from the app. Only the Mac's tailnet name is
// shared, in the app group, so the widgets can read the same read-only routes; the Site PIN and any token stay in this
// app's own Keychain and are never shared. The Mac app has no widgets, so this does nothing there.
import Foundation
#if os(iOS) && canImport(WidgetKit)
import WidgetKit
#endif

enum WidgetBridge {
    static let group = "group.io.viviv.command-station"
    /** Keeps the Mac's tailnet name where the widgets read it, and asks them to read again when it changed. */
    static func share(host: String) {
        #if os(iOS) && canImport(WidgetKit)
        guard !host.isEmpty, let d = UserDefaults(suiteName: group) else { return }
        if d.string(forKey: "tailnetHost") != host {
            d.set(host, forKey: "tailnetHost")
            WidgetCenter.shared.reloadAllTimelines()
        }
        #endif
    }
}
