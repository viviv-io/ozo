# gonog: physical modelling (code name physical)

Three models in one engine, picked with **Model**. Demo: `/modules/synths/physical/demo.html` with ozo's dev server
running. One AudioWorklet voice per note (`processor.js`), then a GainNode with the shared ADSR (`engine/adsr.ts`), so
key-up uses the same click-free release as every other engine. Up to 10 voices, stolen by `engine/voices.ts`.

## Models

1. **Plucked string:** Karplus-Strong extended. A delay loop with a one-pole damping filter (Brightness), four
   first-order allpasses for string stiffness (dispersion: upper partials go sharp), and a first-order Thiran
   allpass for the fractional part of the delay. Each filter's phase delay at the fundamental is subtracted from the
   loop, so the note is in tune within a cent from C1 to C7. The pluck is a noise burst, low-passed by Pluck
   hardness and velocity, with its DC removed and a comb at the Pick position. Decay sets T60 at the fundamental.
2. **Modal:** up to 24 two-pole resonators. Materials: Bell (hum, prime, tierce, quint, nominal...), Bar (free-free,
   1 : 2.756 : 5.404), Tuned bar (marimba, 1 : 4 : 10), Tine (clamped-free, 1 : 6.27 : 17.55), Glass (bowl rim
   bending modes), Plate (simply supported, sides 1 : 1.37), Tube (closed-open, odd harmonics), Pan (steel pan).
   Strike position, hardness (a low-pass on the strike), damping (higher modes die sooner) and inharmonicity (stretches
   ratios; the tuned mode stays put). Exciters: Mallet (a raised-cosine pulse), Noise burst, Bow (a stick-slip drive
   at the note plus rosin noise) and Breath (low-passed noise).
3. **Bowed / blown:** Bow is a two-segment waveguide string with a friction curve at the bow point (pressure sets its
   slope, position splits the string). Breath is a jet delay with a cubic jet curve feeding a bore; its tuning is a
   measured trim (`fluteTrim`), within 8 cents from C3 to C7 at the preset pressure. Lower pressure bends it sharp
   at the bottom, as a real flute does.

After any model: **Sympathetic** strings (a fifth, an octave and a twelfth above, fed by the voice), a **Body** of
three band-passes (Body size moves them), a DC blocker before and after the strings, and a soft ceiling above 0.8.

## Presets (all original)

| Preset | Why |
|---|---|
| Nylon Pluck | A soft, dark pluck into a warm body: the round thumb-on-nylon attack |
| Harp | Plucked near the middle (hollow, few even partials), long ring, a little sympathetic shimmer |
| Koto-ish | A hard pluck right by the bridge on a stiff, bright string: nasal and twangy, short decay |
| Kalimba | Clamped tine modes (1 : 6.3 : 17.6) with fast-dying overtones, in a small box body |
| Tubular Bell | Free-free bar modes struck hard near the end, long decay: the chime's clangy stretched partials |
| Glass Bowl | Rim modes of a bowl, rubbed by the bow: the singing-bowl swell |
| Marimba | A tuned bar (1 : 4 : 10) with a soft yarn mallet in the middle and a short, woody decay |
| Steel Drum | Pan modes tuned to octave and twelfth, a rubber-tipped stick and a slightly stretched top |
| Bowed Drone | A slow bow close to the bridge, big dark body and sympathetic strings for a cello-ish drone |
| Breathy Flute | A jet into a bore with plenty of breath noise and a quick swell |
| Struck Metal | All 24 dense plate modes, stretched and hit hard: a sheet of metal or a brake drum |
| Sympathetic Pad | A light bow with full sympathetic strings: the drone halo becomes the pad |

## Tests (`physical.test.ts`, 12)

Filter phase delays against the textbook values; mode tables (tuned mode on the note, under Nyquist, damped upward);
pitch (string within 1 cent C1 to C7, stiff or not; every material within 0.5 cent; 44.1 kHz too; bow within 5,
modal bow within 2, flute within 8); every preset low to high with no NaN, no DC, peak at most 1 and not silent; every
param at its min and max on all three models at notes 12 and 127; a 6 s held bow or breath that doesn't grow;
click-free release; live param changes; presets in range; and the engine on a fake AudioContext (release holds the
level, stealing fades in 1.5 ms, params reach the voices).

CPU: about 1 to 3% of one core per voice (measured in bun on this Mac; a worklet runs the same JavaScript).

## How it was made

- A friction loop fed back from the modal bank was tried first for the modal Bow and pulled the pitch flat by up to a
  semitone; it was replaced by a stick-slip drive at the note, which keeps it exact.
- The flute's bore length was swept and its tuning error fitted (a cubic, two passes) from renders in bun.
- Local model: qwen3:8b was asked for draft mode-ratio tables; the calls timed out while other agents were using
  Ollama, so the tables come from the textbook formulas in `processor.js` (free-free and clamped-free bar roots,
  ring bending modes, plate modes), checked by the tests.
