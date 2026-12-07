// Mac only: the Push 2 display needs IOUSBHost, which iOS and iPadOS do not have.
#if os(macOS)
// WebUSB, only as far as the Push 2 display needs it (WKWebView has no WebUSB): find the Push 2, claim interface 0,
// bulk-write to endpoint 0x01. push-mapper's Push2Display drives it through ozo-shim.js's navigator.usb exactly as it
// drives Chrome's. Only Ableton's Push 2 (2982:1967) is offered; there is no device picker because there is no choice.
import Foundation
import IOKit
import IOUSBHost

final class USBBridge {
    static let shared = USBBridge()
    static let allowed: Set<[Int]> = [[0x2982, 0x1967]]

    struct Failure: Error { let name: String; let message: String }

    private let q = DispatchQueue(label: "ozo.usb", qos: .userInteractive)
    private var iface: IOUSBHostInterface?
    private var pipe: IOUSBHostPipe?
    private var claimed: (vid: Int, pid: Int, number: Int)?

    private func service(_ dict: CFMutableDictionary) -> io_service_t {
        IOServiceGetMatchingService(kIOMainPortDefault, dict) // consumes the dictionary
    }
    private func deviceService(vid: Int, pid: Int) -> io_service_t {
        service(IOUSBHostDevice.__createMatchingDictionary(withVendorID: NSNumber(value: vid), productID: NSNumber(value: pid), bcdDevice: nil, deviceClass: nil, deviceSubclass: nil, deviceProtocol: nil, speed: nil, productIDArray: nil).takeRetainedValue())
    }

    /// The allowed devices plugged in now, as the page's USBDevice fields.
    func devices(filters: [[String: Any]]) -> [[String: Any]] {
        var out: [[String: Any]] = []
        for pair in Self.allowed {
            let (vid, pid) = (pair[0], pair[1])
            let wanted = filters.isEmpty || filters.contains { f in
                (f["vendorId"] as? Int).map { $0 == vid } ?? true && (f["productId"] as? Int).map { $0 == pid } ?? true
            }
            guard wanted else { continue }
            let s = deviceService(vid: vid, pid: pid)
            guard s != 0 else { continue }
            let name = IORegistryEntryCreateCFProperty(s, "USB Product Name" as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() as? String
            let maker = IORegistryEntryCreateCFProperty(s, "USB Vendor Name" as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() as? String
            IOObjectRelease(s)
            out.append(["vendorId": vid, "productId": pid, "productName": name ?? "Ableton Push 2", "manufacturerName": maker ?? "Ableton"])
        }
        return out
    }

    /// Claims an interface for exclusive use. Another program holding it (Ableton Live) comes back as NetworkError,
    /// which push-mapper reads as "busy".
    func claim(vid: Int, pid: Int, number: Int, done: @escaping (Failure?) -> Void) {
        q.async { [self] in
            guard Self.allowed.contains([vid, pid]) else { return done(Failure(name: "SecurityError", message: "Only the Push 2 display is bridged.")) }
            if let c = claimed, c == (vid, pid, number), pipe != nil { return done(nil) }
            releaseNow()
            func find() -> io_service_t {
                service(IOUSBHostInterface.__createMatchingDictionary(withVendorID: NSNumber(value: vid), productID: NSNumber(value: pid), bcdDevice: nil, interfaceNumber: NSNumber(value: number), configurationValue: nil, interfaceClass: nil, interfaceSubclass: nil, interfaceProtocol: nil, speed: nil, productIDArray: nil).takeRetainedValue())
            }
            var s = find()
            if s == 0 {
                // Not configured yet: open the device and pick configuration 1, then look again.
                let d = deviceService(vid: vid, pid: pid)
                guard d != 0 else { return done(Failure(name: "NotFoundError", message: "The Push 2 isn't connected.")) }
                defer { IOObjectRelease(d) }
                if let dev = try? IOUSBHostDevice(__ioService: d, options: [], queue: q, interestHandler: nil) {
                    try? dev.__configure(withValue: 1, matchInterfaces: true)
                    dev.destroy()
                }
                for _ in 0..<20 where s == 0 { usleep(50_000); s = find() }
                guard s != 0 else { return done(Failure(name: "NetworkError", message: "The Push 2's display interface isn't available.")) }
            }
            defer { IOObjectRelease(s) }
            do {
                let i = try IOUSBHostInterface(__ioService: s, options: [], queue: q, interestHandler: nil)
                let p = try i.copyPipe(withAddress: 0x01)
                iface = i; pipe = p; claimed = (vid, pid, number)
                done(nil)
            } catch {
                done(Failure(name: "NetworkError", message: "Couldn't claim the interface (\((error as NSError).code)): another app may hold it."))
            }
        }
    }

    /// One bulk OUT transfer to endpoint 1 (the display's). Runs in order on the USB queue.
    func transferOut(endpoint: Int, data: Data, done: @escaping (Result<Int, Failure>) -> Void) {
        q.async { [self] in
            guard endpoint == 1, let pipe else { return done(.failure(Failure(name: "InvalidStateError", message: "The interface isn't claimed."))) }
            var sent = 0
            do {
                try pipe.__sendIORequest(with: NSMutableData(data: data), bytesTransferred: &sent, completionTimeout: 1.0)
                done(.success(sent))
            } catch {
                releaseNow()
                done(.failure(Failure(name: "NetworkError", message: "Transfer failed (\((error as NSError).code)).")))
            }
        }
    }

    func release(done: @escaping () -> Void) { q.async { [self] in releaseNow(); done() } }

    private func releaseNow() {
        pipe = nil
        iface?.destroy()
        iface = nil; claimed = nil
    }
}
#endif
