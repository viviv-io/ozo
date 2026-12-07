// starfield's look: a live background shader in the viviv spectrum behind liquid-glass panels, tuned in the Look
// panel and kept as presets. Reduce Motion stills the shader, Reduce Transparency makes the panels solid, and
// Performance mode turns the shader off (and tells the pages, as maia-ui's data-performance).
import SwiftUI

enum ShaderKind: String, Codable, CaseIterable, Identifiable {
    case film, aurora, caustics, drift, gravity
    var id: String { rawValue }
    var title: String { switch self { case .film: "Thin film"; case .aurora: "Aurora"; case .caustics: "Caustics"; case .drift: "Calm"; case .gravity: "Gravity" } }
}

struct Look: Codable, Equatable {
    var shader: ShaderKind = .film
    var speed: Double = 0.6       // 0…2
    var intensity: Double = 0.7   // 0…1
    var hue: Double = 0           // 0…1
    var blur: Double = 22         // px, the pages' glass
    var tint: Double = 0.55       // 0.35…0.95: how dark the glass is (kept ≥ 0.35 for AA text)
    var frost: Double = 0.25      // grain on the glass
    var edge: Double = 0.35       // the glass's top highlight
    var radius: Double = 18       // px
    // The starfield's motion and its gravity: iris bodies that orbit, spiral in, meld, and throw out stars and quasars.
    var movement: Double = 1      // 0…2: drift, parallax, twinkle and shooting stars
    var bodies: Double = 2        // 1…3 iris bodies per cycle
    var gravity: Double = 1       // 0.2…2: how hard they pull (and how bent the starlight is)
    var mergeRate: Double = 1     // 0…2: how fast orbits decay into a merge (0: they orbit for ever)
    var emission: Double = 0.6    // 0…1: new stars thrown out of each body
    var quasars: Double = 0.4     // 0…1: how often a body flares into a quasar
    var ripple: Double = 0.7      // 0…1: iris rings running out of the wormholes, bending the stars
    var comets: Double = 0.5      // 0…1: how often a comet crosses
    var haze: Double = 0.7        // 0…1: the comets' acid-trip haze

