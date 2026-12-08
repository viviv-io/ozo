// starfield widgets: look C, Ring Dials (the owner's pick, 7 Dec 2026, design pass starfield-ios-widgets).
// Near-black faces; the main number sits beside a ring that fills with its value around a hub glyph. Command Center
// in ecto, Stream Center in pink, red when something needs the owner, amber when the Mac is not reachable (last values
// dimmed with their time, the ring empty). Dark only. Every target is at least 28 pt tall; every control is named.
// Buttons: a filled pill is a one-tap action that is safe to undo (Refresh); a plain pill opens starfield; an outlined
// pill with an arrow and "…" opens starfield at a confirm (Go Live, approving a deploy). The widget never does those.
import SwiftUI
import AppIntents

/** tools/widget-shots draws faces with ImageRenderer, which cannot draw a Link: there links are drawn as their label. */
nonisolated(unsafe) var drawLinksAsLabels = false

/** A link to starfield (or, in the shots, just its label). */
struct OpenLink<L: View>: View {
    let url: URL
    @ViewBuilder let label: () -> L
    var body: some View { if drawLinksAsLabels { label() } else { Link(destination: url, label: label) } }
}

/** Widget sizes, mapped from WidgetFamily at the top (so these views also render outside a widget, for the shots). */
enum Fam: String, CaseIterable { case small, medium, large, xl, circular, rectangular, inline }

enum Dial {
    static let face = Color(red: 0.031, green: 0.031, blue: 0.059)          // #08080f
    static let ecto = Color(red: 0.486, green: 0.953, blue: 1.0)            // #7cf3ff
    static let pink = Color(red: 1.0, green: 0.561, blue: 0.839)            // #ff8fd6
    static let red = Color(red: 1.0, green: 0.561, blue: 0.561)             // #ff8f8f
    static let amber = Color(red: 1.0, green: 0.835, blue: 0.604)           // #ffd59a
    static let green = Color(red: 0.561, green: 0.941, blue: 0.706)         // #8ff0b4
    static let ink = Color.white.opacity(0.94)
    static let dim = Color(red: 0.92, green: 0.92, blue: 0.96).opacity(0.58)
    static func accent(_ f: Face, stale: Bool) -> Color { stale ? amber : f.alert != nil ? red : f.item.pool == .stream ? pink : ecto }
}

/** What every face needs: the face, whether the data is stale, and the time of the last good read. */
struct Look {
    var face: Face
    var stale: Bool
    var at: Date
    var accent: Color { Dial.accent(face, stale: stale) }
    var lastRead: String { at == .distantPast ? "never" : at.formatted(date: .omitted, time: .shortened) }
}

