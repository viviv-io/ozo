# sequencer: the shared arpeggiator and step sequencer

ozo's arp and step sequencer, shared by every synth page, Generate's voices and the broadcast stream commands.
Plain TypeScript: no React and no Web Audio in the core, so it runs the same in a page, on the server and in `bun test`.
It drives any engine that has `noteOn(note, velocity, at)` and `noteOff(note, at)` (the `SynthEngine` contract in
`modules/synths/engine/types.ts`). It never changes an engine folder.

| File | What |
|---|---|
| `clock.ts` | `Clock`, `InternalClock`, `ExternalClock`, note divisions (`RATES`, `rateBeats`), swing (`swungBeat`) |
| `scheduler.ts` | `Scheduler` (lookahead, note ledger, no hanging notes), `NoteTarget`, `engineTarget`, timers |
| `grid.ts` | A source's place on the step grid (internal) |
| `arp.ts` | `Arp`, `arpOrder`, `ArpSettings` |
| `steps.ts` | `Steps`, `Pattern`, `Lane`, `Step`, `quantise` (scale lock), conditions, `SCALE_CHOICES` |
| `rng.ts` | Seeded, order-free randomness (probability, random arp) |
| `index.ts` | `createSequencer` and every export |
| `vectors.ts` | Arp order test vectors |

## Use it

```ts
import { createSequencer, engineTarget } from '../sequencer';   // from modules/<x>/

const engine = threeOsc;                     // any SynthEngine
const ctx = engine.start();                  // from a click
const seq = createSequencer({
  target: engineTarget(engine),              // engines with `context` get exact times; others a timer
  now: () => ctx.currentTime,                // same time base as the engine
  bpm: 120,
});

// Arp: keys in, notes out
seq.arp.set({ mode: 'up-down', octaves: 2, rate: '1/16', gate: 70, latch: true });
seq.arp.press(60, 0.9); seq.arp.press(64); seq.arp.press(67);
seq.start();
seq.arp.release(60);

// Steps
const lane = seq.steps.addLane({ rate: '1/16', length: 16 });
seq.steps.setStep(lane, 0, { on: true, note: 36, accent: true });
seq.steps.setStep(lane, 3, { on: true, note: 39, slide: true, probability: 0.5 });
seq.steps.setScale({ root: 9, scale: 'minor' });       // A minor, theory scale ids

seq.setTempo(174); seq.setSwing(58);
seq.stop();                                            // every sounding note gets its note-off
```

### Public API

```ts
createSequencer(o: {
  target: NoteTarget; targets?: Record<string, NoteTarget>; now?: () => number; clock?: Clock; bpm?: number;
  timer?: Timer; tickMs?: number /* 25 */; window?: number /* 0.12 s */; arp?: Partial<ArpSettings>; pattern?: PatternInput;
}): Sequencer

interface Sequencer {
  arp: Arp; steps: Steps; scheduler: Scheduler; clock: Clock; running: boolean;
  start(opts?: { lead?: number; quantize?: number }): void;   // quantize: beats, when following (4 = next bar)
  stop(): void;
  setTempo(bpm: number): void;          // applies after the notes already sent, so none of them move
  setSwing(pct: number): void;          // 50 straight .. 75
  follow(clock: Clock | null): void;    // follow another clock; null goes back to the internal one without a jump
  panic(): void;                        // ledger off, arp cleared, each target's allOff
  on(fn: (e: SequencerEvent) => void): () => void;   // 'note' | 'step' (playhead) | 'start' | 'stop' | 'tempo'
  state(): SequencerState;              // { bpm, swing, arp, pattern }: plain JSON
  load(state): void;
  tick(): void;                         // one scheduling pass (tests, offline renders with manualTimer())
}

Arp:   press(note, vel?), release(note), clear(), set(Partial<ArpSettings>), settings, held
       ArpSettings { on, mode: 'up'|'down'|'up-down'|'down-up'|'random'|'as-played'|'chord', octaves 1-4,
                     rate: '1/4'..'1/32' (+ 't', 'd'), gate %, swing % | null, latch, ratchet 1-4, ratchets[] | null,
                     velocity: 'played' | 0..1, seed, transpose, target | null }
Steps: addLane(LaneInput) -> id, removeLane(id), setLane(id, patch), setStep(lane, index, patch), setScale(lock | null),
       setFill(bool), setSeed(n), setAccent(0..1), load(PatternInput | json string), toJSON(), pattern, lane(id)
       Step { on, note, velocity 0..1, gate %, probability 0..1, slide, accent, ratchet 1-4, condition }
       Condition: { every: N, offset?: k } (passes where (pass - k) % N == 0: {every: 4} = 4, 8, 12)
                  | 'first' | 'not-first' | 'fill' | 'not-fill'
       Lane { id, name, target | null, length 1-64, rate, transpose, swing | null, mute, steps[64] }
Clocks: new InternalClock(bpm, time, beat); new ExternalClock(bpm, time, beat, { tolerance })
       clock.beatAt(t), clock.timeAt(beat), setTempo(bpm, at), setBeat(beat, at, bpm?), setSwing(pct), subscribe(fn)
       ExternalClock.sync(beat, at, bpm?) -> re-anchored?, ExternalClock.track(otherClock | null)
Helpers: arpOrder(pressed, mode, octaves), quantise(note, root, scaleId), conditionPasses(c, pass, fill),
       rateBeats(rate), swungBeat(i, stepBeats, pct), engineTarget(engine, opts?), manualTimer(), intervalTimer()
```

