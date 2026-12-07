# balab: the demo master chain

balab ("balance") is the master chain for ozo's web demos. It is one portable module with no app imports: Web Audio, an AudioWorklet and nothing else. Every site that plays a demo carries a byte-identical copy. `balab.sums` lists each file's SHA-256, and `balab.test.ts` fails if a copy differs. Edit only the original in ozo (`modules/master`), then run `bun modules/master/sync.ts` there, which rewrites the sums and copies the files out. `bun modules/master/sync.ts --check` fails if any copy differs.

```
input ─ low cut 25 Hz ─ tilt (shelves at 250 Hz / 4 kHz) ─ [EQ slot] ─ small-speaker stage ─ balab-master worklet ─ volume ─ output
```

- **Gain staging.** Each source sets `trim` (dB) so it reaches the master at about -18 LUFS short-term. No source should go over 0 dBFS inside the graph. The worklet counts input overs (`inOvers` in the meter).
- **Loudness follower.** It steers the input gain toward `target`: -16 LUFS for web demos, -14 for ozo fm. It is slow (a time constant of about 4 s, at most 1 dB/s up and 3 dB/s down) and freezes in quiet passages and silence, so it never pumps.
- **Glue compressor.** RMS detector through a 100 Hz high-pass, 2:1, 8 dB knee, 30 ms attack, 350 ms release, at most 5 dB of reduction. The threshold sits 3 dB over the target.
- **Limiter.** 4 ms lookahead, 4x oversampled true-peak detection, aiming at the ceiling minus 0.5 dB, with a 2 dB soft knee. The release goes from 40 ms to 500 ms as limiting is sustained. It uses the triangular-average design from kerek's limiter, so the output can't pass the ceiling.
- **Safety soft clip.** It starts 0.4 dB under the ceiling (-1 dBTP by default) and counts every time it acts. In the tests it never does.
- **Volume.** Volume comes last, on a v² curve (default 0.7), and never goes past unity, so turning it up can't clip.
- **Small speakers.** `speaker: 'auto'` guesses a phone's own speaker (the web can't see the audio route). Phone mode moves a high-pass to 90 Hz and adds harmonic bass (the band under 120 Hz through a saturator, keeping 160 Hz to 1 kHz). `setSpeaker('phone' | 'full' | 'auto')` saves the listener's choice for the site.
- **iOS.** `playThroughSilentSwitch()` sets `navigator.audioSession.type = 'playback'` (Safari 16.4+) after the listener presses Play, so a music demo plays like a music app. Every coefficient is computed from the context's sample rate, and the tests run at both 44.1 and 48 kHz.
- **Fallback.** Without AudioWorklet the chain runs on native nodes only: a fast DynamicsCompressor with its built-in makeup gain undone, then an oversampled soft clip at the ceiling. There is no follower in this mode.
- **EQ slot.** `setEqInsert({ input, output } | null)` drops an EQ (or any insert) in after the tilt.
- **Meters.** `meter(cb)` reports true peak, sample peak, overs, momentary, short-term and integrated loudness (BS.1770-4), the follower gain, limiter and glue reduction, and clicks, about 10 times a second. `createMeter()` is a pass-through meter for any point in a graph.

In ozo, `modules/master/register.ts` (ozo only, never copied) registers balab as the bus insert type `master.balab`.