    init(shader: ShaderKind = .film, speed: Double = 0.6, intensity: Double = 0.7, hue: Double = 0, blur: Double = 22, tint: Double = 0.55, frost: Double = 0.25, edge: Double = 0.35, radius: Double = 18, movement: Double = 1, bodies: Double = 2, gravity: Double = 1, mergeRate: Double = 1, emission: Double = 0.6, quasars: Double = 0.4, ripple: Double = 0.7, comets: Double = 0.5, haze: Double = 0.7) {
        self.shader = shader; self.speed = speed; self.intensity = intensity; self.hue = hue; self.blur = blur; self.tint = tint; self.frost = frost; self.edge = edge; self.radius = radius
        self.movement = movement; self.bodies = bodies; self.gravity = gravity; self.mergeRate = mergeRate; self.emission = emission; self.quasars = quasars; self.ripple = ripple; self.comets = comets; self.haze = haze
    }
    /** Looks saved before a field existed still load, with that field's default. */
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self); let x = Look()
        func v(_ k: CodingKeys, _ def: Double) -> Double { (try? c.decodeIfPresent(Double.self, forKey: k)) ?? nil ?? def }
        self.init(shader: (try? c.decodeIfPresent(ShaderKind.self, forKey: .shader)) ?? nil ?? x.shader, speed: v(.speed, x.speed), intensity: v(.intensity, x.intensity), hue: v(.hue, x.hue), blur: v(.blur, x.blur), tint: v(.tint, x.tint), frost: v(.frost, x.frost), edge: v(.edge, x.edge), radius: v(.radius, x.radius), movement: v(.movement, x.movement), bodies: v(.bodies, x.bodies), gravity: v(.gravity, x.gravity), mergeRate: v(.mergeRate, x.mergeRate), emission: v(.emission, x.emission), quasars: v(.quasars, x.quasars), ripple: v(.ripple, x.ripple), comets: v(.comets, x.comets), haze: v(.haze, x.haze))
    }

    /** E (Gravity) is the default; D (Calm) is the star drift the owner loved, kept exactly as it was. */
    static let defaultID = "E"
    static var standard: Look { presets.first { $0.id == defaultID }!.look }
    static let presets: [(id: String, name: String, look: Look)] = [
        ("A", "Thin film", Look(shader: .film, speed: 0.6, intensity: 0.75, hue: 0, blur: 24, tint: 0.5, frost: 0.2, edge: 0.4, radius: 18)),
        ("B", "Aurora", Look(shader: .aurora, speed: 0.5, intensity: 0.8, hue: 0.05, blur: 30, tint: 0.55, frost: 0.3, edge: 0.3, radius: 22)),
        ("C", "Caustics", Look(shader: .caustics, speed: 0.4, intensity: 0.6, hue: 0.6, blur: 18, tint: 0.6, frost: 0.15, edge: 0.5, radius: 14)),
        ("D", "Calm", Look(shader: .drift, speed: 0.3, intensity: 0.9, hue: 0.2, blur: 14, tint: 0.65, frost: 0.35, edge: 0.25, radius: 20)),
        ("E", "Gravity", Look(shader: .gravity, speed: 0.5, intensity: 0.9, hue: 0.2, blur: 14, tint: 0.65, frost: 0.35, edge: 0.25, radius: 20, movement: 1, bodies: 2, gravity: 1, mergeRate: 1, emission: 0.6, quasars: 0.4)),
    ]

    /** CSS that the pages' maia-ui glass reads: blur, tint, grain, edge and radius. Text stays on a tint ≥ 0.35. */
    func css(solid: Bool, performance: Bool) -> String {
        let t = solid ? 0.96 : max(0.35, min(0.95, tint))
        let b = solid ? 0 : Int(blur)
        let grain = solid ? 0 : frost * 0.18
        return """
        :root{--glass:rgba(10,10,18,\(String(format: "%.2f", t)));--glass-strong:rgba(8,8,14,\(String(format: "%.2f", min(0.98, t + 0.15))));--blur-glass:blur(\(b)px) saturate(\(solid ? 1 : 1.5));--radius-card:\(Int(radius))px;}
        html,body{background:transparent!important}
        .glass-card,.card{box-shadow:inset 0 1px 0 rgba(255,255,255,\(String(format: "%.2f", solid ? 0.06 : edge * 0.35))),0 10px 30px rgba(0,0,0,.25);position:relative}
        .glass-card::after,.card::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;opacity:\(String(format: "%.3f", grain));background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='120' height='120' filter='url(%23n)'/></svg>")}
        """
    }
}

@MainActor
final class LookStore: ObservableObject {
    static let shared = LookStore()
    @AppStorage("look.current") private var currentRaw: String = ""
    @AppStorage("look.saved") private var savedRaw: String = ""
    @AppStorage("look.performance") var performance: Bool = false { didSet { objectWillChange.send() } }
    @Published var look: Look { didSet { currentRaw = (try? String(data: JSONEncoder().encode(look), encoding: .utf8) ?? "") ?? "" } }
    @Published var saved: [String: Look] = [:]

    init() {
        let raw = UserDefaults.standard.string(forKey: "look.current") ?? ""
        look = (raw.data(using: .utf8)).flatMap { try? JSONDecoder().decode(Look.self, from: $0) } ?? Look.standard
        // Once: move to the new default (Gravity). Calm stays one tap away in the Look panel.
        if UserDefaults.standard.integer(forKey: "look.defaultVersion") < 2 { UserDefaults.standard.set(2, forKey: "look.defaultVersion"); look = Look.standard }
        let s = UserDefaults.standard.string(forKey: "look.saved") ?? ""
        saved = (s.data(using: .utf8)).flatMap { try? JSONDecoder().decode([String: Look].self, from: $0) } ?? [:]
        // Debug and screenshots: `-look A` (a preset) on the command line.
        if let i = CommandLine.arguments.firstIndex(of: "-look"), i + 1 < CommandLine.arguments.count, let p = Look.presets.first(where: { $0.id == CommandLine.arguments[i + 1] }) { look = p.look }
    }
    func save(_ name: String) {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines); guard !n.isEmpty else { return }
        saved[n] = look
        savedRaw = (try? String(data: JSONEncoder().encode(saved), encoding: .utf8) ?? "") ?? ""
    }
    func remove(_ name: String) { saved[name] = nil; savedRaw = (try? String(data: JSONEncoder().encode(saved), encoding: .utf8) ?? "") ?? "" }
}

