// Agents: starfield's operator places, moved out of ozo's Quark shell (6 Dec 2026: "move this and any other tools that
// should be in starfield to starfield"). Who is building what and whether they are really at work, Claude Code
// sessions with plan usage, local models loaded now, MCP servers, the project's tools, spend and traceability. One
// call to ozo's GET /api/starfield/ops (which reads the Quark shell's cached state and derives each status live);
// the last answer is kept on disk so the place opens instantly. Missing data says why.
import SwiftUI

struct OpsData: Codable {
    var data: String?
    var why: String?
    var at: String?
    var agents: [Agent]?
    var sessions: [Session]?
    var sessionCount: Int?
    var usageTotals: [String: Double]?
    var usageAbout: String?
    var models: Models?
    var mcp: [MCP]?
    var tools: [Tool]?
    var spend: Spend?
    var traceability: [Song]?

    struct Agent: Codable, Identifiable { var name: String; var role: String; var model: String; var via: String; var kind: String; var cost: String?; var owns: [String]; var said: String; var live: String; var lastSec: Double?; var spark: [Int]?; var id: String { name } }
    struct Session: Codable, Identifiable { var name: String; var kind: String; var model: String; var spark: [Int]?; var finished: Bool?; var share: Double; var out: Double; var freshIn: Double; var cachedIn: Double; var activeMin: Double; var lastSec: Double; var live: String; var id: String { name + kind } }
    struct Models: Codable { var nova: Loaded?; var local: Loaded? }
    struct Loaded: Codable { var data: String?; var host: String?; var why: String?; var models: [M]?; struct M: Codable { var name: String } }
    struct MCP: Codable, Identifiable { var name: String; var what: String?; var transport: String?; var status: String?; var `where`: String?; var id: String { name } }
    struct Tool: Codable, Identifiable { var name: String; var access: String?; var about: String?; var runsOn: String?; var id: String { name } }
    struct Spend: Codable { var candle: [Row]?; var candleUsd: Double?; var copilot: String?; var local: String?; struct Row: Codable, Identifiable { var at: String; var name: String; var model: String; var usd: Double; var id: String { at + name } } }
    struct Song: Codable, Identifiable { var song: String; var models: [String]?; var scripts: Int?; var samples: Int?; var yours: Int?; var id: String { song } }
}

@MainActor
final class OpsStore: ObservableObject {
    static let shared = OpsStore()
    @Published var data: OpsData?
    @Published var error: String?
    @Published var fetched: Date?
    @Published var loading = false
    private let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("starfield-ops.json")
    init() {
        if let d = try? Data(contentsOf: cache), let o = try? JSONDecoder().decode(OpsData.self, from: d) {
            data = o; fetched = (try? FileManager.default.attributesOfItem(atPath: cache.path)[.modificationDate]) as? Date
        }
    }
    func refresh(_ station: Station) async {
        guard let b = station.base, let u = URL(string: "/api/starfield/ops", relativeTo: b) else { error = "No Mac set yet"; return }
        if loading { return }
        loading = true; defer { loading = false }
        var req = URLRequest(url: u.absoluteURL, timeoutInterval: 15); req.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (d, r) = try await URLSession.shared.data(for: req)
            guard (r as? HTTPURLResponse)?.statusCode == 200 else { error = "ozo's server answered \((r as? HTTPURLResponse)?.statusCode ?? 0)"; return }
            data = try JSONDecoder().decode(OpsData.self, from: d); fetched = Date(); error = nil
            try? d.write(to: cache, options: .atomic)
        } catch { self.error = "Can't reach ozo's server: \(error.localizedDescription)" }
    }
}