/** The ring: a track, the filled share in the accent, the glyph in the hub. */
struct Ring: View {
    let look: Look
    var size: CGFloat = 46
    var body: some View {
        let line = max(3, size * 0.085)
        ZStack {
            Circle().stroke(Color.white.opacity(0.12), lineWidth: line)
            Circle().trim(from: 0, to: look.stale ? 0 : max(0.001, look.face.share))
                .stroke(look.accent, style: StrokeStyle(lineWidth: line, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Glyph(id: look.face.glyph, size: size * 0.5).foregroundStyle(look.accent)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct Hero: View {
    let look: Look
    var ring: CGFloat = 46
    var font: CGFloat = 30
    var body: some View {
        if look.face.item == .pin {
            Glyph(id: .pin, size: ring * 0.9).foregroundStyle(look.accent)
        } else {
            HStack(spacing: 10) {
                Ring(look: look, size: ring)
                Text(look.face.hero)
                    .font(.system(size: look.face.hero.count > 5 ? font * 0.62 : font, weight: .semibold, design: .rounded))
                    .monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
                    .foregroundStyle(Dial.ink.opacity(look.stale ? 0.42 : 1))
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(look.face.title): \(look.face.hero) \(look.face.unit)")
        }
    }
}

struct Title: View {
    let look: Look
    var body: some View {
        HStack(spacing: 6) {
            Text(look.face.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Dial.ink).lineLimit(1)
            Spacer(minLength: 0)
            if look.face.alert != nil && !look.stale { Circle().fill(Dial.red).frame(width: 8, height: 8).shadow(color: Dial.red, radius: 4).accessibilityLabel("Needs you") }
        }
    }
}

/** The amber line when the Mac did not answer: the values below are the last good ones, from that time. */
struct StaleLine: View {
    let look: Look
    var body: some View {
        HStack(spacing: 5) { Glyph(id: .off, size: 12); Text("Can’t reach the Mac · \(look.lastRead)").lineLimit(1).minimumScaleFactor(0.85) }
            .font(.system(size: 11)).foregroundStyle(Dial.amber)
            .accessibilityElement(children: .ignore).accessibilityLabel("The Mac is not reachable. Showing what it said at \(look.lastRead).")
    }
}
struct Note: View {
    let look: Look
    var body: some View {
        if look.stale { StaleLine(look: look) }
        else if let a = look.face.alert { Text(a).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Dial.red).lineLimit(1) }
        else if let m = look.face.missing, m != look.face.unit, look.face.item != .pin { Text(m).font(.system(size: 11)).foregroundStyle(Dial.dim).lineLimit(2) }
    }
}

struct Lines: View {
    let look: Look
    var max: Int
    var size: CGFloat = 12.5
    var body: some View {
        VStack(alignment: .leading, spacing: size > 13 ? 8 : 4) {
            ForEach(Array(look.face.lines.prefix(max).enumerated()), id: \.offset) { _, l in
                HStack(spacing: 6) {
                    if let t = l.tone { Circle().fill(t == .bad ? Dial.red : t == .warn ? Dial.amber : Dial.green).frame(width: 6, height: 6) }
                    Text(l.t).lineLimit(1).foregroundStyle(Dial.ink)
                    Spacer(minLength: 4)
                    if let v = l.v { Text(v).lineLimit(1).foregroundStyle(Dial.dim).monospacedDigit() }
                }
                .opacity(look.stale ? 0.45 : 1)
            }
        }
        .font(.system(size: size))
    }
}

/** One button. Refresh runs here; everything else is a link that opens starfield (a confirm opens its confirm). */
struct ActButton: View {
    let act: Act
    let look: Look
    var small = false
    var body: some View {
        let label = HStack(spacing: 4) {
            Glyph(id: act.kind == .confirm ? .out : act.glyph, size: 12)
            Text(act.label).lineLimit(1)
            if act.kind == .confirm { Text("…") }
        }
        .font(.system(size: small ? 12 : 12.5, weight: .semibold))
        .padding(.horizontal, small ? 10 : 11)
        .frame(height: small ? 28 : 30)
        switch act.kind {
        case .tap:
            Button(intent: RefreshIntent()) { label.foregroundStyle(Dial.face).background(Capsule().fill(look.accent)) }
                .buttonStyle(.plain).accessibilityLabel(act.label).accessibilityHint("Reads the Mac again")
        case .open, .confirm:
            if let u = act.link {
                OpenLink(url: u) {
                    if act.kind == .confirm {
                        label.foregroundStyle(look.accent).overlay(Capsule().strokeBorder(look.accent, lineWidth: 1.5))
                    } else {
                        label.foregroundStyle(Dial.ink).background(Capsule().fill(Color.white.opacity(0.12)))
                    }
                }
                .accessibilityLabel(act.kind == .confirm ? "\(act.label), opens starfield to confirm" : "\(act.label) in starfield")
            }
        }
    }
}

// ---------------------------------------------------------------- the faces per size
struct FaceView: View {
    let look: Look
    let fam: Fam
    var body: some View {
        switch fam {
        case .small: small
        case .medium: medium
        case .large: large
        case .circular: circular
        case .rectangular: rectangular
        case .inline: inline
        case .xl: small
        }
    }
    private var acts: [Act] { look.face.acts }
    var small: some View {
        VStack(alignment: .leading, spacing: 4) {
            Title(look: look)
            Hero(look: look).padding(.top, 2)
            Text(look.face.unit).font(.system(size: 12)).foregroundStyle(Dial.dim).lineLimit(2)
            Note(look: look)
            Spacer(minLength: 0)
            if let a = acts.first { ActButton(act: a, look: look, small: true) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
    var medium: some View {
        VStack(spacing: 6) {
            HStack(alignment: .top, spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    Title(look: look)
                    Hero(look: look).padding(.top, 2)
                    Text(look.face.unit).font(.system(size: 12)).foregroundStyle(Dial.dim).lineLimit(1)
                }
                .frame(width: 124, alignment: .leading)
                .layoutPriority(1)
                VStack(alignment: .leading, spacing: 6) {
                    Note(look: look)
                    Lines(look: look, max: look.stale || look.face.alert != nil ? 2 : 3)
                }
                .padding(.top, 2)
            }
            Spacer(minLength: 0)
            HStack(spacing: 6) { Spacer(minLength: 0); ForEach(Array(acts.enumerated()), id: \.offset) { ActButton(act: $0.element, look: look) } }
        }
    }
    var large: some View {
        VStack(alignment: .leading, spacing: 8) {
            Title(look: look)
            HStack(spacing: 14) {
                Hero(look: look, ring: 64, font: 44)
                Text(look.face.unit).font(.system(size: 12.5)).foregroundStyle(Dial.dim).lineLimit(2)
            }
            Note(look: look)
            Lines(look: look, max: 6, size: 13.5)
            Spacer(minLength: 0)
            HStack(spacing: 6) { ForEach(Array(acts.enumerated()), id: \.offset) { ActButton(act: $0.element, look: look) } }
        }
    }
    /** Lock Screen: iOS draws accessories in one tint, so the look carries over as the ring. */
    var circular: some View {
        ZStack {
            Circle().fill(Color.white.opacity(0.12))
            Circle().inset(by: 2.5).trim(from: 0, to: look.stale ? 0 : max(0.001, look.face.share))
                .stroke(Color.white, style: StrokeStyle(lineWidth: 4, lineCap: .round)).rotationEffect(.degrees(-90))
            VStack(spacing: 0) {
                Glyph(id: look.face.glyph, size: 15)
                Text(look.stale ? "–" : look.face.circ).font(.system(size: 14, weight: .semibold, design: .rounded)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
            }
            .padding(6)
        }
        .widgetAccentable()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(look.stale ? "\(look.face.title): Mac not reachable" : "\(look.face.title): \(look.face.circ)")
    }
    var rectangular: some View {
        HStack(spacing: 8) {
            RoundedRectangle(cornerRadius: 1.5).fill(Color.white).frame(width: 3).widgetAccentable()
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Glyph(id: look.face.glyph, size: 12); Text(look.face.title).font(.system(size: 12, weight: .semibold))
                    if look.stale { Spacer(minLength: 2); Text(look.lastRead).font(.system(size: 11)).opacity(0.6) }
                }
                Text(look.face.alert ?? "\(look.face.hero) \(look.face.unit)").font(.system(size: 14, weight: .semibold)).lineLimit(1)
                Text(look.stale ? "Mac not reachable" : look.face.lines.first.map { [$0.t, $0.v].compactMap { $0 }.joined(separator: " · ") } ?? "")
                    .font(.system(size: 11.5)).opacity(0.65).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
    var inline: some View {
        Text(look.stale ? "\(look.face.title) · \(look.lastRead)" : look.face.inline)
    }
}

/** Extra large (iPad): a whole pool on one face, six tiles and the first lines. */
struct PoolView: View {
    let pool: Pool
    let snap: Snapshot
    let stale: Bool
    var body: some View {
        let tiles = poolTiles(pool, snap)
        let lead = Look(face: tiles[0], stale: stale, at: snap.at)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 9) {
                Glyph(id: pool == .command ? .star : .live, size: 18).foregroundStyle(pool == .command ? Dial.ecto : Dial.pink)
                Text(pool == .command ? "Command Center" : "Stream Center").font(.system(size: 15, weight: .semibold)).foregroundStyle(Dial.ink)
                Spacer()
                if stale { StaleLine(look: lead) }
            }
            HStack(spacing: 10) {
                ForEach(tiles, id: \.item) { f in
                    let l = Look(face: f, stale: stale, at: snap.at)
                    OpenLink(url: f.acts.first?.link ?? Links.page("command")!) {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) { Ring(look: l, size: 30); Text(f.title).font(.system(size: 12, weight: .semibold)).lineLimit(2).minimumScaleFactor(0.85) }
                            Spacer(minLength: 0)
                            Text(f.hero).font(.system(size: 28, weight: .semibold, design: .rounded)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5).opacity(stale ? 0.42 : 1)
                            Text(!stale && f.alert != nil ? f.alert! : f.unit).font(.system(size: 11, weight: f.alert != nil && !stale ? .semibold : .regular))
                                .foregroundStyle(!stale && f.alert != nil ? Dial.red : Dial.dim).lineLimit(2)
                        }
                        .foregroundStyle(Dial.ink)
                        .padding(11)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        .background(RoundedRectangle(cornerRadius: 16).fill(Color.white.opacity(0.035)))
                        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Dial.red.opacity(!stale && f.alert != nil ? 0.7 : 0), lineWidth: 1.5))
                    }
                    .accessibilityLabel("\(f.title): \(f.hero) \(f.alert ?? f.unit)")
                }
            }
            HStack(alignment: .bottom, spacing: 16) {
                Lines(look: lead, max: 2)
                ForEach(Array(xlActs.enumerated()), id: \.offset) { ActButton(act: $0.element, look: Look(face: $0.element.kind == .confirm ? lead.face : tiles[0], stale: stale, at: snap.at)) }
            }
        }
    }
    private var xlActs: [Act] {
        let tiles = poolTiles(pool, snap)
        if pool == .stream { return tiles[0].acts }
        var a = [Act(label: "Needs You", kind: .open, glyph: .chev, link: Links.page("command"))]
        if let d = tiles.first(where: { $0.item == .deploys })?.acts.first, d.kind == .confirm { a.append(d) }
        return a
    }
}