/** The live background: the chosen shader at ≤ 30 fps, paused when hidden or in the background, still under Reduce
 *  Motion, off in Performance mode (the plain ground). */
struct ShaderBackground: View {
    let look: Look
    var performance = false
    var fixedTime: Double? = nil
    /** Covered by a page that draws its own sky (the Command center's iris sky): paused, plain ground. */
    var hidden = false
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.scenePhase) private var phase
    @State private var sim = GravitySim()
    private static let start = Date()

    var body: some View {
        if performance || hidden { ground } else {
            TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: still || phase != .active || fixedTime != nil)) { ctx in
                let t = fixedTime ?? (still ? 12 : ctx.date.timeIntervalSince(Self.start) * look.speed)
                let state = look.shader == .gravity ? sim.step(to: t, look: look) : []
                GeometryReader { g in
                    Rectangle().fill(.black).colorEffect(shader(size: g.size, t: t, state: state))
                }
            }
        }
    }
    private var ground: some View { Color(red: 0.020, green: 0.020, blue: 0.039) }
    private func shader(size: CGSize, t: Double, state: [Float]) -> Shader {
        let args: [Shader.Argument] = [.float2(size), .float(t), .float(look.intensity), .float(look.hue)]
        switch look.shader {
        case .film: return ShaderLibrary.film(args[0], args[1], args[2], args[3])
        case .aurora: return ShaderLibrary.aurora(args[0], args[1], args[2], args[3])
        case .caustics: return ShaderLibrary.caustics(args[0], args[1], args[2], args[3])
        case .drift: return ShaderLibrary.drift(args[0], args[1], args[2], args[3])
        case .gravity:
            // Reduce Motion (a still frame) calms the ripple and turns the comets off.
            return ShaderLibrary.gravity(args[0], args[1], args[2], args[3], .floatArray(state), .float(look.movement), .float(look.emission), .float(still ? look.ripple * 0.3 : look.ripple), .float(still ? 0 : look.comets), .float(look.haze))
        }
    }
}

/** A small gravity sim on the CPU (a few bodies, so it costs nothing): iris bodies orbit, drag makes them spiral in,
 *  they meld with a flare, quasars come and go, and after a merge a new pair forms, so the cycle never ends.
 *  Space: the view's shorter side is 1, centre at 0. Time: the shader's clock (speed-scaled), so pausing pauses it. */
final class GravitySim {
    struct Body { var p: SIMD2<Double>; var v: SIMD2<Double>; var m: Double; var alpha = 0.0; var fading = false; var qt = 0.0; var qa = 0.0 }
    private var bodies: [Body] = []
    private var flare = (p: SIMD2<Double>(0, 0), a: 0.0)
    private var last: Double?
    private var nextPair = 0.0
    private var clock = 0.0
    static let maxBodies = 4