`NoteTarget` is `{ noteOn(note, velocity, at, info?: { slide }), noteOff(note, at), allOff?() }`. A lane or the arp
with `target: 'bass'` plays on `targets.bass`; anything else plays on `target`.

## How it keeps time

- **No drift.** A clock is one anchor (this beat at this time) and a tempo. Step `i` of a lane sits at beat
  `swungBeat(i, stepBeats, swing)` from beat 0, and its time is `anchorTime + (beat - anchorBeat) * 60 / bpm`, worked
  out fresh every time. Nothing is added up step by step, so ten minutes in, a note is exactly where it should be (the
  tests measure 0 s error over 10 simulated minutes at 120 and 174 BPM with swing).
- **Lookahead.** Every 25 ms the scheduler asks each source for the notes in the next 120 ms and sends them with their
  exact times. Engines that honour `at` (PolyEngine) play sample-exact; `engineTarget` falls back to a timer for
  engines without it.
- **Tempo changes** take effect at the scheduler's horizon (the end of what was already sent), so no sent note moves.
- **Following.** `ExternalClock.sync(beat, at, bpm)` takes reports from outside (Generate's engine, Live link beat and
  phase); reports within `tolerance` (1 ms) of the current mapping change nothing, so jitter never moves the grid. A
  source only moves forward through its steps: a re-anchor never replays a step, and steps that a jump ahead left in
  the past are skipped rather than bunched up.

## No hanging notes

The scheduler keeps a ledger of every note it switched on. Note-offs wait in the ledger until they fall inside the
window, so they can still move. `stop()`, a pattern `load`, a lane's transpose or target change, lane removal, arp
transpose and latch off all send a note-off for every note of that source that is still on, never before its note-on
(a note sent ahead gets its off 1 ms after it starts). The same note number never sounds twice at once on one
target: a retrigger ends the old note where the new one starts, a slide onto the same note ties.

## Generate's voices

Generate's voices layer can drive any of its engines through one sequencer:

1. `createSequencer({ target: engineTarget(engine), targets: { bass: engineTarget(bassEngine) }, now: () => ctx.currentTime })`.
2. Follow Generate's transport: keep an `ExternalClock` and call `clock.sync(beat, ctx.currentTime, bpm)` whenever
   Generate's engine reports its position (or `clock.track(generateClock)` if it already has a `Clock`), then
   `seq.follow(clock)` and `seq.start({ quantize: 4 })` to come in on the next bar.
3. Feed it notes: chords to the arp with `seq.arp.press(note, vel)` / `release(note)` (latch on for held chords), or
   write a pattern with `seq.steps.load({ lanes: [...] })`.

## Broadcast stream commands

Everything is a plain call with JSON in and out, so a chat command maps straight onto it: `!bpm 140` →
`seq.setTempo(140)`, `!arp updown` → `seq.arp.set({ mode: 'up-down' })`, `!scale a minor` →
`seq.steps.setScale({ root: 9, scale: 'minor' })`, `!fill` → `seq.steps.setFill(true)`. `seq.state()` is the whole
state to save, show on the overlay or send to another page; `seq.load(state)` puts it back.

## Not checked yet

- Nothing has been heard: the tests run against a recording target with simulated time. The demo page that plays
  3-Osc through it is being built separately.
- Slide is a timing overlap plus a `slide` flag on the note-on; no engine glides on that flag yet.

## Provenance

- Code, tests and this README: Claude (Claude Code, Opus), 6 Dec 2026.
- Arp order vectors (`vectors.ts`): drafted by a local model, Ollama `qwen3:8b`, from a prompt describing the modes
  (two calls: held notes 64, 60, 67 at one and two octaves; 62, 57, 65, 60 at one and three octaves). Reviewed by hand
  before use: 13 of 18 cycles were right (every up and as-played cycle, the three-note one-octave cycles, four-note
  one-octave down). 5 were wrong and corrected to the rule, each marked in `vectors.ts`: up-down and down-up repeated
  an end note at the turn or wrapped (3 cases), and over three octaves down and up-down worked inside each octave
  instead of across the range (2 cases).
- Scale data: `theory` (SCALES, scaleById, scalePitchClasses); `SCALE_CHOICES` uses the same filter as the Keys
  page.
