// One WebKit setup for every ozo window: shared storage (so BroadcastChannel and localStorage reach across windows,
// which is how senes keeps its two windows in step), the MIDI/USB shim, and no background throttling (audio and
// clocks keep running while a window is behind others or minimised).
// iPhone and iPad: the same, but the shim offers Web MIDI only (there is no Push 2 display bridge there), and sound
// waits for a tap (WebKit's user-gesture rule for audio), so opening ozo on a device is always silent.
import WebKit

enum WebConfig {
    static let handler = NativeHandler()
    static let content: WKUserContentController = {
        let c = WKUserContentController()
        c.addScriptMessageHandler(handler, contentWorld: .page, name: NativeHandler.name)
        if !UserDefaults.standard.bool(forKey: "noShim"), let u = Bundle.main.url(forResource: "ozo-shim", withExtension: "js"), let js = try? String(contentsOf: u, encoding: .utf8) {
            #if os(macOS)
            let defaultParts: String? = nil
            #else
            let defaultParts: String? = "midi"
            #endif
            let parts = (UserDefaults.standard.string(forKey: "shimParts") ?? defaultParts).map { "var __ozoShimParts = \(MIDIBridge.encode([$0]).dropFirst().dropLast());\n" } ?? ""
            c.addUserScript(WKUserScript(source: parts + js, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page))
        }
        // Dark from the first frame: the ground behind the page before its own CSS arrives.
        c.addUserScript(WKUserScript(source: "document.documentElement.style.background='\(Ground.css)';document.documentElement.style.colorScheme='dark';", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        return c
    }()

    static func make() -> WKWebViewConfiguration {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .default()
        c.userContentController = content
        #if OZO_ISLAND
        c.setURLSchemeHandler(IslandScheme.shared, forURLScheme: Island.scheme) // the bundled pages (Island.swift)
        #endif
        #if os(macOS)
        c.applicationNameForUserAgent = "Version/18.0 Safari/605.1.15 ozo-app/1"
        c.mediaTypesRequiringUserActionForPlayback = []
        #else
        c.applicationNameForUserAgent = "Version/18.0 Mobile/15E148 Safari/604.1 ozo-app/1"
        c.allowsInlineMediaPlayback = true
        c.allowsPictureInPictureMediaPlayback = false
        // Nothing sounds until you tap on the page (this covers Web Audio too, not only <audio>).
        c.mediaTypesRequiringUserActionForPlayback = .all
        #endif
        c.preferences.isElementFullscreenEnabled = true
        c.preferences.javaScriptCanOpenWindowsAutomatically = true
        unthrottle(c.preferences)
        return c
    }

    /// Keeps pages running at full speed when their window is hidden: the public inactive scheduling policy, plus
    /// WebKit's hidden-page timer throttling and process suppression where the private switches exist.
    static func unthrottle(_ p: WKPreferences) {
        if #available(macOS 14.0, iOS 17.0, *) { p.inactiveSchedulingPolicy = .none }
        for name in ["_setHiddenPageDOMTimerThrottlingEnabled:", "_setHiddenPageDOMTimerThrottlingAutoIncreases:", "_setPageVisibilityBasedProcessSuppressionEnabled:", "_setBackgroundTimerThrottlingEnabled:"] {
            let sel = NSSelectorFromString(name)
            if p.responds(to: sel) { p.perform(sel, with: nil) } // nil is NO for a BOOL argument
        }
        #if DEBUG && os(macOS)
        p.setValue(true, forKey: "developerExtrasEnabled")
        #endif
    }

    /// A web view on the ozo ground, never a white flash.
    static func dress(_ w: WKWebView) {
        #if os(iOS)
        w.isOpaque = false
        w.backgroundColor = Ground.color
        w.scrollView.backgroundColor = Ground.color
        w.underPageBackgroundColor = Ground.color
        w.scrollView.contentInsetAdjustmentBehavior = .never
        w.allowsBackForwardNavigationGestures = true
        w.allowsLinkPreview = false
        #if DEBUG
        w.isInspectable = true
        #endif
        // Testing on his devices stays silent: a launch with `-ozoMuted YES` mutes the page's audio outright.
        if UserDefaults.standard.bool(forKey: "ozoMuted") { mute(w) }
        #else
        w.setValue(false, forKey: "drawsBackground")
        w.underPageBackgroundColor = Ground.color
        w.allowsBackForwardNavigationGestures = false
        w.allowsMagnification = false
        if #available(macOS 13.3, *) { w.isInspectable = true }
        // A window behind others still counts as visible, so the page keeps its animation frames and clocks
        // (ozo's schedulers and visuals run on them). `defaults write io.viviv.ozo keepRunningHidden -bool NO` turns it off.
        let sel = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
        if UserDefaults.standard.object(forKey: "keepRunningHidden") as? Bool ?? true, w.responds(to: sel) { w.perform(sel, with: nil) }
        #endif
    }

    #if os(iOS)
    /// WebKit's own page mute (audio), through its private switch where it exists. Used only for silent test launches.
    static func mute(_ w: WKWebView) {
        let sel = NSSelectorFromString("_setPageMuted:")
        guard w.responds(to: sel), let m = class_getInstanceMethod(WKWebView.self, sel) else { return }
        typealias F = @convention(c) (AnyObject, Selector, UInt) -> Void
        unsafeBitCast(method_getImplementation(m), to: F.self)(w, sel, 1) // _WKMediaAudioMuted
    }
    #endif
}
