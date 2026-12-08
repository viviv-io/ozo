// starfield widgets: the glyphs, drawn on the 48 grid of ozo's engine icons (2 px keyline, round joins), the same
// shapes as the design pass (starfield-ios-widgets). Strokes and fills are separate paths so a glyph reads at 13 pt.
import SwiftUI

struct Glyph: View {
    let id: GlyphKey
    var size: CGFloat = 18
    var body: some View {
        let k = size / 48
        ZStack {
            GlyphShape(id: id, fills: false).stroke(style: StrokeStyle(lineWidth: max(1.4, 1.3 + sqrt(size) * 0.05 + size * 0.008) / k, lineCap: .round, lineJoin: .round))
            GlyphShape(id: id, fills: true).fill()
        }
        .frame(width: 48, height: 48)
        .scaleEffect(k)
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct GlyphShape: Shape {
    let id: GlyphKey
    let fills: Bool
    func path(in _: CGRect) -> Path {
        var p = Path()
        func line(_ pts: [(CGFloat, CGFloat)], close: Bool = false) {
            guard let f = pts.first else { return }
            p.move(to: CGPoint(x: f.0, y: f.1)); for q in pts.dropFirst() { p.addLine(to: CGPoint(x: q.0, y: q.1)) }
            if close { p.closeSubpath() }
        }
        func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) { p.addEllipse(in: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)) }
        func rrect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) { p.addRoundedRect(in: CGRect(x: x, y: y, width: w, height: h), cornerSize: CGSize(width: r, height: r)) }
        func arc(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ a: Double, _ b: Double) {
            p.move(to: CGPoint(x: x + r * cos(a * .pi / 180), y: y + r * sin(a * .pi / 180)))
            p.addArc(center: CGPoint(x: x, y: y), radius: r, startAngle: .degrees(a), endAngle: .degrees(b), clockwise: false)
        }
        let speaker = { line([(7, 19), (15, 19), (25, 10), (25, 38), (15, 29), (7, 29)], close: true) }
        if fills {
            switch id {
            case .live: circle(24, 24, 4)
            case .rec: circle(24, 24, 7)
            default: break
            }
            return p
        }
        switch id {
        case .needs: circle(24, 24, 7); line([(24, 5), (24, 13)]); line([(24, 35), (24, 43)]); line([(5, 24), (13, 24)]); line([(35, 24), (43, 24)])
        case .deploy: line([(24, 31), (24, 8)]); line([(15, 17), (24, 8), (33, 17)]); line([(9, 29), (9, 40), (39, 40), (39, 29)])
        case .baton: line([(15.5, 32.5), (32.5, 15.5)]); circle(12, 36, 5); circle(36, 12, 5)
        case .designs: rrect(6, 6, 20, 20, 5); rrect(14, 14, 20, 20, 5); rrect(22, 22, 20, 20, 5)
        case .voice: rrect(18, 6, 12, 22, 6); arc(24, 23, 13, 0, 180); line([(24, 36), (24, 42)])
        case .sites: circle(24, 24, 17); p.addEllipse(in: CGRect(x: 17, y: 7, width: 14, height: 34)); line([(7, 24), (41, 24)])
        case .build: line([(24, 6), (40, 15), (40, 33), (24, 42), (8, 33), (8, 15)], close: true); line([(8, 15), (24, 24), (40, 15)]); line([(24, 24), (24, 42)])
        case .machines: rrect(5, 9, 24, 17, 3); rrect(19, 22, 24, 17, 3); line([(27, 43), (35, 43)])
        case .pin:
            p.move(to: CGPoint(x: 24, y: 6)); p.addLine(to: CGPoint(x: 38, y: 11)); p.addLine(to: CGPoint(x: 38, y: 23))
            p.addQuadCurve(to: CGPoint(x: 24, y: 42), control: CGPoint(x: 38, y: 36)); p.addQuadCurve(to: CGPoint(x: 10, y: 23), control: CGPoint(x: 10, y: 36))
            p.addLine(to: CGPoint(x: 10, y: 11)); p.closeSubpath(); circle(24, 21, 4); line([(24, 25), (24, 31)])
        case .live: arc(24, 24, 11, 135, 225); arc(24, 24, 11, -45, 45); arc(24, 24, 20, 140, 220); arc(24, 24, 20, -40, 40)
        case .eye:
            p.move(to: CGPoint(x: 5, y: 24)); p.addQuadCurve(to: CGPoint(x: 43, y: 24), control: CGPoint(x: 24, y: 6))
            p.addQuadCurve(to: CGPoint(x: 5, y: 24), control: CGPoint(x: 24, y: 42)); p.closeSubpath(); circle(24, 24, 6)
        case .chat: line([(7, 10), (41, 10), (41, 32), (22, 32), (13, 40), (13, 32), (7, 32)], close: true)
        case .scene: line([(24, 7), (42, 16), (24, 25), (6, 16)], close: true); line([(6, 24), (24, 33), (42, 24)]); line([(6, 32), (24, 41), (42, 32)])
        case .fm: circle(24, 24, 17); circle(24, 24, 4); arc(24, 24, 11, 200, 260)
        case .speaker: speaker(); arc(26, 24, 8, -55, 55); arc(26, 24, 14, -50, 50)
        case .mute: speaker(); line([(31, 19), (41, 29)]); line([(41, 19), (31, 29)])
        case .rec: circle(24, 24, 16)
        case .pulse: line([(5, 26), (14, 26), (19, 13), (27, 37), (32, 24), (43, 24)])
        case .out: line([(21, 10), (10, 10), (10, 38), (38, 38), (38, 27)]); line([(27, 10), (38, 10), (38, 21)]); line([(38, 10), (22, 26)])
        case .chev: line([(19, 13), (30, 24), (19, 35)])
        case .off: rrect(10, 20, 28, 14, 7); line([(8, 8), (40, 40)])
        case .refresh: arc(24, 24, 14, -30, 250); line([(34, 5), (34, 13), (26, 13)])
        case .star: line([(24, 7), (28, 20), (41, 24), (28, 28), (24, 41), (20, 28), (7, 24), (20, 20)], close: true)
        }
        return p
    }
}
