# Performance HUD (`modules/hud`)

A mini version of the machine-performance screens: a small overlay that docks to a corner (or floats), folds to a
one-line strip, and remembers where it was (`ozo.hud.v1` in this browser).

| Reading | From |
|---|---|
| Audio load | `AudioContext.renderCapacity` where the browser has it (Chrome), else the clock-drift estimate (`modules/bus` CpuMeter) |
| Dropouts | seconds where the audio clock lost more than 5 ms against the wall clock, plus the browser's own underrun count where it reports one |
| Frame rate, long tasks | requestAnimationFrame; `longtask` entries (Chrome), else frames over 50 ms |
| Memory | `performance.memory` (Chromium only) |
| Voices | every Instruments host: each engine's sounding voices (PolyEngine `activeVoices()`, else held notes) |
| Bus loudness | an approximate momentary and short-term LUFS on the master, only once the bus has started (the HUD never starts audio) |
| Under the hood | maia-ui `AudioStatsReadout` (the same piece viviv.io and ozo fm use): sample rate, base and output latency, render quantum, 32-bit float, channels, context state, downloads, memory, cores, isolation, and the measured status lines; Simple and Full, remembered |
| Machine (dev) | `/api/hud/machine`: CPU % (os.cpus deltas), load average, memory (`vm_stat`), GPU (`ioreg`), the virtual station's running streams. Dev server only, loopback only, GET only |

Files: `stats.ts` (pure maths, tested), `probes.ts` (browser collectors and the voice/context hub), `Hud.tsx` (the
overlay, on maia-ui's DockPanel), `ozo.ts` (the bus hookup), `server.ts` (the machine route).

## The shortcut: ⌘⇧. (Ctrl+Shift+. elsewhere)

Rebindable in the Keyboard shortcuts sheet. Why this one:
- Shift+Esc (Chrome's task manager) is taken by Chrome itself; F3 (game overlays) is find-next in browsers;
  Ctrl+Shift+P is Firefox's private window; Cmd+Option+I is devtools; Ctrl/Cmd+Shift+M is Chrome's profile switcher.
- ⌘⇧. is free in Chrome, Safari and Firefox and in ozo (checked against every registered key in
  `modules/shortcuts`); its only macOS meaning (show hidden files) lives in Finder and file dialogs, not in a page.
- It works with a modifier, so it fires even on the pages that own the bare keys (Instruments, Keys, the tracker).

On a phone: the "Performance" chip at the bottom of the tool rail, or Performance HUD in fetef (⌘K).
