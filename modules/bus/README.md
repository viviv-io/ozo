# bus: ozo's routing core

One shared routing core that every source mounts on: channels, group/aux/master buses, inserts, pre/post sends,
sidechain keys, output devices, taps, meters and saved JSON. The Mixer page (`#/mixer`, Console and Routing tabs)
edits it.

## Pieces

| File | What |
|---|---|
| `graph.ts` | The routing as plain data (`RouteGraph`): nodes (`channel`, `group`, `aux`, `master`), outs, sends, inserts, keys. `canRoute(from, to, type)` refuses loops and type mismatches with a reason. `parseGraph` / `toJSON` (version 1; version 0's linear `gain` migrates). |
| `router.ts` | `routing()`: the one `Router` on `globalThis` with the one shared `AudioContext`. Realises the graph on Web Audio nodes and diffs on every `update()`. |
| `laws.ts` | dB/gain, constant-power pan (-3 dB centre), stereo balance, fader taper, mute/solo (solo keeps the buses a soloed source feeds), the ramp and crossfade times, and `renderEvents`/`maxStep` for the click tests. |
| `compensate.ts` | Latency compensation: inserts report `latency`; faster paths into a bus get a delay. |
| `inserts.ts` | Insert registry (`registerInsert(type, def)`) and built-ins: `trim`, `reverb`, `delay`, `comp`, `duck` (native-node ducker keyed by another node). `fx.rack` (kerek, `modules/fx/register.ts`) loads with the router; the Console offers its effects as one-slot racks. |
| `meters.ts` | `LoudnessMeter` (approximate BS.1770 momentary and 3 s short-term LUFS on the master) and `CpuMeter` (Chrome's `renderCapacity` when present, else audio-clock drift). |
| `taps.ts` | External taps (`registerTap`) for sound in another context: the broadcast stream mix registers `broadcast.stream`. |
| `level.ts` | The level store: one smoothed reading of what is playing now (rms, peak, low/mid/high, onset, tempo) on one shared rAF, for any UI (`subscribeLevels`), with a pluggable source (`setLevelSource`: Holo's signal, or `levelFromMeter(() => routing().level(id))`). No router import. |
| `playable.ts` | `TapeDeck`, a native-node insert (Doppler delay line, lowpass/highpass, gate) the ozo logo's powers play: scratch, spin-back, tape stop, warp, stutter, riser and drop, sweeps; every change ramps and ends back at idle. The registry (`registerPlayable`, `nowPlayable`) holds the engines that can be played with (Generate registers itself). Also the `playable` insert type. |
| `flag.ts`, `mount.ts` | The migration flag (`ozo.bus.route` in localStorage) and the helpers that move Generate onto the core. |

## Signal path per node

`input → [insert chain] → mute/solo → pre (pre-fader sends) → fader → pan → [master: limiter] → post`
(post-fader sends, out, meters, keys, taps). The master's post goes to the default device (or its pick via
`setSinkId`); any bus with a device also plays there through an `<audio>` element's `setSinkId`.

## Click-free rules

- Levels, pan, mute/solo and send amounts ramp over 20 ms (`RAMP_S`).
- A re-route (new out, a moved send, a changed insert chain) builds the new path beside the old one and crossfades
  over 30 ms (`XFADE_S`), then drops the old one. The tests replay the automation and check no sample step is over
  `MAX_STEP`.

## Using it

```ts
import { routing } from '../bus';
const r = routing();                                   // shared context: r.ctx
const ch = r.channel('playground:p1:out', { name: 'Patch 1', source: 'playground' });
node.connect(ch.input);                               // build your nodes in r.ctx
r.update((g) => { g.route(ch.id, 'bus:drums'); g.send(ch.id, 'bus:reverb', { db: -12, pre: false }); });
const key = r.key('inst:drums');                       // post-fader signal for a sidechain input
const ret = r.returnOf('bus:reverb');                  // a bus return as a source (a Playground input port)
const t = r.tap('master', 'post');                     // { node, stream, release }: node is stable while the node lives
```

Channel ids: `inst:<engine>` (Instruments), `generate`, `player` (the shared player), `stems:<name>` (Mixer stems),
`playground:<patch>[:<port>]`. Projects and patches embed `router.graph.toJSON()` under `routing`; `router.load(json)`
applies one (mounted sources stay).

## Migration (behind the flag)

Off by default. Mixer → Routing → "Route sources through the bus". With it on: hostable Instruments engines
(`hostIn`: wawaw, tabat, ziriz, humuh, gonog, lupul, sasas, wubuw, dusud) play into `inst:<id>`; Generate's page session
plays into `generate`; the shared player into `player`; Mixer stems into `stems:<name>`. vovov, pipip, tumut and robor
keep their own contexts and play direct. The broadcast station is not moved: it only registers its stream mix as a tap.
