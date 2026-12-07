// Which processes are playing sound right now: CoreAudio's own per-process list (macOS 14+), and whether the default
// output device is running at all. Prints JSON: {"deviceRunning": bool, "playing": [{"pid": n}]}.
// Used by the privacy check (claim 7): a muted station browser never opens an output, so it never shows up here.
import CoreAudio
import Foundation

func addr(_ sel: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: sel, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}
func u32(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> UInt32? {
  var a = addr(sel); var v: UInt32 = 0; var size = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &v) == noErr ? v : nil
}
func ids(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> [AudioObjectID] {
  var a = addr(sel); var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(obj, &a, 0, nil, &size) == noErr, size > 0 else { return [] }
  var list = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  return AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &list) == noErr ? list : []
}
let system = AudioObjectID(kAudioObjectSystemObject)
let dev = u32(system, kAudioHardwarePropertyDefaultOutputDevice) ?? 0
let running = (u32(dev, kAudioDevicePropertyDeviceIsRunningSomewhere) ?? 0) != 0
var playing: [[String: Any]] = []
for p in ids(system, kAudioHardwarePropertyProcessObjectList) {
  guard (u32(p, kAudioProcessPropertyIsRunningOutput) ?? 0) != 0 else { continue }
  var a = addr(kAudioProcessPropertyPID); var pid: pid_t = 0; var size = UInt32(MemoryLayout<pid_t>.size)
  guard AudioObjectGetPropertyData(p, &a, 0, nil, &size, &pid) == noErr else { continue }
  playing.append(["pid": Int(pid)])
}
let out: [String: Any] = ["deviceRunning": running, "playing": playing]
print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
