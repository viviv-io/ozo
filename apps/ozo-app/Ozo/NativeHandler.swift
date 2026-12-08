// The one message handler ("ozoNative") behind ozo-shim.js: Web MIDI, and on the Mac the Push 2 display's WebUSB.
// Every call is checked against the calling frame's origin; only ozo's own pages get an answer.
import WebKit

final class NativeHandler: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "ozoNative"

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard Origin.isOwn(message.frameInfo.securityOrigin) else { return replyHandler(nil, "SecurityError: not ozo's own page") }
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else { return replyHandler(nil, "TypeError: bad message") }
        let midi = MIDIBridge.shared
        #if os(macOS)
        let usb = USBBridge.shared
        func int(_ k: String) -> Int { (body[k] as? NSNumber)?.intValue ?? 0 }
        #endif
        switch op {
        case "midiAccess":
            if let w = message.webView { midi.subscribe(w) }
            replyHandler(midi.snapshot, nil)
        case "midiSend":
            let bytes = (body["data"] as? [NSNumber])?.map { UInt8(truncatingIfNeeded: $0.intValue) } ?? []
            let ok = midi.send(to: body["id"] as? String ?? "", bytes: bytes)
            replyHandler(ok, ok ? nil : "InvalidStateError: that output is gone")
        #if os(iOS)
        // The Push 2 display bridge is Mac only (IOUSBHost): no USB devices here.
        case "usbDevices":
            replyHandler([Any](), nil)
        #else
        case "usbDevices":
            replyHandler(usb.devices(filters: body["filters"] as? [[String: Any]] ?? []), nil)
        case "usbClaim":
            usb.claim(vid: int("vendorId"), pid: int("productId"), number: int("interface")) { f in
                DispatchQueue.main.async { f.map { replyHandler(nil, "\($0.name): \($0.message)") } ?? replyHandler(true, nil) }
            }
        case "usbOut":
            guard let b64 = body["b64"] as? String, let data = Data(base64Encoded: b64) else { return replyHandler(nil, "TypeError: no data") }
            usb.transferOut(endpoint: int("endpoint"), data: data) { r in
                DispatchQueue.main.async {
                    switch r { case .success(let n): replyHandler(n, nil); case .failure(let f): replyHandler(nil, "\(f.name): \(f.message)") }
                }
            }
        case "usbRelease":
            usb.release { DispatchQueue.main.async { replyHandler(true, nil) } }
        #endif
        #if OZO_ISLAND
        // ozo island's icon: {op: "appIcon"} answers "horizon" or "palm"; {op: "appIcon", set: "palm"} switches it.
        case "appIcon":
            if let want = body["set"] as? String { IslandIcon.set(want) { v, e in replyHandler(v, e) } } else { replyHandler(IslandIcon.current, nil) }
        #endif
        default:
            replyHandler(nil, "NotSupportedError: \(op)")
        }
    }
}
