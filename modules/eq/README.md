# beleb: the dynamic EQ

Public name **beleb** (says "bell", the EQ's peaking band; NAMES.md, Engine names). Code name `eq`.

Page: `#/eq` in ozo, or `/modules/eq/demo.html` on the dev server, with a drum-and-bass loop (its kick keys the
sidechain), pink noise, or your own file.

## What it does

- **Up to 16 bands:** bell, low and high shelf, low and high cut (12, 24 or 48 dB/oct), notch, band pass and tilt.
- **Placement per band:** stereo, left, right, mid or side.
- **Phase modes:**
  - **Zero latency:** the Audio EQ Cookbook biquads. Bells and shelves narrow near Nyquist, like any bilinear EQ.
  - **Analog match:** also zero latency. The magnitude is matched to the analog curve at DC, at the band's frequency and
    at Nyquist (Vicanek's method), so the top end doesn't cramp.
  - **Linear phase:** FIR kernels built from the analog curve. 4096 taps, 4096 samples of latency (85 ms at 48 kHz),
    reported to the bus. Dynamic bands update here about 23 times a second, so use the other two modes for fast
    dynamics.
- **Dynamics per band** (bell, shelves, tilt):
  - Threshold, ratio, range (negative cuts when loud, positive lifts), attack and release, with a 6 dB soft knee.
  - The detector listens through a filter tuned to the band: band-pass for bells, low-pass for a low shelf,
    high-pass for a high shelf.
  - It hears the band's own input, or the key input (an external sidechain).
  - The gain meter shows exactly the dB added to the band.
- **Output:** auto-gain (a pink-noise loudness match of the static curve), output gain, and a bypass that is
  delay-matched in Linear phase.
- **Click-free:**
  - Frequency, gain and Q glide (20 ms, in octaves); coefficients are redesigned every 16 samples while moving.
  - Band on/off fades over 20 ms. Type, slope and placement changes fade out, swap and fade in.
  - Mode changes fade through silence.

## Where it plugs in

| Host | How |
|---|---|
| Bus (mixer inserts, master) | `import './register'` registers insert type `eq.beleb` (keyed: the router can plug a sidechain in). |
| Any engine or chain | `createBelebNode(ctx, { state })` in `node.ts`: `{ input, output, keyInput, latency, setKey, setBypass, analysers, dispose }`. |
| balab, the demo master chain | `balab.setEqInsert(createBelebNode(ctx, { state: MASTER_PRESETS.polish }))`, and `setEqInsert(null)` to take it out. Zero latency. |
| kerek (the FX rack) | `BELEB_EFFECT` in `kerek.ts`: type `beleb`, 8 bands as flat params, own-band sidechain only, Zero latency or Analog match. kerek's owner lists it in `fx/effects/index.ts`. |
| Playground | `belebPatchable(node)` in `ports.ts`: ports `in`, `key` and `out` (audio). |
| Any page | `BelebEditor` in `BelebPage.tsx`, bound to a BelebNode, with an optional `compare` analyser for the collision hint. |

## The editor

- **The graph** is maia-ui's ResponseGraph, written for this:
  - Drag a band (Shift: fine), scroll over it for Q, double-click empty space to add, Alt-click to switch it off.
  - A dynamic band's travel is a shaded range. The handle's tick and the total curve move live.
  - Pre and post spectra, tilted +4.5 dB/oct so a mix reads flat.
- **Collision hint:** pick another bus channel (or the demo kick). Regions where it sits within 3 dB of this signal, or
  above it, are marked "X masks here".
- **Keys:**
  - 1 to 9 pick a band. With the graph focused, Tab picks the next band, arrows move it, `[` and `]` change the
    width, and Delete removes it.
  - E switches the band on or off, D switches its dynamics, B bypasses, A cycles the analyser, M cycles the phase
    mode.
  - Mod+Z undoes and Mod+Shift+Z redoes. Mod+Alt+P is Performance mode.
- **Performance mode** (maia-ui's app-wide setting):
  - The analyser and the moving shades draw at 8 fps, and meter replies drop from 30 to 8 a second.
  - No glow and no fills: plain lines.
  - Gain reduction shows as plain numbers instead of meters.
  - Everything stays usable.

## Pieces

| File | What |
|---|---|
| `design.ts` | Band model, JSON parsing, the three designs, analog and digital magnitude, the total curve, auto-gain, the gain computer. |
| `dsp.ts` | `BelebDsp`: the audio engine (pure TS, runs in the worklet and in bun test). |
| `linear.ts`, `fft.ts` | Linear phase (overlap-save, a 2x2 kernel matrix for mid/side), and a small radix-2 FFT. |
| `worklet.ts`, `protocol.ts`, `node.ts` | The `beleb-eq` AudioWorklet (input 0 audio, input 1 key), its messages, and the page-side node. |
| `register.ts`, `kerek.ts`, `ports.ts` | The bus insert, the kerek effect, the Playground ports. |
| `presets.ts` | Presets (each with a one-line why) and `MASTER_PRESETS`. |
| `analysis.ts`, `sources.ts` | Spectrum resampling, the collision finder, the demo loop and pink noise. |
| `BelebPage.tsx`, `eq.css`, `demo.*` | The editor and the page. |

## Tests and measurements

`bun test modules/eq` (25 tests) covers:
- The cookbook bell equals the textbook formula to 1e-6 dB.
- Analog match stays within 1.5 dB of the analog curve from 8 to 22 kHz for a 15 kHz bell, where the cookbook is more
  than 3 dB off. Shelves, cuts and a narrow bell stay within 0.5 dB below 10 kHz.
- Cut slopes are 12, 24 and 48 dB/oct.
- The measured sine response matches the analytic curve within 0.1 dB in both zero-latency modes.
- Linear phase matches the analog curve within 0.3 dB, with a symmetric impulse peaking at the stated latency.
  With mid/side bands it matches zero latency in magnitude.
- Placement: a left band leaves the right alone, mid and side act on M and S only, and a side boost stays out of phase.
- Dynamics against a known envelope: -40 then -15 dBFS at threshold -30, ratio 4, range -12 settles at -11.25 dB.
  The meter equals the measured gain within 0.3 dB, the attack reaches 63% in 10 to 45 ms at attack 20 ms, and it
  releases to 0.
- Detection is selective; an external key drives the band; upward range lifts.
- Click-free across gain, frequency, Q, on/off, type and mode changes.
- No NaNs and no subnormal floats: 16 bands at extremes, every mode, then silence decays to exact zero.
- Auto-gain cancels a broad boost.
- The kerek contract.

CPU, percent of one core at 48 kHz, from the test's own timing (bun on this Mac). The Mac was heavily loaded (load
average 470 to 750), so treat these as rough upper bounds; a busier run read about twice as high.

| Setting | CPU |
|---|---|
| no bands | 0.08 |
| one bell | 0.10 |
| 16 static bells | 0.5 |
| 16 dynamic bells, Zero latency | 1.9 |
| 16 dynamic bells, Analog match | 1.5 |
| 16 bells, Linear phase | 1.0 |
| 16 dynamic bells, Linear phase (kernels rebuilt every hop) | 4.3 |