    func step(to t: Double, look: Look) -> [Float] {
        let dt = min(0.1, max(0, t - (last ?? t))); last = t
        // Small sub-steps keep close passes stable.
        let n = max(1, Int((dt / 0.02).rounded(.up)))
        for _ in 0..<n { advance(dt / Double(n), look) }
        return pack()
    }
    private func radius(_ m: Double) -> Double { 0.05 * m.squareRoot() }
    private func spawn(_ look: Look) {
        let k = Int(look.bodies.rounded()).clamped(1, 3)
        let g = 0.02 * look.gravity
        let c = SIMD2(Double.random(in: -0.12...0.12), Double.random(in: -0.08...0.08))
        let a = Double.random(in: 0..<(2 * .pi))
        let e = SIMD2(cos(a), sin(a)), perp = SIMD2(-sin(a), cos(a))
        if k == 1 { bodies.append(Body(p: c, v: .zero, m: 1.4)); return }
        let r = 0.22, v = (g * 1 * r).squareRoot() / (2 * r)
        bodies.append(Body(p: c + e * r, v: perp * v, m: 1))
        bodies.append(Body(p: c - e * r, v: -perp * v, m: 1))
        if k == 3 {
            let R = 0.46, w = (g * 2.6 / R).squareRoot() * 0.9
            bodies.append(Body(p: c + perp * R, v: -e * w, m: 0.6))
        }
    }
    private func advance(_ dt: Double, _ look: Look) {
        clock += dt
        let alive = bodies.filter { !$0.fading }.count
        if alive == 0 || (alive == 1 && look.bodies >= 1.5 && clock >= nextPair) {
            for i in bodies.indices { bodies[i].fading = true }
            spawn(look)
        }
        let g = 0.02 * look.gravity
        var acc = [SIMD2<Double>](repeating: .zero, count: bodies.count)
        for i in bodies.indices {
            acc[i] -= bodies[i].p * 0.015                          // a soft pull to the middle keeps them on screen
            for j in bodies.indices where j != i {
                let d = bodies[j].p - bodies[i].p
                let r2 = (d * d).sum() + 0.002
                acc[i] += d * (g * bodies[j].m / (r2 * r2.squareRoot()))
            }
        }
        let drag = 1 - min(0.5, look.mergeRate * 0.05 * dt)
        for i in bodies.indices {
            bodies[i].v = (bodies[i].v + acc[i] * dt) * drag
            bodies[i].p += bodies[i].v * dt
            bodies[i].alpha = bodies[i].fading ? bodies[i].alpha - dt * 0.15 : min(1, bodies[i].alpha + dt * 0.25)
            // Quasars: now and then a body lights two thin opposite jets for a few seconds.
            if bodies[i].qt > 0 { bodies[i].qt -= dt }
            else if Double.random(in: 0..<1) < look.quasars * 0.04 * dt { bodies[i].qt = 6; bodies[i].qa = .random(in: 0 ..< Double.pi) }
        }
        bodies.removeAll { $0.fading && $0.alpha <= 0 }
        // Meld: two bodies that touch become one, momentum kept, with a soft flare where they met.
        var i = 0
        while i < bodies.count {
            var j = i + 1
            while j < bodies.count {
                let a = bodies[i], b = bodies[j]
                let d = ((a.p - b.p) * (a.p - b.p)).sum().squareRoot()
                if !a.fading && !b.fading && d < 0.55 * (radius(a.m) + radius(b.m)) {
                    let m = a.m + b.m
                    bodies[i] = Body(p: (a.p * a.m + b.p * b.m) / m, v: (a.v * a.m + b.v * b.m) / m, m: m, alpha: max(a.alpha, b.alpha), qt: max(a.qt, b.qt), qa: a.qa)
                    bodies.remove(at: j)
                    flare = (bodies[i].p, 1)
                    if bodies.filter({ !$0.fading }).count == 1 { nextPair = clock + 14 / max(0.25, look.mergeRate) }
                } else { j += 1 }
            }
            i += 1
        }
        flare.a *= exp(-dt * 0.7)
    }
    /** [count, flare x, y, amount, then per body: x, y, radius, alpha, quasar 0…1, jet angle]. */
    private func pack() -> [Float] {
        var out: [Float] = [Float(min(bodies.count, Self.maxBodies)), Float(flare.p.x), Float(flare.p.y), Float(flare.a)]
        for b in bodies.prefix(Self.maxBodies) {
            let q = b.qt > 0 ? sin(.pi * (1 - b.qt / 6)) : 0
            out += [Float(b.p.x), Float(b.p.y), Float(radius(b.m)), Float(b.alpha), Float(q), Float(b.qa)]
        }
        while out.count < 4 + 6 * Self.maxBodies { out.append(0) }
        return out
    }
}
extension Int { func clamped(_ a: Int, _ b: Int) -> Int { Swift.min(b, Swift.max(a, self)) } }

/** Liquid glass where the OS has it, frosted material before that, solid dark under Reduce Transparency. */
struct GlassPanel: ViewModifier {
    var radius: CGFloat = 16
    @Environment(\.accessibilityReduceTransparency) private var solid
    func body(content: Content) -> some View {
        if solid {
            content.background(RoundedRectangle(cornerRadius: radius).fill(Color(red: 0.05, green: 0.05, blue: 0.08)))
        } else if #available(macOS 26, iOS 26, *) {
            content.glassEffect(.regular.tint(Color(red: 0.02, green: 0.02, blue: 0.05).opacity(0.35)), in: RoundedRectangle(cornerRadius: radius))
        } else {
            content.background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: radius))
        }
    }
}
extension View { func glassPanel(_ r: CGFloat = 16) -> some View { modifier(GlassPanel(radius: r)) } }

