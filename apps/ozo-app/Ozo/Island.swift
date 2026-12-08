// The deserted-island build ("ozo island", Island.xcconfig, compiled with OZO_ISLAND): ozo's island web build
// (`bun run build:island`, dist/island) ships inside the app as Resources/island and is served from there through
// this scheme handler, at ozo-island://app/. No server, no Mac, no tailnet, no network: it works in Airplane mode.
// The normal ozo app does not compile this file's handler in (it is behind OZO_ISLAND) and is unchanged.
import Foundation
import WebKit

enum Island {
    static let scheme = "ozo-island", host = "app"
    static let base = URL(string: "\(scheme)://\(host)/")!
    /// Resources/island in the app bundle (the Run Script phase copies dist/island there when OZO_ISLAND_WEB is set).
    static var root: URL? { Bundle.main.resourceURL?.appendingPathComponent("island", isDirectory: true) }

    static func isOwn(_ u: URL?) -> Bool { u?.scheme?.lowercased() == scheme && u?.host?.lowercased() == host }

    /// The file a request names, inside the island folder only ("/" is index.html; no way out with "..").
    static func file(for u: URL, in root: URL) -> URL? {
        var path = u.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let f = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        guard f.path.hasPrefix(root.standardizedFileURL.path + "/") else { return nil }
        return f
    }

    static func mime(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html"
        case "js", "mjs": return "text/javascript"
        case "css": return "text/css"
        case "json": return "application/json"
        case "svg": return "image/svg+xml"
        case "wasm": return "application/wasm"
        case "png": return "image/png"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        default: return "application/octet-stream"
        }
    }
}

#if OZO_ISLAND
/// Answers ozo-island://app/<path> from Resources/island. Every page, worklet, worker and WASM file of ozo comes
/// through here; nothing else is reachable.
final class IslandScheme: NSObject, WKURLSchemeHandler {
    static let shared = IslandScheme()

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let u = task.request.url, Island.isOwn(u), let root = Island.root, let f = Island.file(for: u, in: root),
              let data = try? Data(contentsOf: f) else {
            let r = HTTPURLResponse(url: task.request.url ?? Island.base, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!
            task.didReceive(r); task.didReceive(Data("not on the island".utf8)); task.didFinish()
            return
        }
        let headers = ["Content-Type": Island.mime(f.pathExtension), "Content-Length": String(data.count), "Cache-Control": "no-cache",
                       // The studio's CSP (modules/ozo-studio/public/_headers): nothing outside the app may load or be reached.
                       "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'"]
        task.didReceive(HTTPURLResponse(url: u, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
#endif

#if OZO_ISLAND
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// ozo island's two icons (design pass ozo-island-mark, 7 Dec 2026): Horizon, the default, and Palm badge, the
/// choice. The island home page switches them through the native handler (op "appIcon"). iPhone and iPad use iOS's
/// alternate icon (AppIconIslandPalm; iOS says so in a notice); the Mac sets the Dock icon at each launch
/// (IslandIconPalm), and Finder keeps showing Horizon.
enum IslandIcon {
    static let palm = "palm", horizon = "horizon"
    static let key = "islandIcon"

    static var current: String {
        #if os(macOS)
        return UserDefaults.standard.string(forKey: key) == palm ? palm : horizon
        #else
        return UIApplication.shared.alternateIconName == "AppIconIslandPalm" ? palm : horizon
        #endif
    }

    static func set(_ name: String, done: @escaping (String?, String?) -> Void) {
        let want = name == palm ? palm : horizon
        #if os(macOS)
        UserDefaults.standard.set(want, forKey: key)
        apply()
        done(want, nil)
        #else
        guard UIApplication.shared.supportsAlternateIcons else { return done(nil, "NotSupportedError: no alternate icons here") }
        if want == current { return done(want, nil) }
        UIApplication.shared.setAlternateIconName(want == palm ? "AppIconIslandPalm" : nil) { e in
            DispatchQueue.main.async { e.map { done(nil, "UnknownError: \($0.localizedDescription)") } ?? done(want, nil) }
        }
        #endif
    }

    #if os(macOS)
    /// The Dock icon for this launch: Palm badge when chosen, else the bundle's own (Horizon).
    static func apply() {
        NSApp.applicationIconImage = current == palm ? NSImage(named: "IslandIconPalm") : nil
    }
    #endif
}
#endif
