// What a double-click on the Mac window's title bar does, from System Settings > Desktop & Dock > "Double-click a
// window's title bar to". Plain logic (Foundation only), tested by tools/test-logic.sh.
import Foundation

enum TitleBarAction: Equatable {
    case zoom, minimize, none
    /** `AppleActionOnDoubleClick` is Maximize (Zoom), Minimize or None; older Macs kept only
     *  `AppleMiniaturizeOnDoubleClick`. Nothing set means Zoom, as on a new Mac. */
    static func from(setting: String?, legacyMinimize: Bool?) -> TitleBarAction {
        switch setting?.lowercased() {
        case "minimize": return .minimize
        case "none": return .none
        case "maximize", "zoom", "fill": return .zoom
        default: return legacyMinimize == true ? .minimize : .zoom
        }
    }
    /** The setting as it is now (read each time, so a change in System Settings applies at once). */
    static func current() -> TitleBarAction {
        let g = UserDefaults.standard.persistentDomain(forName: UserDefaults.globalDomain) ?? [:]
        return from(setting: g["AppleActionOnDoubleClick"] as? String, legacyMinimize: g["AppleMiniaturizeOnDoubleClick"] as? Bool)
    }
}
