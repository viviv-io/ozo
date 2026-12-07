// StarKit: the seed of a shared Swift control library for viviv's own apps (starfield first). There was none
// (6 Dec 2026); capture-mac's CaptureKitUI is the other candidate to fold in later. Rules every control keeps:
// dark only, viviv/ozo tokens, 44-pt targets on iOS (and comfortable ones on the Mac), a VoiceOver label on every
// control, keyboard reachable (plain Buttons), and Reduce Motion respected (no animation of its own when it is on).
// Nothing here knows about starfield: no Station, no network. Backgrounds (glass) are the app's to add.
import SwiftUI

/** viviv/ozo tokens: ground #05050a and the spectrum (ecto, violet, pink, amber). */
enum Star {
    static let ground = Color(red: 5 / 255, green: 5 / 255, blue: 10 / 255)
    static let ecto = Color(red: 124 / 255, green: 243 / 255, blue: 1)
    static let violet = Color(red: 169 / 255, green: 155 / 255, blue: 1)
    static let pink = Color(red: 1, green: 143 / 255, blue: 214 / 255)
    static let amber = Color(red: 1, green: 213 / 255, blue: 154 / 255)
    static let line = Color.white.opacity(0.10)
    static let fill = Color.white.opacity(0.05)
    static let fillOn = Color.white.opacity(0.11)
    /** The smallest target: 44 pt on iOS (Apple's minimum); 32 on the Mac, where a pointer is precise. */
    #if os(iOS)
    static let target: CGFloat = 44
    #else
    static let target: CGFloat = 32
    #endif
}

/** An icon-only button with a spoken name and a full-size target. */
struct StarIconButton: View {
    let symbol: String
    let label: String
    var help: String? = nil
    var size: CGFloat = Star.target
    var on = false
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(on ? Star.ecto : .primary)
                .frame(width: max(size, 32), height: max(size, 32))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
        .help(help ?? label)
    }
}

enum StarState { case up, down, warn, idle
    var color: Color { switch self { case .up: Star.ecto; case .down: Star.pink; case .warn: Star.amber; case .idle: .secondary } }
    var word: String { switch self { case .up: "up"; case .down: "down"; case .warn: "needs a look"; case .idle: "unknown" } }
}

/** A compact status chip: a dot and a name (a server, a site). The dot's state is also said in words. */
struct StarChip: View {
    let title: String
    let state: StarState
    var detail: String? = nil
    var action: (() -> Void)? = nil
    var body: some View {
        let chip = HStack(spacing: 6) {
            Circle().fill(state.color).frame(width: 7, height: 7)
                .overlay(Circle().stroke(state == .down ? Star.pink : .clear, lineWidth: 1).scaleEffect(1.8).opacity(0.5))
            Text(title).font(.callout).lineLimit(1)
            if let detail { Text(detail).font(.caption.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1) }
        }
        .padding(.horizontal, 10)
        .frame(minHeight: Star.target)
        .background(Capsule().fill(Star.fill))
        .overlay(Capsule().stroke(state == .down ? Star.pink.opacity(0.5) : Star.line))
        .contentShape(Capsule())
        Group {
            if let action { Button(action: action) { chip }.buttonStyle(.plain) } else { chip }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(title), \(state.word)\(detail.map { ", \($0)" } ?? "")")
        .accessibilityAddTraits(action == nil ? [] : .isButton)
    }
}

/** A section of a dashboard: a title, an optional count or action on the right, and either its content or a plain
 *  note saying why its data is missing (never a made-up placeholder). */
struct StarSection<Content: View, Trailing: View>: View {
    let title: String
    var symbol: String? = nil
    var missing: String? = nil
    @ViewBuilder var trailing: () -> Trailing
    @ViewBuilder var content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                if let symbol { Image(systemName: symbol).foregroundStyle(Star.ecto).accessibilityHidden(true) }
                Text(title).font(.headline).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                trailing()
            }
            if let missing { StarMissing(text: missing) } else { content() }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
extension StarSection where Trailing == EmptyView {
    init(title: String, symbol: String? = nil, missing: String? = nil, @ViewBuilder content: @escaping () -> Content) {
        self.init(title: title, symbol: symbol, missing: missing, trailing: { EmptyView() }, content: content)
    }
}

/** "This part's data is missing, and why" — in plain words, never hidden. */
struct StarMissing: View {
    let text: String
    var body: some View {
        Label { Text(text).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            icon: { Image(systemName: "exclamationmark.circle").foregroundStyle(Star.amber) }
            .accessibilityElement(children: .combine)
    }
}

/** A row you can tap: a title, a line under it, and an optional tag on the right. */
struct StarRow: View {
    let title: String
    var detail: String? = nil
    var tag: String? = nil
    var tagColor: Color = Star.violet
    var symbol: String? = nil
    var hint: String? = nil
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                if let symbol { Image(systemName: symbol).foregroundStyle(tagColor).frame(width: 18).accessibilityHidden(true) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).lineLimit(2)
                    if let detail, !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                }
                Spacer(minLength: 6)
                if let tag { Text(tag).font(.caption2.weight(.semibold)).foregroundStyle(tagColor).padding(.horizontal, 7).padding(.vertical, 3).background(Capsule().fill(tagColor.opacity(0.12))) }
            }
            .padding(.vertical, 6).padding(.horizontal, 8)
            .frame(maxWidth: .infinity, minHeight: Star.target, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(StarPressStyle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(hint ?? "")
    }
}

/** A tile for a page: a big target with a glyph and two lines. Optional remove button when editing. */
struct StarTile: View {
    let title: String
    var subtitle: String? = nil
    var symbol: String = "globe"
    var tint: Color = Star.ecto
    var editing = false
    var onRemove: (() -> Void)? = nil
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                StarGlyph(symbol: symbol, tint: tint, size: 30)
                Text(title).font(.callout.weight(.medium)).lineLimit(2).multilineTextAlignment(.leading)
                if let subtitle { Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            }
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: 84, alignment: .topLeading)
            .background(RoundedRectangle(cornerRadius: 14).fill(Star.fill))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Star.line))
            .contentShape(RoundedRectangle(cornerRadius: 14))
        }
        .buttonStyle(StarPressStyle())
        .accessibilityLabel(subtitle.map { "\(title), \($0)" } ?? title)
        .overlay(alignment: .topTrailing) {
            if editing, let onRemove {
                Button(action: onRemove) { Image(systemName: "xmark.circle.fill").font(.title3).foregroundStyle(Star.pink).frame(width: 44, height: 44) }
                    .buttonStyle(.plain).accessibilityLabel("Remove \(title)")
            }
        }
    }
}

