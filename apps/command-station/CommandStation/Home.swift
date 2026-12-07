// The new-tab page's data: one call to ozo's GET /api/starfield/home (which reuses the starfield MCP server's readers:
// servers, attention, waiting-on-you, designs, sites, ozo's pages and the assistant's model host). The last answer is
// kept on disk, so the page appears instantly on launch and then refreshes. Every part keeps its own "live / partial /
// missing, and why"; nothing is filled in when a part is missing.
import Foundation
import SwiftUI

struct HomeData: Codable {
    var at: String?
    var servers: Servers?
    var attention: Attention?
    var waiting: Waiting?
    var designs: Designs?
    var sites: Sites?
    var assistant: AssistantInfo?
    var pages: OzoPages?

    struct Servers: Codable { var data: String?; var why: String?; var summary: String?; var services: [Service]? }
    struct Service: Codable, Identifiable { var id: String; var name: String; var group: String?; var port: Int; var up: Bool; var optional: Bool?; var url: String?; var tailnet: String? }
    struct Attention: Codable { var data: String?; var why: String?; var count: Int?; var items: [AItem]? }
    struct AItem: Codable, Identifiable { var id: String; var source: String; var title: String; var detail: String?; var ageDays: Double?; var opens: String? }
    struct Waiting: Codable { var data: String?; var why: String?; var count: Int?; var items: [WItem]?; var page: String? }
    struct WItem: Codable, Identifiable { var row: Int; var priority: Int; var group: String; var item: String; var why: String; var status: String; var id: Int { row } }
    struct Designs: Codable { var data: String?; var why: String?; var inboxUp: Bool?; var count: Int?; var items: [DItem]? }
    struct DItem: Codable, Identifiable { var pass: String; var title: String; var project: String?; var status: String?; var ageDays: Double?; var blocking: String?; var url: String?; var tailnetUrl: String?; var id: String { pass } }
    struct Sites: Codable { var data: String?; var why: String?; var running: Running?; var sites: [Site]? }
    struct Running: Codable { var site: String?; var target: String?; var step: String?; var waitingForOwner: String? }
    struct Site: Codable, Identifiable {
        var id: String; var address: String?; var live: Live?; var smoke: Smoke?; var health: Health?; var notDeployed: Int?
        struct Live: Codable { var commit: String?; var at: String?; var url: String? }
        struct Smoke: Codable { var result: String? }
        struct Health: Codable { var state: String?; var code: Int? }
    }
    struct AssistantInfo: Codable { var url: String?; var model: String?; var up: Bool?; var why: String? }
    struct OzoPages: Codable { var data: String?; var why: String?; var items: [OzoPage]? }
    struct OzoPage: Codable, Identifiable { var path: String; var title: String; var group: String; var line: String; var id: String { path } }
}

/** A part is missing when the server said so (with its why), or when there is no answer at all. */
func missingNote(_ data: String?, _ why: String?, none: String) -> String? {
    guard let data else { return none }
    return data == "missing" ? (why ?? "missing, with no reason given") : nil
}

@MainActor
final class HomeStore: ObservableObject {
    static let shared = HomeStore()
    @Published var data: HomeData?
    /** When the shown data was fetched (from the cache at first). */
    @Published var fetched: Date?
    /** Why the last refresh failed, if it did (the cached data stays on screen, marked as old). */
    @Published var error: String?
    @Published var loading = false
    /** The design queue's passes (for the bar's search), and viviv-docs hits for the current query. */
    @Published var passes: [(name: String, title: String)] = []

    private let cacheURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!.appendingPathComponent("starfield-home.json")

    init() {
        if let d = try? Data(contentsOf: cacheURL), let h = try? JSONDecoder().decode(HomeData.self, from: d) {
            data = h
            fetched = (try? FileManager.default.attributesOfItem(atPath: cacheURL.path)[.modificationDate]) as? Date
        }
    }

    func refresh(_ station: Station) async {
        guard let b = station.base, let u = URL(string: "/api/starfield/home", relativeTo: b) else { error = "No Mac set yet"; return }
        if loading { return }
        loading = true; defer { loading = false }
        var req = URLRequest(url: u.absoluteURL, timeoutInterval: 25); req.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (d, r) = try await URLSession.shared.data(for: req)
            guard let code = (r as? HTTPURLResponse)?.statusCode, code == 200 else {
                error = "ozo's server answered \((r as? HTTPURLResponse)?.statusCode ?? 0)" + ((r as? HTTPURLResponse)?.statusCode == 404 ? " (it needs the /api/starfield/home route: restart bun run dev)" : "")
                return
            }
            let h = try JSONDecoder().decode(HomeData.self, from: d)
            data = h; fetched = Date(); error = nil
            try? d.write(to: cacheURL, options: .atomic)
        } catch {
            self.error = "Can't reach ozo's server (\(Station.isMac ? "127.0.0.1:\(Station.uiPort)" : "the Mac over the tailnet")): \(error.localizedDescription)"
        }
    }

    /** The design queue's passes, for the bar (names and titles only). */
    func refreshPasses(_ station: Station) async {
        guard let b = station.picksBase, let u = URL(string: "api/passes", relativeTo: b) else { return }
        struct P: Decodable { let name: String; let title: String? }
        struct R: Decodable { let passes: [P] }
        var req = URLRequest(url: u.absoluteURL, timeoutInterval: 4); req.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (d, _) = try? await URLSession.shared.data(for: req), let r = try? JSONDecoder().decode(R.self, from: d) else { return }
        passes = r.passes.map { ($0.name, $0.title ?? $0.name) }
    }

    /** "3 min ago" for the page's freshness line. */
    var age: String? {
        guard let f = fetched else { return nil }
        let s = Int(-f.timeIntervalSinceNow)
        if s < 45 { return "just now" }
        if s < 3600 { return "\(s / 60) min ago" }
        if s < 86400 { return "\(s / 3600) h ago" }
        return f.formatted(date: .abbreviated, time: .shortened)
    }
}

/** viviv-docs search (GET /api/search on 1112), for the bar. Loopback on the Mac, the tailnet elsewhere. */
@MainActor
enum DocsSearch {
    struct Hit: Decodable, Identifiable { let id: String; let title: String; let place: String?; let group: String?; let kind: String?; let heading: String?; let path: String }
    static func run(_ q: String, station: Station) async -> [Hit]? {
        guard let base = station.docsBase, var c = URLComponents(url: base.appendingPathComponent("api/search"), resolvingAgainstBaseURL: false) else { return nil }
        c.queryItems = [URLQueryItem(name: "q", value: q)]
        guard let u = c.url else { return nil }
        struct R: Decodable { let results: [Hit] }
        var req = URLRequest(url: u, timeoutInterval: 3); req.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (d, r) = try? await URLSession.shared.data(for: req), (r as? HTTPURLResponse)?.statusCode == 200, let x = try? JSONDecoder().decode(R.self, from: d) else { return nil }
        var seen = Set<String>()
        return x.results.filter { seen.insert($0.path).inserted }
    }
}
