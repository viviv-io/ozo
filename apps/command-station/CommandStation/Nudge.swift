// The daily designs nudge on the iPhone and iPad: a local notification from starfield itself (no push service), once a
// day at a time the owner sets (10:00 by default), only when designs are waiting: "N designs waiting · top: <title>".
// Tapping it opens Designs on that pass. Permission is asked only when he turns it on; one pending request, one id,
// so it can never fire more than once a day.
#if os(iOS)
import SwiftUI
import UserNotifications

@MainActor
final class DailyNudge: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = DailyNudge()
    private static let id = "starfield.designs.daily"
    @AppStorage("nudge.enabled") var enabled = false { didSet { objectWillChange.send(); reschedule() } }
    @AppStorage("nudge.minutes") var minutes = 600 { didSet { objectWillChange.send(); reschedule() } } // 10:00
    private var last: (count: Int, top: (pass: String, title: String)?) = (0, nil)

    override init() { super.init(); UNUserNotificationCenter.current().delegate = self }

    /** Turning it on asks for permission once; a refusal turns it back off. */
    func turnOn() async {
        let ok = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        enabled = ok
    }
    func update(count: Int, top: (pass: String, title: String)?) { last = (count, top); reschedule() }

    private func reschedule() {
        let c = UNUserNotificationCenter.current()
        c.removePendingNotificationRequests(withIdentifiers: [Self.id])
        if enabled { c.setBadgeCount(last.count) } else { c.setBadgeCount(0) }
        guard enabled, last.count > 0 else { return }
        let n = UNMutableNotificationContent()
        n.title = "\(last.count) design\(last.count == 1 ? "" : "s") waiting"
        if let t = last.top { n.body = "top: \(t.title)"; n.userInfo = ["pass": t.pass] }
        n.threadIdentifier = "designs"
        var when = DateComponents(); when.hour = minutes / 60; when.minute = minutes % 60
        c.add(UNNotificationRequest(identifier: Self.id, content: n, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: true)))
    }

    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
        let pass = r.notification.request.content.userInfo["pass"] as? String
        await MainActor.run { if let pass, let s = Station.current { s.openPass(pass) } else { Station.current?.place = .picks } }
    }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .list] }
}

/** Settings for the nudge: on or off, and the time. */
struct NudgeSettings: View {
    @ObservedObject var nudge = DailyNudge.shared
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Daily designs nudge").font(.headline)
            Toggle("Remind me once a day when designs are waiting", isOn: Binding(get: { nudge.enabled }, set: { on in if on { Task { await nudge.turnOn() } } else { nudge.enabled = false } }))
                .frame(minHeight: 44)
            DatePicker("Time", selection: Binding(
                get: { Calendar.current.date(bySettingHour: nudge.minutes / 60, minute: nudge.minutes % 60, second: 0, of: Date()) ?? Date() },
                set: { d in let c = Calendar.current.dateComponents([.hour, .minute], from: d); nudge.minutes = (c.hour ?? 10) * 60 + (c.minute ?? 0) }),
                displayedComponents: .hourAndMinute).disabled(!nudge.enabled).frame(minHeight: 44)
        }
    }
}
#endif
