// starfield widgets: the App Intents. Which item a widget shows (its configuration), the one one-tap action
// (Refresh: read the Mac again), and opening starfield at a place (Control Center). None of them change anything
// on the Mac.
import AppIntents
import WidgetKit
import Foundation

enum CommandItem: String, AppEnum {
    case needs, deploys, baton, designs, voice, sites, builds, machines, pin
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Command Center item"
    static var caseDisplayRepresentations: [CommandItem: DisplayRepresentation] = [
        .needs: "Needs You", .deploys: "Deploys waiting", .baton: "Baton jobs", .designs: "Design passes", .voice: "Voice Queue",
        .sites: "Site health", .builds: "Last builds", .machines: "Machines", .pin: "Site PIN",
    ]
    var item: Item { Item(rawValue: rawValue) ?? .needs }
}
enum StreamItem: String, AppEnum {
    case live, audience, scene, fm, audio, rec, health
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Stream Center item"
    static var caseDisplayRepresentations: [StreamItem: DisplayRepresentation] = [
        .live: "Live and Go Live", .audience: "Audience", .scene: "Scene", .fm: "ozo fm", .audio: "Audio", .rec: "Recording", .health: "Stream health",
    ]
    var item: Item { Item(rawValue: rawValue) ?? .live }
}

struct CommandConfig: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Command Center"
    static var description = IntentDescription("Pick what this widget shows.")
    @Parameter(title: "Show", default: .needs) var item: CommandItem
}
struct StreamConfig: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Stream Center"
    static var description = IntentDescription("Pick what this widget shows.")
    @Parameter(title: "Show", default: .live) var item: StreamItem
}

/** The one action a widget runs by itself: read the Mac again. Safe to repeat; changes nothing. */
struct RefreshIntent: AppIntent {
    static var title: LocalizedStringResource = "Refresh starfield widgets"
    static var isDiscoverable = false
    func perform() async throws -> some IntentResult {
        _ = await Feed.read()
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

enum Place: String, AppEnum {
    case command, streams
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "starfield place"
    static var caseDisplayRepresentations: [Place: DisplayRepresentation] = [.command: "Needs You", .streams: "Streams"]
}
/** Opens starfield at a place (Control Center). Opening is all it does. */
struct OpenPlaceIntent: AppIntent {
    static var title: LocalizedStringResource = "Open starfield"
    static var isDiscoverable = false
    @Parameter(title: "Place", default: .command) var place: Place
    init() {}
    init(_ p: Place) { place = p }
    func perform() async throws -> some IntentResult & OpensIntent {
        .result(opensIntent: OpenURLIntent(Links.page(place.rawValue)!))
    }
}
