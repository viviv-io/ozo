# punup (code: `modules/mess`): the mess tool

A DJ-style performance FX pop for messing with whatever is playing, live. It sits as an insert on any bus channel (the
master by default, or a channel picked from its menu) and is built only from ozo's own effects: every kerek effect,
yoyoy (the tape looper), dilid (stretch), beleb (dynamic EQ) and a limiter last. nobon drives all of it.

## Moves (hold to engage, let go to release)

| Key | Move | Side |
|---|---|---|
| 1 | Repeat (beat repeat, 1/4 to 1/32) | mix |
| 2 | Triplet repeat (1/4T to 1/16T) | mix |
| 3 | Low sweep (low-pass with resonance) | mix |
| 4 | High sweep (high-pass with resonance) | mix |
| 5 | Echo throw (tail stays after release) | mix |
| 6 | Verb throw (tail stays) | mix |
| 7 | Reverse slice | mix |
| 8 | Gate (trance gate) | mix |
| 9 | Crush (bits and rate) | mix |
| 0 | Wash (verb, cloud, low-pass) | mix |
| - | Loop (catch the last beat on tape) | tape |
| = | Tape stop | tape |
| Shift+9 | Spin-back | tape |
| Shift+0 | Half speed | tape |
| Shift+- | Tape reverse | tape |
| Shift+= | Scrub (pad y = speed) | tape |
| Shift+Backspace | Back to dry (everything, tails cut in 80 ms) | |

Hold two and they stack. The XY pad morphs the held move, or two moves with equal-power. Keys follow the physical key
(`KeyboardEvent.code`), so they work on any layout; on pages that use the keyboard (keys, tracker) they work only with
focus inside the pop. MIDI: notes from C1 (36) play the moves in this order; every control has MIDI learn.

## Timing

While a transport runs (Live Link by default, or the demo loop), presses land on the next beat or bar (chosen in
Quantise); a press up to 1/16 late still counts as on the line. Releases land on the next 1/16. Free-running when the
transport stops. The performance lane records punch-ins on a 1/16 grid and replays them every 8 bars; `laneFromTakes`
turns it into a tikit lane (target `punup`).

## Transitions (nobon at the heart)

Riser, Drop slam, Washout, Breakdown, Tape down, Glitch-out, Into silence and back, plus nobon's filter drop, crush-out,
space-out, reverse swell and drop-in. Bars 1, 2, 4, 8 or 16. Run starts it on the next bar; "Ride it" moves it by hand.

**What nobon already had:** macros as mapping lists with curves, summed and clamped when several move one param; hold
pads that glide back; ramps with hold, snap or return; transitions launched on beats; the stage rack and its macros;
the stage transitions (riser, washout, tape stop, crush-out, filter drop, space-out, reverse swell, drop-in).

**What punup adds on top (nobon itself is unchanged):** four transitions (drop slam, breakdown, glitch-out, into
silence and back) with their macros; one macro per move, plus a centred speed nudge; a beat clock and a schedule that
runs presses, releases and launches on the audio thread every 32 frames; the quantiser; the ride; the transition
position and every move published on the motion bus (`kind: 'punch'` with move and stutter rate, `kind: 'transition'`)
for folof.

New DSP here only where none of ours did the job: the beat repeat (`mess.repeat`), the gate (`mess.gate`) and the
throw wrapper (`mess.throw.*`, a send into an inner effect whose tail rings after release and can be killed).

## Safety

The limiter (ceiling -1 dBFS) is last; after it a hard clamp counts any sample that still gets through. A NaN zeroes the
block and goes dry. Feedback and resonance are clamped per slot (`CLAMPS`). Every param smooths over 20 ms; engages and
releases are tested for clicks. Performance mode and Reduce Motion calm its visuals.

## Files

- `core.ts`: the clock, the repeat, the gate and the throw effects.
- `rack.ts`: the rack, the clamps, the 16 moves, the macros and the transitions.
- `host.ts`: the audio-thread core (rack, nobon, clock, schedule, safety, messages). Tested sample for sample.
- `worklet.ts`, `node.ts`, `register.ts`: the AudioWorklet, the bus insert and Playground ports (in, a gate per move, out).
- `store.ts`: the page side (target, transport, quantise, MIDI, the lane, motion events, prefs).
- `record.ts`: the performance lane.
- `Panel.tsx`, `mess.css`: the pop (maia-ui DockWindow id `mess` in the one DockDeck `ozo.dock.v1`).
- `PunupDemo.tsx`, `entry.tsx`, `demo.html`: the standalone page with a test loop.
- `tools/check.ts`: the headless ear-proxy and eye check (`bun modules/mess/tools/check.ts`).

## ozo fm

ozo fm can host it behind a dev flag without shipping it: in a dev build, `localStorage['ozo.fm.punup'] = '1'` and
mount `PunupPop` (`FmPunup` in `fmHook.tsx`; Alt+P shows or hides it). Nothing in fm's own files changes.