struct OpsView: View {
    enum Tab: String, CaseIterable, Identifiable { case agents = "Agents", sessions = "Sessions and usage", models = "Local models", mcp = "MCP servers", tools = "Tools", spend = "Spend", trace = "Traceability"; var id: String { rawValue } }
    @EnvironmentObject var station: Station
    @ObservedObject var store = OpsStore.shared
    /** Why a part is missing: the fetch error if there was one, else the server's answer had no such part. */
    private func gap(_ what: String) -> String {
        store.error ?? "ozo's server sent no \(what) part (an older server: restart bun run dev)"
    }
    @AppStorage("opsTab") private var tabRaw = Tab.agents.rawValue
    @State private var filter = ""
    @Environment(\.horizontalSizeClass) private var size
    private var tab: Tab { Tab(rawValue: tabRaw) ?? .agents }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                if size == .compact {
                    Picker("Show", selection: $tabRaw) { ForEach(Tab.allCases) { Text($0.rawValue).tag($0.rawValue) } }
                        .pickerStyle(.menu).frame(minHeight: 44).accessibilityLabel("Which operator view")
                } else {
                    Picker("Show", selection: $tabRaw) { ForEach(Tab.allCases) { Text($0.rawValue).tag($0.rawValue) } }
                        .pickerStyle(.segmented).labelsHidden().frame(maxWidth: 820)
                        .accessibilityLabel("Which operator view")
                }
                Spacer()
                if store.loading { ProgressView().controlSize(.small).accessibilityLabel("Refreshing") }
                StarIconButton(symbol: "arrow.clockwise", label: "Refresh") { Task { await store.refresh(station) } }
            }
            .padding(.horizontal, 16).padding(.vertical, 8).glassPanel(0)
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let e = store.error { StarMissing(text: store.data == nil ? e : "Showing what was saved earlier. \(e)") }
                    if let d = store.data, d.data == "missing" { StarMissing(text: d.why ?? "Quark's state isn't there, and no reason was given") }
                    content.padding(16).starBacking(18).glassPanel(18)
                    if let s = store.data?.at { Text("From the Quark shell's state, statuses worked out live at \(s.prefix(16).replacingOccurrences(of: "T", with: " ")) UTC.").font(.caption).foregroundStyle(.secondary) }
                }
                .padding(16).frame(maxWidth: 1180, alignment: .leading).frame(maxWidth: .infinity)
            }
        }
        .task { while !Task.isCancelled { await store.refresh(station); try? await Task.sleep(for: .seconds(30)) } }
    }

    @ViewBuilder private var content: some View {
        let d = store.data
        switch tab {
        case .agents:
            AgentsBoard(data: d)
        case .sessions:
            StarSection(title: "Claude Code sessions", symbol: "terminal", missing: d?.sessions == nil ? "No usage yet" : nil, trailing: {
                if let n = d?.sessionCount { Text(verbatim: "\(n) runs").font(.caption).foregroundStyle(.secondary) }
            }) {
                if let about = d?.usageAbout { Text(about).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
                if let t = d?.usageTotals {
                    Text(verbatim: "Written \(big(t["out"])) · read new \(big(t["fresh_in"])) · read from cache \(big(t["cached_in"]))").font(.callout.monospacedDigit())
                }
                ForEach(d?.sessions ?? []) { s in
                    HStack(spacing: 10) {
                        StarChip(title: s.live, state: s.live == "active" ? .up : s.live == "idle" ? .warn : .idle).frame(width: 100, alignment: .leading)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(s.name).lineLimit(1)
                            Text(verbatim: "\(s.kind) · \(s.model) · last write \(ago(s.lastSec))").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(verbatim: String(format: "%.1f%%", s.share)).font(.callout.monospacedDigit()).foregroundStyle(Star.ecto)
                    }
                    .frame(minHeight: Star.target).accessibilityElement(children: .combine)
                }
            }
        case .models:
            StarSection(title: "Local models loaded now", symbol: "cpu") {
                Text("Nova runs the local models over the tailnet; this Mac runs none (the owner's rule).").font(.caption).foregroundStyle(.secondary)
                ForEach([("Nova", d?.models?.nova), ("This Mac", d?.models?.local)], id: \.0) { name, m in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(name).font(.headline)
                        if let m, m.data == "live" {
                            if (m.models ?? []).isEmpty { Text("Nothing loaded right now (\(m.host ?? ""))").foregroundStyle(.secondary) }
                            ForEach(m.models ?? [], id: \.name) { x in StarChip(title: x.name, state: .up) }
                        } else { StarMissing(text: m?.why ?? "Not asked yet: ozo's server sent no answer for this host") }
                    }.padding(.vertical, 4)
                }
            }
        case .mcp:
            StarSection(title: "MCP servers", symbol: "point.3.connected.trianglepath.dotted", missing: d?.mcp == nil ? gap("MCP servers") : nil) {
                ForEach(d?.mcp ?? []) { m in
                    StarRow(title: m.name, detail: [m.what, m.transport, m.where].compactMap { $0 }.joined(separator: " · "), tag: m.status, tagColor: m.status == "external" ? Star.violet : Star.ecto) {}
                }
            }
        case .tools:
            StarSection(title: "Tools", symbol: "wrench.and.screwdriver", missing: d?.tools == nil ? gap("tools") : nil, trailing: {
                Text(verbatim: "\(d?.tools?.count ?? 0) in tools.json").font(.caption).foregroundStyle(.secondary)
            }) {
                TextField("Filter tools", text: $filter).textFieldStyle(.roundedBorder).accessibilityLabel("Filter tools")
                ForEach((d?.tools ?? []).filter { filter.isEmpty || BarLogic.score(filter, title: $0.name, extra: $0.about ?? "") > 0 }) { t in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack { Text(t.name).font(.body.monospaced()); Spacer(); Text("\(t.access ?? "") · \(t.runsOn ?? "")").font(.caption).foregroundStyle(.secondary) }
                        if let a = t.about { Text(a).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
                    }.padding(.vertical, 4).accessibilityElement(children: .combine)
                }
            }
        case .spend:
            StarSection(title: "Spend", symbol: "creditcard", missing: d?.spend == nil ? gap("spend") : nil) {
                Text(verbatim: "Candle (Console credits): $\(String(format: "%.2f", d?.spend?.candleUsd ?? 0))").font(.title3.weight(.semibold))
                ForEach(d?.spend?.candle ?? []) { r in
                    HStack { Text(r.name); Spacer(); Text(verbatim: "\(r.at) · \(r.model) · $\(String(format: "%.2f", r.usd))").font(.caption.monospacedDigit()).foregroundStyle(.secondary) }.frame(minHeight: 28)
                }
                Divider().overlay(Star.line)
                Text("Copilot: \(d?.spend?.copilot ?? "unknown")").font(.callout)
                Text("Local models: \(d?.spend?.local ?? "unknown")").font(.callout)
            }
        case .trace:
            StarSection(title: "Traceability", symbol: "point.topleft.down.to.point.bottomright.curvepath", missing: d?.traceability == nil ? gap("traceability") : nil) {
                Text("Which models, scripts and samples made each song (its provenance file).").font(.caption).foregroundStyle(.secondary)
                ForEach(d?.traceability ?? []) { s in
                    HStack {
                        Text(s.song)
                        Spacer()
                        Text(verbatim: "\((s.models ?? []).joined(separator: ", ")) · \(s.scripts ?? 0) scripts · \(s.samples ?? 0) samples (\(s.yours ?? 0) yours)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }.frame(minHeight: Star.target).accessibilityElement(children: .combine)
                }
            }
        }
    }

    private var legend: some View {
        let a = store.data?.agents ?? []
        return Text(verbatim: "\(a.filter { $0.live == "working" }.count) working · \(a.filter { $0.live == "idle" }.count) idle").font(.caption).foregroundStyle(.secondary)
    }
    private func state(_ live: String) -> StarState { live == "working" ? .up : live == "idle" ? .warn : live == "ready" ? .idle : .idle }
    private func ago(_ s: Double) -> String { s < 90 ? "\(Int(s)) s ago" : s < 5400 ? "\(Int(s / 60)) min ago" : s < 172800 ? String(format: "%.1f h ago", s / 3600) : "\(Int(s / 86400)) d ago" }
    private func big(_ n: Double?) -> String { guard let n else { return "?" }; return n >= 1e9 ? String(format: "%.1fB", n / 1e9) : n >= 1e6 ? String(format: "%.1fM", n / 1e6) : String(format: "%.0fk", n / 1e3) }
}

/** The Agents board (one design, auto-applied, 6 Dec 2026): who is at work now first (today's live Claude Code
 *  sessions and subagents, and agents whose files are changing), each with its task large, a lit status light, a
 *  sparkline of activity and its model and cost chips; idle next; quiet and done folded away. */
struct AgentsBoard: View {
    let data: OpsData?
    @State private var showQuiet = false
    @State private var showEnded = false

    var body: some View {
        let agents = data?.agents ?? []
        let sessions = data?.sessions ?? []
        let liveSessions = sessions.filter { $0.live != "ended" }
        let working = agents.filter { $0.live == "working" }
        let idle = agents.filter { $0.live == "idle" || $0.live == "ready" }
        let rest = agents.filter { $0.live == "quiet" || $0.live == "done" }
        let ended = sessions.filter { $0.live == "ended" && $0.lastSec < 86400 }
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .firstTextBaseline) {
                Text("At work now").font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
                Spacer()
                Text(verbatim: "\(liveSessions.count) sessions · \(working.count) agents working").font(.callout).foregroundStyle(.secondary)
            }
            Text("Live from Claude Code's transcripts and the files each agent owns: working means a write in the last few minutes, whatever the hand-kept list says.")
                .font(.caption).foregroundStyle(.secondary)
            if liveSessions.isEmpty && working.isEmpty { Text("Nothing is at work right now.").foregroundStyle(.secondary) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 330), spacing: 12, alignment: .top)], alignment: .leading, spacing: 12) {
                ForEach(liveSessions) { s in sessionCard(s) }
                ForEach(working) { a in agentCard(a) }
            }
            if !idle.isEmpty {
                Text("Idle and ready").font(.headline).padding(.top, 4).accessibilityAddTraits(.isHeader)
                ForEach(idle) { a in agentRow(a) }
            }
            DisclosureGroup(isExpanded: $showEnded) {
                ForEach(ended) { s in sessionRow(s) }
            } label: { Text(verbatim: "Finished today (\(ended.count))").font(.headline) }
            DisclosureGroup(isExpanded: $showQuiet) {
                ForEach(rest) { a in agentRow(a) }
            } label: { Text(verbatim: "Quiet and done (\(rest.count))").font(.headline) }
        }
    }

    // MARK: pieces

    private func glyph(model: String, via: String, cost: String?) -> (String, Color) {
        let t = (model + " " + via).lowercased()
        if cost == "Credits" || t.contains("candle") { return ("flame", Star.amber) }
        if t.contains("copilot") || t.contains("mai ") { return ("paperplane", Star.amber) }
        if t.contains("qwen") || t.contains("ollama") || cost == "Local" { return ("cpu", Star.ecto) }
        return ("sparkle", Star.violet)
    }
    private func costTint(_ c: String?) -> Color { c == "Local" ? Star.ecto : c == "Credits" ? Star.amber : Star.violet }
    private func ago(_ s: Double) -> String { s < 90 ? "\(Int(s)) s ago" : s < 5400 ? "\(Int(s / 60)) min ago" : s < 172800 ? String(format: "%.1f h ago", s / 3600) : "\(Int(s / 86400)) d ago" }
    /** "claude-opus-5-5" → "Opus 5.5". */
    private func model(_ m: String) -> String {
        let parts = m.replacingOccurrences(of: "claude-", with: "").split(separator: "-").map(String.init)
        let words = parts.filter { Int($0) == nil }.map(\.capitalized), nums = parts.filter { Int($0) != nil }
        return (words + (nums.isEmpty ? [] : [nums.joined(separator: ".")])).joined(separator: " ")
    }

    private func card<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        c().padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 16).fill(LinearGradient(colors: [Star.ecto.opacity(0.08), Star.fill], startPoint: .topLeading, endPoint: .bottomTrailing)))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Star.ecto.opacity(0.22)))
    }

    private func sessionCard(_ s: OpsData.Session) -> some View {
        let g = glyph(model: s.model, via: "Claude Code", cost: "Paid")
        return card {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    StarGlyph(symbol: g.0, tint: g.1, size: 34)
                    StarLight(color: s.live == "active" ? Star.ecto : Star.amber, lit: s.live == "active")
                    Text(s.live == "active" ? "working" : "idle").font(.caption.weight(.semibold)).foregroundStyle(s.live == "active" ? Star.ecto : Star.amber)
                    Spacer()
                    StarSpark(values: s.spark ?? [], tint: Star.ecto, label: "replies")
                }
                Text(s.name).font(.title3.weight(.semibold)).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    StarTag(text: model(s.model), tint: Star.violet)
                    StarTag(text: "Paid", tint: costTint("Paid"))
                    StarTag(text: s.kind == "subagent" ? "subagent" : "session", tint: .secondary)
                    Spacer()
                    Text(verbatim: "last write \(ago(s.lastSec))").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func agentCard(_ a: OpsData.Agent) -> some View {
        let g = glyph(model: a.model, via: a.via, cost: a.cost)
        return card {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    StarGlyph(symbol: g.0, tint: g.1, size: 34)
                    StarLight(color: Star.ecto)
                    Text(a.name).font(.headline)
                    Spacer()
                    StarSpark(values: a.spark ?? [], tint: Star.ecto, label: "file changes")
                }
                Text(a.role).font(.title3.weight(.semibold)).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    StarTag(text: a.model, tint: Star.violet)
                    if let c = a.cost { StarTag(text: c, tint: costTint(c)) }
                    Spacer()
                    Text(a.lastSec.map { "files \(ago($0))" } ?? "").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func agentRow(_ a: OpsData.Agent) -> some View {
        let g = glyph(model: a.model, via: a.via, cost: a.cost)
        let color: Color = a.live == "idle" ? Star.amber : a.live == "ready" ? Star.violet : .secondary
        return HStack(spacing: 10) {
            StarGlyph(symbol: g.0, tint: g.1, size: 26)
            StarLight(color: color, lit: a.live == "idle")
            VStack(alignment: .leading, spacing: 1) {
                Text(a.name).font(.body.weight(.medium))
                Text(a.role).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            if let sp = a.spark, sp.contains(where: { $0 > 0 }) { StarSpark(values: sp, tint: color, label: "file changes") }
            Text(a.live).font(.caption).foregroundStyle(color).frame(width: 44, alignment: .trailing)
            StarTag(text: a.model, tint: Star.violet)
            if let c = a.cost { StarTag(text: c, tint: costTint(c)) }
            Text(a.lastSec.map(ago) ?? "–").font(.caption).foregroundStyle(.secondary).frame(width: 74, alignment: .trailing)
        }
        .frame(minHeight: Star.target)
        .accessibilityElement(children: .combine)
    }

    private func sessionRow(_ s: OpsData.Session) -> some View {
        HStack(spacing: 10) {
            StarGlyph(symbol: "sparkle", tint: Star.violet.opacity(0.7), size: 26)
            Text(s.name).lineLimit(1)
            Spacer()
            StarTag(text: s.kind, tint: .secondary)
            Text(verbatim: "\(Int(s.activeMin)) min of work · ended \(ago(s.lastSec))").font(.caption).foregroundStyle(.secondary)
        }
        .frame(minHeight: Star.target)
        .accessibilityElement(children: .combine)
    }
}