/** The Look panel: shader, motion and glass, live; presets to start from and to save. */
struct LookPanel: View {
    @ObservedObject var store = LookStore.shared
    @State private var name = ""
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack { Text("Look").font(.title2.weight(.semibold)); Spacer(); Button("Done") { dismiss() }.frame(minHeight: 44) }
                Text("Starting points").font(.headline)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 12)], spacing: 12) {
                    ForEach(Look.presets, id: \.id) { p in
                        Button { store.look = p.look } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                ShaderBackground(look: p.look, fixedTime: 20).frame(height: 84).clipShape(RoundedRectangle(cornerRadius: 12))
                                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(store.look == p.look ? ecto : .white.opacity(0.1), lineWidth: store.look == p.look ? 2 : 1))
                                Text("\(p.id) · \(p.name)").font(.callout)
                            }
                        }.buttonStyle(.plain).accessibilityLabel("Preset \(p.id), \(p.name)").accessibilityAddTraits(store.look == p.look ? .isSelected : [])
                    }
                }
                Picker("Shader", selection: $store.look.shader) { ForEach(ShaderKind.allCases) { Text($0.title).tag($0) } }.pickerStyle(.segmented)
                Group {
                    slider("Speed", $store.look.speed, 0...2)
                    slider("Intensity", $store.look.intensity, 0...1)
                    slider("Hue shift", $store.look.hue, 0...1)
                    slider("Glass blur", $store.look.blur, 0...48)
                    slider("Tint (darker keeps text readable)", $store.look.tint, 0.35...0.95)
                    slider("Frost and grain", $store.look.frost, 0...1)
                    slider("Edge highlight", $store.look.edge, 0...1)
                    slider("Corner radius", $store.look.radius, 6...32)
                }
                if store.look.shader == .gravity || store.look.shader == .drift {
                    Text("Starfield").font(.headline)
                    slider("Movement (drift, twinkle, shooting stars)", $store.look.movement, 0...2)
                }
                if store.look.shader == .gravity {
                    slider("Bodies", $store.look.bodies, 1...3, step: 1)
                    slider("Gravity", $store.look.gravity, 0.2...2)
                    slider("Merge rate", $store.look.mergeRate, 0...2)
                    slider("Star emission", $store.look.emission, 0...1)
                    slider("Quasars", $store.look.quasars, 0...1)
                    slider("Ripple", $store.look.ripple, 0...1)
                    slider("Comets", $store.look.comets, 0...1)
                    slider("Comet haze", $store.look.haze, 0...1)
                }
                Toggle("Performance mode (shader off)", isOn: $store.performance).frame(minHeight: 44)
                #if os(iOS)
                Divider()
                NudgeSettings()
                #endif
                Text("Reduce Motion holds the shader still; Reduce Transparency makes the panels solid.").font(.footnote).foregroundStyle(.secondary)
                Divider()
                Text("Saved looks").font(.headline)
                HStack { TextField("Name this look", text: $name).textFieldStyle(.roundedBorder); Button("Save") { store.save(name); name = "" }.disabled(name.isEmpty).frame(minHeight: 44) }
                ForEach(store.saved.keys.sorted(), id: \.self) { k in
                    HStack { Button(k) { store.look = store.saved[k]! }.frame(minHeight: 44); Spacer(); Button("Remove", role: .destructive) { store.remove(k) }.frame(minHeight: 44).accessibilityLabel("Remove \(k)") }
                }
            }.padding(24)
        }
        .frame(minWidth: 360, idealWidth: 420)
        .preferredColorScheme(.dark)
    }
    @ViewBuilder private func slider(_ label: String, _ v: Binding<Double>, _ r: ClosedRange<Double>, step: Double? = nil) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack { Text(label).font(.callout); Spacer(); Text(String(format: r.upperBound > 3 || step != nil ? "%.0f" : "%.2f", v.wrappedValue)).font(.callout.monospacedDigit()).foregroundStyle(.secondary) }
            if let step { Slider(value: v, in: r, step: step).accessibilityLabel(label) } else { Slider(value: v, in: r).accessibilityLabel(label) }
        }
    }
}
