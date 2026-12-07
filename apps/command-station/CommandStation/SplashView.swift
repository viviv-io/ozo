// The starfield splash (SplashLogic.swift has the timelines): a SwiftUI Canvas over the app while it opens and when you
// come back to it, so the screen is never black. A vapour spiral condenses onto the viviv mark, the stars build to
// hyper speed, and the app resolves out of it. Coming back plays the quick resume (under 400 ms, the mark and the
// hyper star field already up). Reduce Motion: one still frame and a short fade. One ink on the ground, no colour.
import SwiftUI

private let ink = Color(red: 236 / 255, green: 236 / 255, blue: 230 / 255)

/** Where the splash is in its life; the root view owns one and shows `SplashOverlay` while `visible`. */
@MainActor final class SplashModel: ObservableObject {
    enum Kind { case boot, resume }
    @Published private(set) var kind: Kind? = .boot
    private(set) var started = Date()
    private(set) var resolveAt: Double?
    private var hiddenAt: Date?
    var ready = false

    var visible: Bool { kind != nil }
    func elapsed(_ now: Date = Date()) -> Double { now.timeIntervalSince(started) }

    /** The app has rendered its first screen. */
    func appReady() { ready = true }
    func tick(_ now: Date) {
        guard kind == .boot else { return }
        resolveAt = SplashLogic.resolveStart(ready: ready, c: elapsed(now), current: resolveAt)
    }
    func finish() { kind = nil }

    func scenePhase(_ phase: ScenePhase) {
        switch phase {
        case .inactive: break // switching apps or windows for a moment is not a return
        case .background: if hiddenAt == nil { hiddenAt = Date() }
        case .active:
            defer { hiddenAt = nil }
            guard let at = hiddenAt else { return }
            if SplashLogic.shouldResume(away: Date().timeIntervalSince(at), booting: kind == .boot) {
                started = Date(); kind = .resume
            }
        @unknown default: break
        }
    }
}

struct SplashOverlay: View {
    @ObservedObject var model: SplashModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var fade = 1.0

    var body: some View {
        Group {
            if let kind = model.kind {
                if reduceMotion { still(kind) } else { live(kind) }
            }
        }
        .allowsHitTesting(model.kind == .boot)
        .accessibilityHidden(model.kind != .boot)
        .accessibilityLabel("starfield is loading")
    }

    private func still(_ kind: SplashModel.Kind) -> some View {
        Canvas { g, size in SplashDraw.draw(&g, size, SplashLogic.still) }
            .background(Star.ground).ignoresSafeArea()
            .opacity(fade)
            .task {
                // Boot: hold the frame until the app is up (at least 0.4 s), then a short fade. Resume: gone at once.
                try? await Task.sleep(for: .milliseconds(kind == .resume ? 60 : 400))
                while kind == .boot && !model.ready { try? await Task.sleep(for: .milliseconds(50)) }
                withAnimation(.easeOut(duration: 0.2)) { fade = 0 }
                try? await Task.sleep(for: .milliseconds(220))
                model.finish(); fade = 1
            }
    }

    private func live(_ kind: SplashModel.Kind) -> some View {
        TimelineView(.animation) { tl in
            let now = tl.date
            let c = model.elapsed(now)
            let frame = kind == .resume ? SplashLogic.resume(c * 1000) : SplashLogic.boot(c, resolveAt: model.resolveAt)
            // The fade over the last part of the hand-over.
            let alpha = 1 - max(0, (frame.p - (kind == .resume ? 0.35 : 0.45)) / (kind == .resume ? 0.65 : 0.55))
            Canvas { g, size in SplashDraw.draw(&g, size, frame) }
                .background(Star.ground).ignoresSafeArea()
                .opacity(alpha)
        }
        .task {
            // The clock for the model: when the hand-over may start, and when the splash is done.
            while !Task.isCancelled {
                model.tick(Date())
                let c = model.elapsed()
                let over = kind == .resume ? c * 1000 >= SplashTime.resumeMs : (model.resolveAt.map { c - $0 >= SplashTime.resolve } ?? false)
                if over { model.finish(); return }
                try? await Task.sleep(for: .milliseconds(16))
            }
        }
        .id("\(kind)-\(model.started.timeIntervalSince1970)")
    }
}

