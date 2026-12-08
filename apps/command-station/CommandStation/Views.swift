// The app's screens: a tab per place (Command, Browser, Promo, Streams), the browser's chrome, and the host prompt
// on iPhone and iPad. Dark always; 44 pt targets; every control named for VoiceOver.
import SwiftUI
import WebKit

/** viviv's ground (#05050a) and the spectrum's first colour, ecto (#7cf3ff). */
let ground = Color(red: 0.020, green: 0.020, blue: 0.039)
let ecto = Color(red: 0.486, green: 0.953, blue: 1.0)

struct RootView: View {
    @EnvironmentObject var station: Station
    @ObservedObject private var pages = Pages.shared
    @ObservedObject private var looks = LookStore.shared
    @State private var lookPanel = false
    @StateObject private var splash = SplashModel()
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var solid
    private var chromeGray: Bool { FocusGray.isGray(asked: station.focusGray, onQueue: station.place == .picks) }
    var body: some View {
        Group {
            if station.base == nil { HostPrompt() } else {
                TabView(selection: $station.place) {
                    ForEach(Place.allCases) { p in
                        Group {
                            if p == .browser { BrowserView() } else if p == .agents { OpsView() } else { PlaceView(page: pages.page(p, station)) }
                        }
                        .tabItem { Label(p.title, systemImage: p.symbol) }
                        .badge(p == .picks ? station.pendingPicks : p == .command ? station.waiting : 0)
                        .tag(p)
                    }
                }
            }
        }
        .background(ShaderBackground(look: looks.look, performance: looks.performance, hidden: station.place == .command || station.place == .sites || station.place == .cloudflare || station.place == .baton || station.place == .promo || station.place == .streams).ignoresSafeArea().grayscale(chromeGray ? 1 : 0))
        // Focus mode (FocusLogic.swift): the chrome goes gray while the design queue asks, the page never does; it lifts on leaving.
        .onChange(of: station.place) { if station.place != .picks { station.focusGray = false } }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: chromeGray)
        .onChange(of: looks.look) { pages.applyLook(solid) }
        .onChange(of: looks.performance) { pages.applyLook(solid) }
        .onChange(of: solid) { pages.applyLook(solid) }
        .sheet(isPresented: $lookPanel) { LookPanel() }
        #if os(iOS)
        .sheet(isPresented: $station.showPin) { PinSheet() }   // the Site PIN widget's tap
        #endif
        // The splash (SplashView.swift): over the app while it opens and when you come back to it, so it is never black.
        .overlay { SplashOverlay(model: splash) }
        .onAppear { splash.appReady() }
        .onChange(of: scenePhase) { splash.scenePhase(scenePhase) }
        #if os(macOS)
        .toolbar {
            ToolbarItem(placement: .primaryAction) { Button { lookPanel = true } label: { Label("Look", systemImage: "paintpalette") }.help("Tune the look: shader, glass, presets").grayscale(chromeGray ? 1 : 0) }
            ToolbarItem(placement: .navigation) { Brand().grayscale(chromeGray ? 1 : 0) }
                .sharedBackgroundHiddenIfAvailable()
            ToolbarItem(placement: .navigation) { DesignsBack(page: pages.page(.picks, station)).grayscale(chromeGray ? 1 : 0) }
        }
        #endif
        #if os(macOS)
        .background(WindowChrome())   // native title bar double-click and drag (WindowChrome.swift)
        .background(FloatHook())      // the floating browser comes back as it was (FloatBrowser.swift)
        #endif
        .preferredColorScheme(.dark)
        .tint(ecto)
        .task {
            await station.refresh()
            while !Task.isCancelled { await station.refreshPicks(); try? await Task.sleep(for: .seconds(60)) }
        }
    }
}

@MainActor
final class Pages: ObservableObject {
    static let shared = Pages()
    private var made: [Place: PlacePage] = [:]
    func applyLook(_ solid: Bool) { made.values.forEach { $0.applyLook(solid: solid) } }
    func page(_ p: Place, _ s: Station) -> PlacePage {
        if let x = made[p] { return x }
        let x = PlacePage(place: p, station: s); made[p] = x; return x
    }
}

struct PlaceView: View {
    @EnvironmentObject var station: Station
    @ObservedObject var page: PlacePage
    var body: some View {
        ZStack {
            WebView(web: page.web).ignoresSafeArea(edges: .bottom)
            if let f = page.failed {
                VStack(spacing: 14) {
                    Text(page.place == .picks ? "Can't reach the design-pass inbox" : "Can't reach the Command center").font(.headline)
                    Text(f).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Text(page.place == .picks ? "Start it on the Mac: cd ~/singularity/viviv/personal/design-pass && bun run inbox" : Station.isMac ? "Start ozo's dev server (ozo: bun run dev), or use Start server in the menu." : "Is this Mac awake, on the tailnet, and serving port \(Station.uiPort)?").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Button("Try again") { page.load(force: true) }.buttonStyle(.borderedProminent).frame(minHeight: 44)
                }.padding(28).frame(maxWidth: 420).glassPanel(20)
            }
        }
        .onAppear { page.load() }
        .onChange(of: station.host) { page.load(force: true) }
    }
}

