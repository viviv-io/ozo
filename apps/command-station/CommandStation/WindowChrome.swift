// The Mac window behaving like a native one (asked for on 6 Dec 2026: "native headers look a bit off and cant double click
// the panes and do normal controls like a native app"). The title bar is the system's unified toolbar; this file only
// adds what SwiftUI leaves out when a page and a shader run under it:
//   - a double-click on the title bar or toolbar's empty space (or on a page's header band, see PlacePage) does what
//     System Settings > Desktop & Dock > "Double-click a window's title bar to" says: zoom, minimise or nothing;
//   - the window drags from that same space;
//   - full screen, no window tabs (starfield has its own tabs), and ⌘W closes the window outside the browser.
// Clicks on the window buttons, the place tabs, the Look button or any other control are left alone.
#if os(macOS)
import AppKit
import SwiftUI
import WebKit

enum TitleBar {
    /** Does the setting's action on this window, as a double-click on its title bar would. */
    @MainActor static func doubleClick(_ w: NSWindow) {
        switch TitleBarAction.current() {
        case .zoom: if !w.styleMask.contains(.fullScreen) { w.zoom(nil) }
        case .minimize: w.miniaturize(nil)
        case .none: break
        }
    }

    /** Accessibility roles that are controls: a click on one is its own, never the title bar's. */
    static let controlRoles: Set<NSAccessibility.Role> = [
        .button, .radioButton, .checkBox, .popUpButton, .menuButton, .textField, .textArea, .comboBox, .slider,
        .incrementor, .disclosureTriangle, .link, .colorWell, .menu, .menuItem,
    ]

    /** The title bar band: from the top of the window down to where the content starts (the toolbar included). */
    @MainActor static func inBand(_ p: NSPoint, _ w: NSWindow) -> Bool {
        return p.y >= w.contentLayoutRect.maxY && p.y <= w.frame.height
    }
    /** Is the point (window coordinates) over a control rather than empty title bar? */
    @MainActor static func overControl(_ p: NSPoint, _ w: NSWindow) -> Bool {
        if let frame = w.contentView?.superview, let hit = frame.hitTest(frame.convert(p, from: nil)) {
            var v: NSView? = hit
            while let x = v, x !== frame { if x is NSControl || x is NSTextView { return true }; v = x.superview }
        }
        let screen = w.convertPoint(toScreen: p)
        var el: Any? = w.accessibilityHitTest(screen)
        for _ in 0..<6 { // the hit may be a label inside a button: look a few parents up
            guard let e = el as? NSAccessibilityProtocol else { break }
            if let r = e.accessibilityRole(), controlRoles.contains(r) { return true }
            if (e as? NSWindow) != nil { break }
            el = e.accessibilityParent()
        }
        return false
    }
}

/** Puts the title-bar behaviour on the window that hosts it. One per window; harmless if added twice. */
struct WindowChrome: NSViewRepresentable {
    func makeNSView(context: Context) -> ChromeProbe { ChromeProbe() }
    func updateNSView(_ v: ChromeProbe, context: Context) {}
}

final class ChromeProbe: NSView {
    private var monitor: Any?
    /** The last mouse-down in this window, so a page header (PlacePage) can start a window drag from it. */
    static weak var lastDownWindow: NSWindow?
    static var lastDown: NSEvent?

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if let m = monitor { NSEvent.removeMonitor(m); monitor = nil }
        guard let w = window else { return }
        w.collectionBehavior.insert(.fullScreenPrimary)
        w.tabbingMode = .disallowed
        w.titlebarSeparatorStyle = .automatic
        w.isMovable = true
        // The main window's frame survives a relaunch (devhot kills and relaunches the app on every Swift save).
        if w.identifier?.rawValue.hasPrefix("main") == true, w.frameAutosaveName.isEmpty { w.setFrameAutosaveName("starfield.main") }
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown]) { [weak w] e in
            guard let w, e.window === w else { return e }
            Self.lastDown = e; Self.lastDownWindow = w
            let p = e.locationInWindow
            guard TitleBar.inBand(p, w), !TitleBar.overControl(p, w) else { return e }
            if e.clickCount == 2 { TitleBar.doubleClick(w); return nil }
            if e.clickCount == 1 { Self.bringForward(w); w.performDrag(with: e); return nil }
            return e
        }
    }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }   // never takes a click itself
    deinit { if let m = monitor { NSEvent.removeMonitor(m) } }

    /** A page asked to drag the window from its header: start it from that mouse-down while the button is held. */
    @MainActor static func dragFromPage(_ w: NSWindow?) {
        guard let w, let e = lastDown, lastDownWindow === w, NSEvent.pressedMouseButtons & 1 == 1 else { return }
        bringForward(w)
        w.performDrag(with: e)
    }

    /** The drag starts from a click we swallow, so AppKit never orders the window in front: without this it slid behind
     *  other apps' windows while crossing monitors and only showed up past them. The user pressed it, so taking focus
     *  here is theirs (no-focus-stealing rule is about agents launching things). */
    @MainActor static func bringForward(_ w: NSWindow) {
        if !NSApp.isActive { NSApp.activate() }
        if !w.isKeyWindow { w.makeKeyAndOrderFront(nil) }
    }
}

/** The page side of a header double-click and drag: our own pages (the Command center, the design queue) tell the app
 *  when a non-control spot in their top band, or anything marked `data-window-drag`, is pressed. Other sites never
 *  get this script. Dark pages, nothing drawn. */
enum PageChrome {
    static let handler = "starfieldChrome"
    static let band = 56   // CSS px from the top of the page: its header row
    static let js = """
    (function(){var C='a[href],button,input,select,textarea,label,summary,[contenteditable],[role=button],[role=link],[role=tab],[role=checkbox],[role=switch],[role=slider],[role=menuitem],[role=option],[tabindex]:not([tabindex="-1"]),[data-no-window-drag]';
    function head(e){var t=e.target;if(!t||!t.closest)return false;if(t.closest(C))return false;for(var n=t;n&&n.nodeType===1;n=n.parentElement){if(getComputedStyle(n).cursor==='pointer')return false}if(t.closest('[data-window-drag]'))return true;return e.clientY<=\(band)}
    function send(k){try{window.webkit.messageHandlers.\(handler).postMessage(k)}catch(x){}}
    document.addEventListener('mousedown',function(e){if(e.button!==0||!head(e))return;if(e.detail===2){e.preventDefault();var s=getSelection();if(s)s.removeAllRanges();send('double')}else if(e.detail===1){e.preventDefault();send('drag')}},true);})();
    """
}

final class PageChromeHandler: NSObject, WKScriptMessageHandler {
    weak var web: NSView?
    init(web: NSView) { self.web = web }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let w = web?.window, let k = m.body as? String else { return }
        MainActor.assumeIsolated {
            if k == "double" { TitleBar.doubleClick(w) } else if k == "drag" { ChromeProbe.dragFromPage(w) }
        }
    }
}
#endif