/** A keyboard shortcut drawn as a key cap ("⌘T"). */
struct StarKey: View {
    let keys: String
    var body: some View {
        Text(keys).font(.callout.monospaced().weight(.medium))
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(RoundedRectangle(cornerRadius: 6).fill(Color.white.opacity(0.08)))
            .overlay(RoundedRectangle(cornerRadius: 6).stroke(Star.line))
    }
}

/** Pressed feedback that is a brightness change, never motion (so it is the same with Reduce Motion on). */
struct StarPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(RoundedRectangle(cornerRadius: 10).fill(configuration.isPressed ? Star.fillOn : .clear))
    }
}

/** A place's glyph: the symbol in a soft ring of its colour (the viviv glyph look, used for our own places). */
struct StarGlyph: View {
    let symbol: String
    var tint: Color = Star.ecto
    var size: CGFloat = 40
    var body: some View {
        ZStack {
            Circle().fill(RadialGradient(colors: [tint.opacity(0.28), tint.opacity(0.04)], center: .center, startRadius: 0, endRadius: size * 0.6))
            Circle().stroke(LinearGradient(colors: [tint.opacity(0.9), tint.opacity(0.25)], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1.2)
            Image(systemName: symbol).font(.system(size: size * 0.42, weight: .medium)).foregroundStyle(tint)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/** A big tile for a main place: the glyph large, its name, and one live line (a count, up or down). */
struct StarBigTile: View {
    let title: String
    var subtitle: String? = nil
    var symbol: String
    var tint: Color = Star.ecto
    var alert = false
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top) {
                    StarGlyph(symbol: symbol, tint: tint, size: 48)
                    Spacer()
                    if alert { Circle().fill(Star.pink).frame(width: 9, height: 9).accessibilityHidden(true) }
                }
                Spacer(minLength: 0)
                Text(title).font(.title3.weight(.semibold)).lineLimit(1)
                if let subtitle { Text(subtitle).font(.callout).foregroundStyle(.secondary).lineLimit(1) }
            }
            .padding(16)
            .frame(maxWidth: .infinity, minHeight: 140, alignment: .topLeading)
            .background(RoundedRectangle(cornerRadius: 20).fill(LinearGradient(colors: [tint.opacity(0.13), Star.fill], startPoint: .topLeading, endPoint: .bottomTrailing)))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(tint.opacity(0.28)))
            .contentShape(RoundedRectangle(cornerRadius: 20))
        }
        .buttonStyle(StarPressStyle())
        .accessibilityLabel((subtitle.map { "\(title), \($0)" } ?? title) + (alert ? ", needs you" : ""))
    }
}

extension View {
    /** A dark backing under a glass card, so text stays readable over a bright background (AA contrast). */
    func starBacking(_ radius: CGFloat = 18) -> some View { background(RoundedRectangle(cornerRadius: radius).fill(Star.ground.opacity(0.55))) }
}

/** A tiny bar sparkline (oldest first), with its total said in words for VoiceOver. */
struct StarSpark: View {
    let values: [Int]
    var tint: Color = Star.ecto
    var label = "activity"
    var body: some View {
        let top = max(1, values.max() ?? 1)
        HStack(alignment: .bottom, spacing: 2) {
            ForEach(Array(values.enumerated()), id: \.offset) { _, v in
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(v > 0 ? tint.opacity(0.35 + 0.65 * Double(v) / Double(top)) : Color.white.opacity(0.08))
                    .frame(width: 4, height: max(2, 22 * CGFloat(v) / CGFloat(top)))
            }
        }
        .frame(height: 22, alignment: .bottom)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label): \(values.reduce(0, +)) in the last 2 hours")
    }
}

/** A status light: lit (with a soft glow) when live, dim otherwise. The state is said in words beside it. */
struct StarLight: View {
    let color: Color
    var lit = true
    var body: some View {
        Circle().fill(lit ? color : color.opacity(0.35)).frame(width: 9, height: 9)
            .shadow(color: lit ? color.opacity(0.9) : .clear, radius: lit ? 5 : 0)
            .accessibilityHidden(true)
    }
}

/** A small tag chip like Sites' (Paid, Local, Credits, a model name). */
struct StarTag: View {
    let text: String
    var tint: Color = Star.violet
    var body: some View {
        Text(text).font(.caption2.weight(.semibold)).foregroundStyle(tint)
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(Capsule().fill(tint.opacity(0.12)))
            .overlay(Capsule().stroke(tint.opacity(0.25)))
    }
}