/** iPhone and iPad: which Mac to talk to, typed once (or picked from the recent ones). */
struct HostPrompt: View {
    @EnvironmentObject var station: Station
    @State private var text = ""
    @State private var bad = false
    @State private var scanning = false
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("starfield").font(.largeTitle.weight(.semibold))
                Text("Which Mac? Type its tailnet name, as the Command center's \"On your phone\" link shows it (something.ts.net). It is kept on this device only.").foregroundStyle(.secondary)
                TextField("machine.tailnet.ts.net", text: $text)
                    .textFieldStyle(.roundedBorder).font(.body.monospaced())
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never).keyboardType(.URL)
                    #endif
                    .onSubmit { bad = !station.setHost(text) }
                    .accessibilityLabel("Tailnet name of the Mac")
                if bad { Text("That is not a tailnet name (it ends in .ts.net).").foregroundStyle(.orange).font(.callout) }
                Button("Connect") { bad = !station.setHost(text) }.buttonStyle(.borderedProminent).frame(minHeight: 44)
                #if os(iOS)
                Button { scanning = true } label: { Label("Scan the QR code instead", systemImage: "qrcode.viewfinder").frame(minHeight: 44) }
                    .sheet(isPresented: $scanning) { ScannerSheet() }
                #endif
                if !station.recent.isEmpty {
                    Text("Recent").font(.headline).padding(.top, 8)
                    ForEach(station.recent, id: \.self) { h in
                        Button { _ = station.setHost(h) } label: { Text(h).font(.body.monospaced()).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading) }.accessibilityLabel("Connect to \(h)")
                    }
                }
            }.padding(24).frame(maxWidth: 560, alignment: .leading).glassPanel(24).padding(16)
        }
        .background(ShaderBackground(look: LookStore.shared.look, performance: LookStore.shared.performance).ignoresSafeArea())
    }
}

#if os(iOS)
/** Saves the gated sites' PIN on this iPhone or iPad (Keychain, this device only). It is never shown again. */
struct PinSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var pin = ""
    @State private var saved = SitePin.saved
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(saved ? "A PIN is saved on this device. starfield fills it on ozo-site, ozo-fm and viviv-site after your passkey or authenticator code, and never shows it." : "Type the site PIN once (the Mac's Site PIN card shows it). It stays in this device's Keychain and is filled for you after your passkey or authenticator code.").font(.callout)
                }
                Section {
                    SecureField("Site PIN", text: $pin).keyboardType(.numberPad).textContentType(.oneTimeCode).accessibilityLabel("Site PIN")
                    Button("Save on this device") { if SitePin.save(pin) { pin = ""; saved = true; dismiss() } }.disabled(pin.isEmpty).frame(minHeight: 44)
                    if saved { Button("Forget the PIN on this device", role: .destructive) { SitePin.forget(); saved = false }.frame(minHeight: 44) }
                }
            }
            .navigationTitle("Site PIN")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
        .preferredColorScheme(.dark)
    }
}
#endif

#if os(macOS)
/** The title-bar brand: the viviv mark and "starfield" as the toolbar's leading item, after the window buttons, the
 *  way a native app names its window. Plain (no glass pill), not a control, so a double-click on it still zooms the
 *  window and a drag moves it. Increase Contrast drops the secondary tint; VoiceOver reads it as the window's heading. */
struct Brand: View {
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.controlActiveState) private var active
    var body: some View {
        HStack(spacing: 7) {
            Image("VivivMark").resizable().interpolation(.high).scaledToFit().frame(height: 16)
                .opacity(active == .inactive && contrast != .increased ? 0.6 : 1)
                .accessibilityHidden(true)
            Text("starfield").font(.system(size: 13, weight: .semibold))
                .foregroundStyle(active == .inactive && contrast != .increased ? .secondary : .primary)
        }
        .padding(.horizontal, 4)
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("starfield")
        .accessibilityAddTraits(.isHeader)
        .help("starfield. Double-click to \(TitleBarAction.current() == .minimize ? "minimise" : "zoom") the window")
    }
}
extension ToolbarContent {
    @ToolbarContentBuilder func sharedBackgroundHiddenIfAvailable() -> some ToolbarContent {
        if #available(macOS 26, *) { self.sharedBackgroundVisibility(.hidden) } else { self }
    }
}
#endif

#if os(macOS)
/** Designs: a visible way back to the inbox whenever a pass fills the view (narrow windows open passes full width). */
struct DesignsBack: View {
    @EnvironmentObject var station: Station
    @ObservedObject var page: PlacePage
    var body: some View {
        if station.place == .picks && !page.atRoot {
            Button { page.back() } label: { Label("Queue", systemImage: "chevron.backward") }
                .labelStyle(.titleAndIcon)
                .help("Back to the Designs inbox (Esc or ⌘[)")
        }
    }
}

/** Escape and ⌘[: back inside Designs; from the inbox, Esc goes to Command; on Command in full screen, Esc leaves it. */
enum Escape {
    @MainActor static func back(_ station: Station) {
        let pages = Pages.shared
        if station.place == .picks {
            if !pages.page(.picks, station).back() { station.place = .command }
        } else if station.place == .browser {
            if station.browser.bar != nil { station.browser.bar = nil }
            else if let t = station.browser.active, t.reader { station.browser.toggleReader(t) }
            else if let t = station.browser.active, t.web.canGoBack { t.web.goBack() }
        } else if station.place == .agents {
            station.place = .command
        } else if !pages.page(station.place, station).back(), let w = NSApp.keyWindow, w.styleMask.contains(.fullScreen) {
            w.toggleFullScreen(nil)
        }
    }
}
#endif