enum SplashDraw {
    static func draw(_ g: inout GraphicsContext, _ size: CGSize, _ f: SplashFrame) {
        let w = Double(size.width), h = Double(size.height)
        let full = min(w * 0.5 / 36, h * 0.26 / 30)
        let cx = w / 2, cy = h * 0.44, sc = full
        // The resume and the still are the plain warp (no spiral): the formed mark and a hyper star field.
        let plain = f.resume || f.still
        let spiral = SplashTime.spiral, t0 = spiral * 0.85
        let ramp = plain ? 1 : splashSmooth(t0, t0 + SplashTime.ramp, f.t)
        let phase: Double, warp: Double
        if plain {
            let pivot = f.resume ? 4 + 0.7 + 0.35 : 0
            phase = f.still ? 1.3 : f.t * (1 - f.p) + pivot * f.p
            warp = f.still ? 0.8 : splashSmooth(0, 0.9, f.form) * (1 - f.p) * 0.9 + 0.1 * (1 - f.p)
        } else {
            let pivot = SplashLogic.warpPhase(f.at) + 0.5 // where the stars come to rest, a little past where the hand-over began
            phase = SplashLogic.warpPhase(f.t) * (1 - f.p) + pivot * f.p
            warp = (0.1 + ramp * 1.3 * SplashTime.hyper / 2) * (1 - f.p)
        }
        stars(&g, w, h, f, phase: phase, warp: warp, ramp: ramp, plain: plain)
        var done = 1.0
        if !plain {
            done = splashSmooth(spiral * 0.75, spiral * 1.02, f.t)
            vapour(&g, w, h, cx, cy, sc, f, done: done)
        }
        // halo so the mark reads over the stars, then the mark
        let halo = max(30, 42 * sc) * (1 - f.p) * done
        if halo > 1 {
            let r = CGRect(x: cx - halo, y: cy - halo, width: halo * 2, height: halo * 2)
            g.fill(Path(ellipseIn: r), with: .radialGradient(Gradient(stops: [.init(color: Star.ground.opacity(0.92), location: 0), .init(color: Star.ground.opacity(0.7), location: 0.6), .init(color: Star.ground.opacity(0), location: 1)]), center: CGPoint(x: cx, y: cy), startRadius: 0, endRadius: halo))
        }
        mark(&g, cx, cy, sc, a: done, drawn: plain ? splashEaseOut(f.form * 1.2) : 1, dots: plain ? splashClamp(f.form * 1.3 - 0.35) : done, glow: f.still ? 0.8 : 0.6 + 0.4 * sin(f.t * 3) * ramp)
    }

    private static func stars(_ g: inout GraphicsContext, _ w: Double, _ h: Double, _ f: SplashFrame, phase: Double, warp: Double, ramp: Double, plain: Bool) {
        let R = hypot(w, h) * 0.55, ox = w / 2, oy = h * 0.44
        let n = Int(splashClamp(w * h / 260, 90, Double(SplashLogic.stars.count)))
        let fadeUp = plain ? 1 : splashSmooth(SplashTime.spiral * 0.4, SplashTime.spiral * 1.1, f.t)
        for i in 0..<n {
            let s = SplashLogic.stars[i]
            let u = (s.u + phase * s.v).truncatingRemainder(dividingBy: 1)
            let k = pow(u, 2.2), k2 = pow(max(0, u - 0.05 * warp * (0.4 + u)), 2.2)
            var p = Path()
            p.move(to: CGPoint(x: ox + cos(s.th) * k2 * R, y: oy + sin(s.th) * k2 * R))
            p.addLine(to: CGPoint(x: ox + cos(s.th) * k * R + 0.01, y: oy + sin(s.th) * k * R))
            let al = splashClamp(u * 1.6) * (0.35 + 0.65 * s.b) * splashLerp(1, 0.55, f.p) * fadeUp
            g.stroke(p, with: .color(ink.opacity(al)), style: StrokeStyle(lineWidth: (0.6 + k * 1.6 * (0.6 + s.b)) * (plain ? 1 : 0.7 + 0.5 * ramp), lineCap: .round))
        }
    }

