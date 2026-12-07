# transport: one Stop all / Start for everything that plays

The control sits in the shell corner beside the "Full" chip (rail, under the logo) and in the Command center's header. It is
maia-ui's `TransportButton` on one `Transport` (`core.ts`, portable and tested with fakes).

- **Pause all / Play** (the pill, or ⌘.): every AudioContext's gate fades to silence over 60 ms (no click), then the radio pauses,
  media elements pause and every running context suspends. What was playing is remembered (sources, contexts, media).
- **Play**: the remembered things resume, then the gates fade up over 30 ms. Anything that was already paused stays paused.
- **Stop** (the square beside the pill, or ⌘K "Stop all"): fade out, then end every source and reset it to the start (the
  radio turns off, media rewinds to 0), release voices, suspend. Nothing is remembered; the gates come back up.
- **Master volume and Mute** (the speaker button): a gain after the gate on every context (`master`), ramped over 20 ms, remembered
  between visits (`ozo.transport.v1`). New contexts start at the current level.
- **Locate sound** (the search glass with the count, or ⌘K "Locate sound"): a list of everything sounding. Each row: name, kind
  (radio station, engine, pop, scene, node, demo loop, folof feed, or audio), where it lives, a live level, and Go (opens its
  pop or page), Solo, Mute, Stop (that one only). Kind and place are guessed from the module path in the stack that made the
  context and the page it was made on (`describeFrom`); named sources like the radio say it themselves.
- **Radio buffer** (in the Locate panel): Low latency / Balanced / Safe, remembered. Balanced adapts the scheduler's lookahead to a
  busy page (`modules/ozo-fm/headroom.ts`); the panel shows the buffer, the steps taken and the late timers. Jam keys never use it.
- **Panic** (hold the pill, the Panic button that shows while stopped, or ⌘. twice quickly): gates cut at once, every
  `onPanic` hook runs (Instruments engines' `allOff`, the jam keyboard's notes), the radio stops, everything pauses, nothing is
  remembered. Starting a sound afterwards (any play button) leaves the stopped state by itself (`adopt`).
- **Count and meter**: the count is the sources playing (named sources like the radio, contexts that made sound in the last
  two seconds and are not owned by a source, media elements not routed through a context). The meter is the RMS across
  contexts, read from an analyser behind each gate.

## How every source obeys without being rewritten

`install.ts` (the first import of `src/main.ts`) wraps `AudioContext` so each context's `destination` is a gain (the gate)
in front of the real one, and wraps `HTMLMediaElement.play` so each element is known. Radio, engines and stations, pops,
scenes, playground nodes, demo loops and folof's music feed all make a context or a media element, so all of them obey.
`sources.ts` adds the radio by name (pause and resume as one thing, panic stops it) and the Panic hooks.

New code that holds voices should register a hook: `transport().onPanic('my-id', () => engine.allOff())`.

## Local only

The control silences what plays in this tab. Sound sent out as a stream (a `MediaStreamDestination`: the broadcast station
mix, capture) is a separate path with its own controls; the tooltip says so.

## Testing silently

Never play through the speakers. In the page, override `BaseAudioContext.prototype.destination` so every new context's real
destination is a `createMediaStreamDestination()`; the gate sits in front of it and the gate's analyser still reads.
