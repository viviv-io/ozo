// Splits a raw MIDI 1.0 byte stream (as CoreMIDI packets deliver it) into whole messages, the way Web MIDI hands
// them to a page: one message per event, running status expanded, SysEx gathered from F0 to F7 (even across packets),
// real-time bytes (F8 to FF) passed through at once even in the middle of another message. Pure, no CoreMIDI.

struct MIDIStreamParser {
    private var running: UInt8 = 0
    private var cur: [UInt8] = []
    private var need = 0
    private var sysex: [UInt8] = []
    private var inSysex = false
    /// Longest SysEx kept; anything longer is dropped (a stuck stream must not grow without end).
    static let maxSysex = 1 << 20

    mutating func feed<S: Sequence>(_ bytes: S) -> [[UInt8]] where S.Element == UInt8 {
        var out: [[UInt8]] = []
        for b in bytes {
            if b >= 0xF8 { out.append([b]); continue }
            if b == 0xF0 { inSysex = true; sysex = [b]; cur = []; running = 0; continue }
            if b == 0xF7 {
                if inSysex { sysex.append(b); out.append(sysex) }
                inSysex = false; sysex = []
                continue
            }
            if inSysex {
                if b < 0x80 {
                    if sysex.count < Self.maxSysex { sysex.append(b) } else { inSysex = false; sysex = [] }
                    continue
                }
                inSysex = false; sysex = [] // a status byte ends an unterminated SysEx; it is dropped
            }
            if b >= 0x80 {
                let n = Self.length(b)
                running = b < 0xF0 ? b : 0
                if n == 1 { out.append([b]); cur = []; continue }
                cur = [b]; need = n
                continue
            }
            if cur.isEmpty {
                guard running != 0 else { continue } // a stray data byte
                cur = [running]; need = Self.length(running)
            }
            cur.append(b)
            if cur.count == need { out.append(cur); cur = [] }
        }
        return out
    }

    /// Bytes in a message that starts with this status byte.
    static func length(_ s: UInt8) -> Int {
        switch s & 0xF0 {
        case 0xC0, 0xD0: return 2
        case 0x80, 0x90, 0xA0, 0xB0, 0xE0: return 3
        default: break
        }
        switch s { case 0xF1, 0xF3: return 2; case 0xF2: return 3; default: return 1 }
    }
}
