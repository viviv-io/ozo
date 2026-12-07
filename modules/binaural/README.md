# dusud · binaural (`modules/binaural`)

dusud's grain cloud as six grain streams, each placed round the listener by an HRTF PannerNode on a ring that turns at
the Orbit rate (two shared phase-locked oscillators, four gains per stream: no main-thread timers). Below 120 Hz the
grains are summed to mono and stay centred. Optional binaural-beat layer (`beats.ts`, the flow engine's maths), capped
at about -26 dBFS per ear, soft start, always opens off. `BeatControls.tsx` is the one set of beat controls, also on
Generate (`GenerateBeats.tsx`, driving `flow.setBinaural`). Not a new engine (dusud plus placement), so no new name.
Playground node ports: in (into the grains), out, level, x, y. Provenance: see `modules/pops/README.md`.

Not checked yet: heard on headphones by a person (levels measured in the browser only).