    /** The vapour: motes far out spiral in and condense onto the mark. */
    private static func vapour(_ g: inout GraphicsContext, _ w: Double, _ h: Double, _ cx: Double, _ cy: Double, _ sc: Double, _ f: SplashFrame, done: Double) {
        if done >= 1 { return }
        let dur = SplashTime.spiral, reach = hypot(w, h) * 0.5 / sc
        let m = Int(splashClamp(w * h / 140, 140, Double(SplashLogic.motes.count)))
        for i in 0..<m {
            let d = SplashLogic.motes[i]
            let q = splashEaseInOut((f.t - d.dl * dur * 0.35) / (dur * 0.65))
            if q <= 0 { continue }
            let r0 = reach * d.rr, rt = hypot(d.tx, d.ty), thT = atan2(d.ty, d.tx)
            let spin = SplashTime.turns * 2 * .pi * pow(1 - q, 1.25)
            let r = splashLerp(r0, rt, q), th = thT + spin
            let x = cx + cos(th) * r * sc, y = cy + sin(th) * r * sc
            let far = 1 - q
            let size = max(0.5, (0.55 + far * 2.4 * d.sz) * 2.2 * (sc / 8) / 1.5)
            g.fill(Path(ellipseIn: CGRect(x: x - size, y: y - size, width: size * 2, height: size * 2)), with: .color(ink.opacity((0.3 + 0.7 * q * q) * (1 - done))))
            if far > 0.05 {
                let s2 = th - (0.1 + 0.28 * far), r2 = r + (r0 - rt) * 0.04
                var p = Path(); p.move(to: CGPoint(x: x, y: y)); p.addLine(to: CGPoint(x: cx + cos(s2) * r2 * sc, y: cy + sin(s2) * r2 * sc))
                g.stroke(p, with: .color(ink.opacity(0.22 * far * (1 - done))), lineWidth: 1.2)
            }
        }
    }

    private static func mark(_ g: inout GraphicsContext, _ cx: Double, _ cy: Double, _ sc: Double, a: Double, drawn: Double, dots: Double, glow: Double) {
        if a <= 0 { return }
        let pt = { (p: (Double, Double)) in CGPoint(x: cx + (p.0 - SplashMark.center.0) * sc, y: cy + (p.1 - SplashMark.center.1) * sc) }
        var zig = Path()
        zig.move(to: pt(SplashMark.zig[0]))
        for p in SplashMark.zig.dropFirst() { zig.addLine(to: pt(p)) }
        g.stroke(zig.trimmedPath(from: 0, to: splashClamp(drawn)), with: .color(ink.opacity(a)), style: StrokeStyle(lineWidth: 4.4 * sc, lineCap: .round, lineJoin: .round))
        for (i, d) in SplashMark.dots.enumerated() {
            let k = splashEaseOut(dots * 1.4 - Double(i) * 0.3)
            if k <= 0 { continue }
            let c = pt((d.0, d.1 - (1 - k) * 8))
            if glow > 0 {
                let gr = 11 * k * sc
                g.fill(Path(ellipseIn: CGRect(x: c.x - gr, y: c.y - gr, width: gr * 2, height: gr * 2)), with: .radialGradient(Gradient(colors: [ink.opacity(0.5 * glow * a), ink.opacity(0)]), center: c, startRadius: 0, endRadius: gr))
            }
            let r = 3.3 * sc
            g.fill(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)), with: .color(ink.opacity(a * k)))
        }
    }
}
