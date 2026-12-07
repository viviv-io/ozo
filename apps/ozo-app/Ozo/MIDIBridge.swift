// Web MIDI for ozo's pages, backed by CoreMIDI. WKWebView has no Web MIDI, so ozo-shim.js gives the page
// navigator.requestMIDIAccess and talks to this over the "ozoNative" message handler. Access is granted at once,
// SysEx included, for ozo's own origin only (no prompt): like Chrome's Web MIDI after you allowed it.
// Every input is listened to; messages go only to the web views that asked for access.
import CoreMIDI
import WebKit

final class MIDIBridge {
    static let shared = MIDIBridge()

    struct Port: Equatable { let id: String; let name: String; let manufacturer: String }

    private var client = MIDIClientRef()
    private var inPort = MIDIPortRef()
    private var outPort = MIDIPortRef()
    private var started = false
    private let lock = NSLock()
    /// refCon token -> (endpoint id, parser). Read on CoreMIDI's thread, written on main, under `lock`.
    private var sources: [Int: (id: String, parser: MIDIStreamParser)] = [:]
    private var connected: [MIDIEndpointRef: Int] = [:]
    private var nextToken = 1
    private let sendQueue = DispatchQueue(label: "ozo.midi.send", qos: .userInteractive)
    /// Web views that asked for access (weak).
    private let subscribers = NSHashTable<WKWebView>.weakObjects()
    private var pending: [[Any]] = []
    private var flushScheduled = false
    private(set) var inputs: [Port] = []
    private(set) var outputs: [Port] = []

    /// Starts CoreMIDI the first time a page asks.
    func start() {
        guard !started else { return }
        started = true
        MIDIClientCreateWithBlock("ozo" as CFString, &client) { [weak self] note in
            if note.pointee.messageID == .msgSetupChanged { DispatchQueue.main.async { self?.refresh(notify: true) } }
        }
        MIDIInputPortCreateWithBlock(client, "ozo in" as CFString, &inPort) { [weak self] list, refCon in
            self?.received(list, token: Int(bitPattern: refCon))
        }
        MIDIOutputPortCreate(client, "ozo out" as CFString, &outPort)
        refresh(notify: false)
    }

    func subscribe(_ web: WKWebView) { start(); subscribers.add(web) }

    var snapshot: [String: Any] {
        ["inputs": inputs.map(Self.json), "outputs": outputs.map(Self.json)]
    }
    private static func json(_ p: Port) -> [String: Any] { ["id": p.id, "name": p.name, "manufacturer": p.manufacturer] }

    // MARK: devices

    private static func string(_ o: MIDIObjectRef, _ key: CFString) -> String {
        var s: Unmanaged<CFString>?
        guard MIDIObjectGetStringProperty(o, key, &s) == noErr, let v = s?.takeRetainedValue() else { return "" }
        return v as String
    }
    private static func port(_ e: MIDIEndpointRef) -> Port {
        var uid: MIDIUniqueID = 0
        MIDIObjectGetIntegerProperty(e, kMIDIPropertyUniqueID, &uid)
        var name = string(e, kMIDIPropertyDisplayName)
        if name.isEmpty { name = string(e, kMIDIPropertyName) }
        return Port(id: String(uid), name: name, manufacturer: string(e, kMIDIPropertyManufacturer))
    }

    /// Lists sources and destinations, listens to every new source, and tells the pages when the list changed.
    private func refresh(notify: Bool) {
        var ins: [Port] = [], outs: [Port] = []
        var live = Set<MIDIEndpointRef>()
        for i in 0..<MIDIGetNumberOfSources() {
            let e = MIDIGetSource(i)
            let p = Self.port(e)
            ins.append(p); live.insert(e)
            if connected[e] == nil {
                lock.lock()
                let t = nextToken; nextToken += 1
                sources[t] = (p.id, MIDIStreamParser())
                lock.unlock()
                connected[e] = t
                MIDIPortConnectSource(inPort, e, UnsafeMutableRawPointer(bitPattern: t))
            }
        }
        for (e, t) in connected where !live.contains(e) {
            MIDIPortDisconnectSource(inPort, e)
            lock.lock(); sources[t] = nil; lock.unlock()
            connected[e] = nil
        }
        for i in 0..<MIDIGetNumberOfDestinations() { outs.append(Self.port(MIDIGetDestination(i))) }
        let changed = ins != inputs || outs != outputs
        inputs = ins; outputs = outs
        if notify && changed { broadcast("window.__ozoMIDI&&__ozoMIDI.devices(\(Self.encode(snapshot)))") }
    }

    // MARK: in

    private func received(_ list: UnsafePointer<MIDIPacketList>, token: Int) {
        var batch: [[Any]] = []
        lock.lock()
        if var s = sources[token] {
            for p in list.unsafeSequence() {
                let len = Int(p.pointee.length)
                let raw = UnsafeRawPointer(p) + MemoryLayout<MIDIPacket>.offset(of: \MIDIPacket.data)!
                for m in s.parser.feed(UnsafeRawBufferPointer(start: raw, count: len)) { batch.append([s.id, m.map(Int.init)]) }
            }
            sources[token] = s
        }
        lock.unlock()
        guard !batch.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in self?.queue(batch) }
    }
    private func queue(_ batch: [[Any]]) {
        pending.append(contentsOf: batch)
        guard !flushScheduled else { return }
        flushScheduled = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let all = pending; pending = []; flushScheduled = false
            broadcast("window.__ozoMIDI&&__ozoMIDI.recv(\(Self.encode(all)))")
        }
    }
    private func broadcast(_ js: String) {
        for w in subscribers.allObjects { w.evaluateJavaScript(js, completionHandler: nil) }
    }
    static func encode(_ v: Any) -> String {
        (try? JSONSerialization.data(withJSONObject: v)).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
    }

    // MARK: out

    /// Sends one message (SysEx included) to the destination with this id, in order, off the main thread.
    func send(to id: String, bytes: [UInt8]) -> Bool {
        guard let uid = MIDIUniqueID(id), !bytes.isEmpty else { return false }
        var obj = MIDIObjectRef(), type = MIDIObjectType.other
        guard MIDIObjectFindByUniqueID(uid, &obj, &type) == noErr, type == .destination || type == .externalDestination else { return false }
        let dest = MIDIEndpointRef(obj), port = outPort
        sendQueue.async {
            let size = max(1024, bytes.count + 256)
            let buf = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: 8)
            defer { buf.deallocate() }
            let list = buf.bindMemory(to: MIDIPacketList.self, capacity: 1)
            var pkt = MIDIPacketListInit(list)
            // One packet holds at most 65535 bytes; longer SysEx goes in pieces.
            var o = 0
            while o < bytes.count {
                let n = min(65535 - 256, bytes.count - o)
                bytes.withUnsafeBufferPointer { b in pkt = MIDIPacketListAdd(list, size, pkt, 0, n, b.baseAddress! + o) }
                MIDISend(port, dest, list)
                o += n
                if o < bytes.count { pkt = MIDIPacketListInit(list) }
            }
        }
        return true
    }
}
