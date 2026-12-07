// The gated sites' PIN (the second factor), filled by the app and never shown. On the Mac it is read from the login
// Keychain item the Site PIN card keeps (service ozo-site-pin, account ozo; macOS asks once whether starfield may read
// it). On an iPhone or iPad it is saved once on that device (Keychain, this app only) from "Site PIN on this device".
// A gate page asks for it only after the first factor (passkey or authenticator code) has passed, by posting
// {host} to window.webkit.messageHandlers.vivivPin; the app answers with window.__vivivFillPin(pin), and only for the
// gated sites, over https, in the main frame of the page that is showing.
import Foundation
import Security
import WebKit

enum SitePin {
    static let service = "ozo-site-pin", account = "ozo"
    /** The sites behind the gate (their Pages previews too) and their custom domains. */
    static let hosts = ["ozo-site.pages.dev", "ozo-fm.pages.dev", "viviv-site.pages.dev", "ozo.viviv.io", "fm.ozo.viviv.io", "viviv.io"]
    static func gated(_ host: String?) -> Bool {
        guard let h = host?.lowercased() else { return false }
        return hosts.contains { h == $0 || ($0.hasSuffix(".pages.dev") && h.hasSuffix("." + $0)) }
    }

    static func read() -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static var saved: Bool { read() != nil }
    /** iPhone and iPad: keep the PIN on this device only (not synced, readable after first unlock). */
    @discardableResult static func save(_ pin: String) -> Bool {
        let p = pin.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !p.isEmpty, let d = p.data(using: .utf8) else { return false }
        forget()
        let add: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account, kSecValueData as String: d, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, kSecAttrLabel as String: "Site PIN (starfield)"]
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }
    static func forget() { SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account] as CFDictionary) }

    /** The JS call that hands the PIN to the page: the value travels as a JSON string, never in a URL or a log. */
    static func fillScript(_ pin: String) -> String? {
        guard let j = try? JSONSerialization.data(withJSONObject: [pin], options: []), let s = String(data: j, encoding: .utf8) else { return nil }
        return "window.__vivivFillPin && window.__vivivFillPin(\(s)[0])"
    }
}

/** Answers a gate page's request for the PIN (see SitePin). One per web view. */
final class PinHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard m.name == "vivivPin", m.frameInfo.isMainFrame, let web = m.webView, let url = web.url,
              url.scheme == "https", m.frameInfo.securityOrigin.protocol == "https",
              m.frameInfo.securityOrigin.host == url.host, SitePin.gated(url.host),
              let pin = SitePin.read(), let js = SitePin.fillScript(pin) else { return }
        Task { @MainActor in _ = try? await web.evaluateJavaScript(js) }
    }
}
