// The starfield splash's plain logic (no UI, so tools/test-logic.sh compiles it alone): the timelines, the seeded star
// and mote data, and the warp's phase. An assembling vapour spiral plays first (motes far out spiral in and condense
// onto the viviv mark), then the stars build to hyper speed; the app resolves out of it. Coming back to the app is a
// quick RESUME (the formed mark and a hyper star field are up from the first frame, gone in resumeMs, under 400 ms),
// and Reduce Motion gets one still frame. One ink on the ground, every tone an alpha of it: no colour.
import Foundation

enum SplashTime {
    /** The vapour spiral takes this long (seconds), then the stars take `ramp` to reach hyper speed. */
    static let spiral = 0.8
    static let ramp = 0.6
    static let hyper = 2.4
    static let turns = 1.2
    /** A boot loops at least this long (a fast load still shows the intro), then resolves in `resolve`. */
    static let minLoad = 1.4
    static let resolve = 0.55
    /** The quick hand-over for coming back to the app, in milliseconds (must stay under 400). */
    static let resumeMs = 360.0
    /** A background of at least this long (seconds) gets the resume splash. */
    static let resumeAfter = 1.5
    static let stillT = 1.3
}

struct SplashFrame: Equatable {
    /** Seconds on the loading clock. */
    var t: Double
    /** 0..1: how far the mark has formed (a resume starts at 1). */
    var form: Double
    /** 0..1: the hand-over to the app. */
    var p: Double
    /** Seconds on the clock when the hand-over began (the warp freezes its phase from there). */
    var at: Double = 0
    var resume = false
    var still = false
}

func splashClamp(_ x: Double, _ a: Double = 0, _ b: Double = 1) -> Double { min(b, max(a, x)) }
func splashSmooth(_ a: Double, _ b: Double, _ x: Double) -> Double { let t = splashClamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
func splashEaseOut(_ x: Double) -> Double { 1 - pow(1 - splashClamp(x), 3) }
func splashEaseInOut(_ x: Double) -> Double { let t = splashClamp(x); return t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2 }
func splashLerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

enum SplashLogic {
    /** A boot `c` seconds in; `resolveAt` is when the hand-over starts (nil while still loading). */
    static func boot(_ c: Double, resolveAt: Double?) -> SplashFrame {
        let p = resolveAt.map { splashEaseInOut((c - $0) / SplashTime.resolve) } ?? 0
        return SplashFrame(t: c, form: splashClamp(c / 1.0), p: p, at: resolveAt ?? c)
    }
    /** A resume `ms` milliseconds in: formed already, the hand-over over resumeMs. */
    static func resume(_ ms: Double) -> SplashFrame {
        SplashFrame(t: 4 + ms / 1000, form: 1, p: splashEaseInOut(ms / SplashTime.resumeMs), resume: true)
    }
    static let still = SplashFrame(t: SplashTime.stillT, form: 1, p: 0, still: true)

    /** When a boot should start resolving: once the app is up and the intro has played. */
    static func resolveStart(ready: Bool, c: Double, current: Double?) -> Double? {
        if let current { return current }
        return ready && c >= SplashTime.minLoad ? c : nil
    }
    /** Whether coming back after `away` seconds in the background should play the resume. */
    static func shouldResume(away: Double, booting: Bool) -> Bool { !booting && away >= SplashTime.resumeAfter }

    /** The warp's travel (in star-field turns) at time t: slow while the spiral plays, then up to hyper speed. */
    static func warpPhase(_ t: Double, t0: Double = SplashTime.spiral * 0.85, ramp: Double = SplashTime.ramp, hyper: Double = SplashTime.hyper) -> Double {
        let x = (t - t0) / ramp, v0 = 0.12
        let extra = x <= 0 ? 0 : x < 1 ? hyper * ramp * (pow(x, 3) - pow(x, 4) / 2) : hyper * ramp * 0.5 + hyper * (t - t0 - ramp)
        return v0 * t + extra
    }
}

/** The seeded generator the web passes use (mulberry32), so a star field is the same on every launch. */
struct SplashRNG {
    private var a: UInt32
    init(_ seed: UInt32) { a = seed }
    mutating func next() -> Double {
        a = a &+ 0x6d2b79f5
        var t = a
        t = (t ^ (t >> 15)) &* (t | 1)
        t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
        return Double(t ^ (t >> 14)) / 4294967296
    }
}

struct SplashStar { let th: Double, u: Double, v: Double, b: Double }
struct SplashMote { let tx: Double, ty: Double, th: Double, rr: Double, dl: Double, sz: Double }

/** The viviv mark's shapes in its 48 × 48 tile: one zigzag stroke and two dots. */
enum SplashMark {
    static let zig: [(Double, Double)] = [(6, 18), (12, 37), (18, 18), (24, 37), (30, 18), (36, 37), (42, 18)]
    static let dots: [(Double, Double)] = [(18, 10), (30, 10)]
    static let center = (24.0, 23.0)
}

extension SplashLogic {
    static let stars: [SplashStar] = {
        var r = SplashRNG(0x5f1d)
        return (0..<260).map { _ in SplashStar(th: r.next() * 2 * .pi, u: r.next(), v: 0.18 + r.next() * 0.22, b: r.next()) }
    }()
    static let motes: [SplashMote] = {
        var r = SplashRNG(0x5a17)
        let z = SplashMark.zig
        let lens = (1..<z.count).map { hypot(z[$0].0 - z[$0 - 1].0, z[$0].1 - z[$0 - 1].1) }
        let total = lens.reduce(0, +)
        return (0..<280).map { i in
            var tx: Double, ty: Double
            if i < 22 {
                let d = SplashMark.dots[i % 2]
                tx = d.0 + (r.next() - 0.5) * 4; ty = d.1 + (r.next() - 0.5) * 4
            } else {
                var d = r.next() * total, k = 0
                while k < lens.count - 1 && d > lens[k] { d -= lens[k]; k += 1 }
                let q = d / lens[k]
                tx = splashLerp(z[k].0, z[k + 1].0, q) + (r.next() - 0.5) * 3.2
                ty = splashLerp(z[k].1, z[k + 1].1, q) + (r.next() - 0.5) * 3.2
            }
            return SplashMote(tx: tx - SplashMark.center.0, ty: ty - SplashMark.center.1, th: r.next() * 2 * .pi, rr: 0.55 + r.next() * 0.55, dl: r.next(), sz: 0.6 + r.next())
        }
    }()
}
