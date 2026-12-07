# Effect pops (`modules/fxpops`)

One pop per kerek effect (24 in the list: Stretch is the dilid pop; Filter and Drive filter are in rezer), made from the effect's own ParamSpecs (`catalog.ts`), with no
UI written per effect: bypass, dry/wet, presets where the effect exports them, input and output meters, the params by
group. Works on a mixer node (a one-slot `fx.rack` insert) or a captured buffer looped on the pop's own channel.
Each is a Playground node (`node.ts`): in, out and a `mod:<param>` input per continuous param (`modTargets`, the hook
for the shared LFO engine), wired as kerek CV bindings. Public names from NAMES.md where an effect has its own.
Provenance: see `modules/pops/README.md`.

## rezer: the analog filters in one pop (`AnalogPop.tsx`, `analog.ts`)

Owner, 6 Dec 2026: "can we have one unified pop for analog filters". The effect `analogfilter` (public name rezer,
`fx/effects/analogfilter.ts`) runs the Drive filter's Ladder, SVF, Comb and Formant (drive Pre or Inside) and the
Filter effect's ZDF SVF (LP/HP 12 and 24, BP, notch, peak, with its LFO and envelope follower) behind one model switch.
Cutoff, resonance, drive and mod (the envelope amount, in octaves) map onto whichever model is chosen; each model
shows only its own extras. The ladder has Sub 37 style slopes (6/12/18/24 dB): a new `slope` param on the Drive filter
taps the output after stage 1 to 4 (default 24 dB, so saved racks don't change). The curve is maia-ui's ResponseGraph
fed by `analog.ts`, the small-signal response from the same formulas (tests check it against the DSP within 3 dB);
drag its handle across for cutoff, up for resonance. It replaces the Filter and Drive filter pops in the list
(`REPLACED` in catalog.ts); their old ids are registry aliases that open rezer. Their stores and Playground nodes stay.
Not done: the Sub 37 synth's own filter isn't reachable from an effect (it lives inside its voice), so rezer uses the
same tapped-ladder idea on the Drive filter's ladder instead.
