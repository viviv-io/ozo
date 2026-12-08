# starfield classic

The star drift and the gravity-iris wormholes from starfield's background, frozen on 6 Dec 2026 as one portable module
so later sky work can't lose it. It has no app, React, iris or Swift dependencies: a canvas, one settings object and
WebGL2.

What it draws: three parallax layers of stars with a slow twinkle and a faint nebula; an occasional slow shooting star;
2 or 3 iris bodies (a spectrum ring, halo, inner ring and plumes, dark at the heart) that orbit under a small gravity
sim, spiral in and meld with a flare, bend the starlight, pull stars in on spiral paths and throw new ones out; ripple
rings that are brightest where two bodies meet; quasars (a bright core with two thin jets); and comets with acid-trip
haze tails. Spectrum #7cf3ff #a99bff #ff8fd6 #ffd59a on #05050a. Dark only.

Where it came from: a GLSL port of the native shell's `gravity` shader (`viviv-io/starfield app/CommandStation/
Shaders.metal`) and its `GravitySim` (`Look.swift`), the same look as the Mac, iPhone and iPad apps' Gravity preset.

## Use

```ts
import { mountClassic, CLASSIC_DEFAULT } from './classic';

const sky = mountClassic(canvas, { ...CLASSIC_DEFAULT, hue: 0.4 });
sky.setSettings({ comets: 0, mode: 'calm' });  // any part, live
sky.still();                                   // Reduce Motion: one still frame, no more animation frames
sky.still(false);                              // move again
sky.dispose();
```

The canvas fills its CSS box; size it with CSS (for a background: `position: fixed; inset: 0; width: 100%;
height: 100%`).

## Settings

One JSON object; `classic.json` is the default. Unknown fields are dropped and numbers are clamped (`readClassic`).

| field | range | what it does |
|---|---|---|
| mode | gravity, calm | iris bodies, or the star drift alone |
| speed | 0..2 | the clock |
| intensity | 0..1 | fades everything toward the ground |
| hue | 0..1 | shifts along the spectrum |
| movement | 0..2 | drift, parallax, twinkle, shooting stars |
| ripple | 0..1 | rings running out of the bodies |
| comets, haze | 0..1 | how often a comet crosses; its haze tail |
| bodies | 1..3 | per cycle |
| gravity | 0.2..2 | how hard they pull |
| mergeRate | 0..2 | how fast orbits decay into a meld (0: never) |
| emission, quasars | 0..1 | stars thrown out; how often a body becomes a quasar |
| ground | #rrggbb | the background colour |
| maxFps, maxScale, pixelBudget | | cost caps: 30 fps, 1.5× and 1.3 MP by default; lower on phones |

## Cost and comfort

- One fullscreen draw a frame, no textures and no feedback buffers. The gravity sim is a few bodies on the CPU.
- At most `maxFps` (30 by default). Nothing is drawn while the page is hidden.
- `still()` draws one frame with the bodies already in orbit, no comets and calm ripples, and then requests no
  more frames. Call it when Reduce Motion is on.
- For Performance mode, don't mount it at all (or `dispose()`), and show the plain ground.

## Files

- `classic.ts`: `mountClassic`, `ClassicSettings`, `readClassic`, `CLASSIC_DEFAULT`.
- `classic.json`: the default settings (the native Gravity preset's values).
- `shader.ts`: the GLSL. `COMMON` is shared with starfield's sky (`../starGl.ts`), which adds the attention events.
- `gravity.ts`: the gravity sim (pure; random is injected).
- `classic.test.ts`: settings and the sim.

In starfield it is also the **starfield classic** preset in the Look panel (the stars and bodies with iris off).
