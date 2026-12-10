# Streams MIDI pipe (product)

Ported from labs `demo-shell/temp/midi-pipe`. Live path:

```
injectors → ring → inserts → channel→source → SynthEngine sink
```

Audio drain via silent ScriptProcessor (labs approximation of harness audio-callback pop).

Cue is **not** in this pipe — cue is MixGraph `bus` + `role: 'cue'` (see `../graph.ts`).
