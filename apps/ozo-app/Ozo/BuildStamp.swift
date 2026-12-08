// The branch@commit stamp: which branch and commit this app was built from ("dev＠1a2b3c4"), and "· 3 behind" when
// GitHub's copy of that branch has moved past it. Quiet: a small dim label in the Mac window's title bar and in the
// bottom corner on iPhone and iPad; it never takes a click. The build bakes VivivBranch and VivivCommit into
// Info.plist (devhot and the install script pass VIVIV_BRANCH and VIVIV_COMMIT); the server's GET /api/checkout says
// how far behind origin that commit is (modules/checkout). No server answer: the stamp shows what the build knows.
import Foundation

enum BuildStamp {
    static func info(_ key: String, _ bundle: Bundle = .main) -> String {
        ((bundle.object(forInfoDictionaryKey: key) as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    static var branch: String { info("VivivBranch") }
    static var commit: String { info("VivivCommit") }
    /** Where this app's code lives, so only commits touching it count as behind (and, for starfield, which repo). */
    static let path = "apps/ozo-app"
    static let repo: String? = nil

    struct Report: Decodable, Equatable {
        struct App: Decodable, Equatable { let commit: String; let behind: Int? }
        let branch: String?; let head: String?; let behind: Int?; let app: App?
    }

    /// The words. The build's own branch and commit come first; the server fills in what the build doesn't know.
    /// Behind: the app's commit against origin when the server knows it, else the server checkout's own lag.
    static func text(branch: String, commit: String, report r: Report?) -> String {
        let b = branch.isEmpty ? (r?.branch ?? "") : branch
        let c = String((commit.isEmpty ? (r?.head ?? "") : commit).prefix(7))
        guard !b.isEmpty || !c.isEmpty else { return "" }
        var s = b.isEmpty ? c : c.isEmpty ? b : "\(b)＠\(c)"
        let behind = commit.isEmpty ? r?.behind : (r?.app?.behind ?? r?.behind)
        if let n = behind, n > 0 { s += " · \(n) behind origin" }
        return s
    }

    static func checkURL(base: URL?, commit: String, path: String? = nil, repo: String? = nil) -> URL? {
        guard let base, var c = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        c.path = "/api/checkout"; c.fragment = nil
        var q: [URLQueryItem] = []
        if !commit.isEmpty { q.append(URLQueryItem(name: "commit", value: commit)) }
        if let path { q.append(URLQueryItem(name: "path", value: path)) }
        if let repo { q.append(URLQueryItem(name: "repo", value: repo)) }
        c.queryItems = q.isEmpty ? nil : q
        return c.url
    }

    static func fetch(base: URL?) async -> Report? {
        guard let u = checkURL(base: base, commit: commit, path: path, repo: repo) else { return nil }
        var r = URLRequest(url: u, timeoutInterval: 5); r.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (d, resp) = try? await URLSession.shared.data(for: r), (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(Report.self, from: d)
    }
}

#if canImport(SwiftUI) && !OZO_LOGIC_TEST
import SwiftUI

/// The stamp's text, refreshed every minute (and at once when the app comes back to the front).
@MainActor final class StampModel: ObservableObject {
    static let shared = StampModel()
    @Published private(set) var text = BuildStamp.text(branch: BuildStamp.branch, commit: BuildStamp.commit, report: nil)
    private var timer: Timer?
    func start(base: @escaping () -> URL?) {
        guard timer == nil else { return }
        let tick: () -> Void = { [weak self] in _ = Task { @MainActor in
            let r = await BuildStamp.fetch(base: base())
            self?.text = BuildStamp.text(branch: BuildStamp.branch, commit: BuildStamp.commit, report: r)
        } }
        tick()
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { _ in tick() }
    }
}

struct StampLabel: View {
    @ObservedObject var model = StampModel.shared
    var body: some View {
        if !model.text.isEmpty {
            Text(model.text)
                .font(.system(size: 10, weight: .regular, design: .monospaced))
                .foregroundStyle(.white.opacity(0.42))
                .lineLimit(1)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .allowsHitTesting(false)
                .accessibilityLabel("Build \(model.text)")
        }
    }
}
#endif
