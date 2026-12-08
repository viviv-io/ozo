// starfield widgets (iPhone and iPad): two pools, each a configurable widget (pick the item), in every Home Screen
// and Lock Screen size, and one Control Center control per pool. Look C, Ring Dials. Built from baton #53.
import WidgetKit
import SwiftUI
import AppIntents

struct CommandProvider: AppIntentTimelineProvider {
    func placeholder(in _: Context) -> DialEntry { DialEntry(date: Date(), snap: Shared.load() ?? .empty, item: .needs) }
    func snapshot(for c: CommandConfig, in _: Context) async -> DialEntry { DialEntry(date: Date(), snap: Shared.load() ?? .empty, item: c.item.item) }
    func timeline(for c: CommandConfig, in _: Context) async -> Timeline<DialEntry> { dialTimeline(item: c.item.item, snap: await Feed.read()) }
}
struct StreamProvider: AppIntentTimelineProvider {
    func placeholder(in _: Context) -> DialEntry { DialEntry(date: Date(), snap: Shared.load() ?? .empty, item: .live) }
    func snapshot(for c: StreamConfig, in _: Context) async -> DialEntry { DialEntry(date: Date(), snap: Shared.load() ?? .empty, item: c.item.item) }
    func timeline(for c: StreamConfig, in _: Context) async -> Timeline<DialEntry> { dialTimeline(item: c.item.item, snap: await Feed.read()) }
}

extension Fam {
    init(_ f: WidgetFamily) {
        switch f {
        case .systemSmall: self = .small
        case .systemMedium: self = .medium
        case .systemLarge: self = .large
        case .systemExtraLarge: self = .xl
        case .accessoryCircular: self = .circular
        case .accessoryRectangular: self = .rectangular
        case .accessoryInline: self = .inline
        default: self = .small
        }
    }
}

struct DialView: View {
    let entry: DialEntry
    @Environment(\.widgetFamily) private var family
    var body: some View {
        let fam = Fam(family)
        Group {
            if entry.noHost && entry.snap.at == .distantPast && fam != .inline && fam != .circular {
                VStack(alignment: .leading, spacing: 6) {
                    Glyph(id: .star, size: 20).foregroundStyle(Dial.ecto)
                    Text("Open starfield once on this device and pick the Mac.").font(.system(size: 13)).foregroundStyle(Dial.ink)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            } else if fam == .xl {
                PoolView(pool: entry.item.pool, snap: entry.snap, stale: entry.stale)
            } else {
                FaceView(look: Look(face: face(entry.item, entry.snap, now: entry.date), stale: entry.stale, at: entry.snap.at), fam: fam)
            }
        }
        .containerBackground(for: .widget) { Dial.face }
        .widgetURL(Links.page(entry.item.pool == .stream ? "streams" : "command"))
    }
}

let families: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline]

struct CommandWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "io.viviv.starfield.command", intent: CommandConfig.self, provider: CommandProvider()) { DialView(entry: $0) }
            .configurationDisplayName("Command Center")
            .description("Needs You, deploys, baton, design passes, voice queue, sites, builds, machines or the Site PIN card.")
            .supportedFamilies(families)
            .contentMarginsDisabled()
    }
}
struct StreamWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "io.viviv.starfield.stream", intent: StreamConfig.self, provider: StreamProvider()) { DialView(entry: $0) }
            .configurationDisplayName("Stream Center")
            .description("Live and Go Live, audience, scene, ozo fm, audio, recording or stream health.")
            .supportedFamilies(families)
            .contentMarginsDisabled()
    }
}

/** Control Center: Needs You opens starfield there. */
struct NeedsControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "io.viviv.starfield.control.needs") {
            ControlWidgetButton(action: OpenPlaceIntent(.command)) { Label("Needs You", systemImage: "sparkle") }
        }
        .displayName("Needs You")
        .description("Opens starfield at Needs You.")
    }
}
/** Control Center: Streams opens starfield's Streams. (Mute needs a route the Mac does not have yet; see the PR.) */
struct StreamsControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "io.viviv.starfield.control.streams") {
            ControlWidgetButton(action: OpenPlaceIntent(.streams)) { Label("Streams", systemImage: "dot.radiowaves.left.and.right") }
        }
        .displayName("Streams")
        .description("Opens starfield's Streams.")
    }
}

@main
struct StarfieldWidgets: WidgetBundle {
    var body: some Widget {
        CommandWidget()
        StreamWidget()
        NeedsControl()
        StreamsControl()
    }
}
