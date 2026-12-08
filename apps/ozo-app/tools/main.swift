// Tests for the app's pure logic (the MIDI stream parser, origins, titles). Run: tools/test-logic.sh
import Foundation
var failed = 0, passed = 0
func check(_ name: String, _ ok: Bool) { if ok { passed += 1 } else { failed += 1; print("✗ \(name)") } }

do {
    var p = MIDIStreamParser()
    check("note on", p.feed([0x90, 60, 100]) == [[0x90, 60, 100]])
    check("running status", p.feed([62, 90, 64, 0]) == [[0x90, 62, 90], [0x90, 64, 0]])
    check("split across packets", p.feed([0xB0, 7]) == [] && p.feed([127]) == [[0xB0, 7, 127]])
    check("program change is 2 bytes", p.feed([0xC1, 5, 6]) == [[0xC1, 5], [0xC1, 6]])
    check("realtime inside a message", p.feed([0x80, 0xF8, 60, 0]) == [[0xF8], [0x80, 60, 0]])
    check("sysex whole", p.feed([0xF0, 0x00, 0x21, 0x1D, 0xF7]) == [[0xF0, 0x00, 0x21, 0x1D, 0xF7]])
    check("sysex across packets", p.feed([0xF0, 1, 2]) == [] && p.feed([3, 0xF7]) == [[0xF0, 1, 2, 3, 0xF7]])
    check("clock in sysex", p.feed([0xF0, 1, 0xF8, 2, 0xF7]) == [[0xF8], [0xF0, 1, 2, 0xF7]])
    check("status ends unterminated sysex", p.feed([0xF0, 1, 0x90, 60, 1]) == [[0x90, 60, 1]])
    check("no running status after sysex", p.feed([0xF0, 0xF7, 60, 1]) == [[0xF0, 0xF7]])
    check("stray data ignored", { var q = MIDIStreamParser(); return q.feed([1, 2, 3]) == [] }())
    check("song position 3 bytes", p.feed([0xF2, 1, 2]) == [[0xF2, 1, 2]])
    check("tune request 1 byte", p.feed([0xF6]) == [[0xF6]])
    check("pitch bend", p.feed([0xE0, 0, 64]) == [[0xE0, 0, 64]])
}
do {
    typealias R = BuildStamp.Report
    let r = R(branch: "dev", head: "bbbbbbb22", behind: 0, app: .init(commit: "aaaaaaa11", behind: 3))
    check("stamp: build and behind", BuildStamp.text(branch: "dev", commit: "aaaaaaa1111", report: r) == "dev＠aaaaaaa · 3 behind origin")
    check("stamp: level", BuildStamp.text(branch: "main", commit: "abcdef0123", report: R(branch: "main", head: "abcdef012", behind: 0, app: .init(commit: "abcdef012", behind: 0))) == "main＠abcdef0")
    check("stamp: no server", BuildStamp.text(branch: "dev", commit: "abcdef0123", report: nil) == "dev＠abcdef0")
    check("stamp: build knows nothing, server does", BuildStamp.text(branch: "", commit: "", report: R(branch: "dev", head: "1234567aa", behind: 2, app: nil)) == "dev＠1234567 · 2 behind origin")
    check("stamp: nothing known", BuildStamp.text(branch: "", commit: "", report: nil) == "")
    check("stamp: app commit unknown to the server falls back to its lag", BuildStamp.text(branch: "dev", commit: "abcdef0", report: R(branch: "dev", head: "x", behind: 1, app: .init(commit: "abcdef0", behind: nil))) == "dev＠abcdef0 · 1 behind origin")
    check("stamp url", BuildStamp.checkURL(base: URL(string: "https://h.ts.net:5857/#/daw"), commit: "abc1234", path: "apps/ozo-app")?.absoluteString == "https://h.ts.net:5857/api/checkout?commit=abc1234&path=apps/ozo-app")
}
do {
    check("dev origin is own", Origin.isOwn(URL(string: "http://127.0.0.1:5847/#/daw")))
    check("api origin is own", Origin.isOwn(URL(string: "http://localhost:47137/api/health")))
    check("offline origin is own", Origin.isOwn(URL(string: "http://127.0.0.1:47138/")))
    check("other port is not own", !Origin.isOwn(URL(string: "http://127.0.0.1:1112/")))
    check("web is not own", !Origin.isOwn(URL(string: "https://ozo.viviv.io/")))
    check("file is not own", !Origin.isOwn(URL(string: "file:///etc/hosts")))
    check("title from route", Origin.title(page: "ozo", url: URL(string: "http://127.0.0.1:5847/#/instruments")) == "Instruments")
    check("senes second window", Origin.title(page: "", url: URL(string: "http://127.0.0.1:5847/#/daw?pane=arrangement")) == "senes · Arrangement")
    check("page title wins", Origin.title(page: "Holo Lab", url: URL(string: "http://127.0.0.1:5847/holo-lab.html")) == "Holo Lab")
    check("home title", Origin.title(page: "ozo", url: URL(string: "http://127.0.0.1:5847/")) == "ozo")
    check("frame key per route", Origin.frameKey(URL(string: "http://127.0.0.1:5847/#/daw?pane=session")) == "ozo.window.daw")
    check("tailnet name kept", Origin.clean("https://Box.tail0abc.ts.net:5847/") == "box.tail0abc.ts.net")
    check("tailnet name trailing dot", Origin.clean("box.tail0abc.ts.net.") == "box.tail0abc.ts.net")
    check("non-tailnet name refused", Origin.clean("example.com") == "" && Origin.clean("127.0.0.1") == "")
    let tn: Set<String> = ["box.tail0abc.ts.net"]
    check("device: dev server over tailnet is own", Origin.isOwn(URL(string: "https://box.tail0abc.ts.net:5847/#/daw"), hosts: tn, extraPort: nil))
    check("device: offline build over tailnet is own", Origin.isOwn(URL(string: "https://box.tail0abc.ts.net:47138/"), hosts: tn, extraPort: nil))
    check("device: other tailnet port is not own", !Origin.isOwn(URL(string: "https://box.tail0abc.ts.net:1112/"), hosts: tn, extraPort: nil))
    check("device: other machine is not own", !Origin.isOwn(URL(string: "https://nova.tail0abc.ts.net:5847/"), hosts: tn, extraPort: nil))
    check("frame key home", Origin.frameKey(URL(string: "http://127.0.0.1:5847/")) == "ozo.window.home")
}
print(failed == 0 ? "✓ \(passed) passed" : "✗ \(failed) failed, \(passed) passed")
if failed > 0 { exit(1) }
