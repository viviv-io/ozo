# Holo: a fork of iris

Holo is ozo's living background. It started from iris (iris-lab, `src/iris`, commit a67e81326ddc86bda743dbf128e4b987095b45ea). `iris/` here is that code unchanged, minus its tests (they read fixtures that stay upstream).

## What Holo keeps from iris

The renderer's shape: WebGL2, a feedback ping-pong that warps and fades the last frame, a noise texture for the flow field, a pixel budget, eased blends between looks, and Reduce Motion.

## What is new, and why

| Change | Why |
|---|---|
| `signal: () => HoloSignal` instead of iris's own audio input | ozo has one shared player (`modules/audio`); Holo reads it, and Generate can swap in its own signal (`setHoloSignal`). |
| Foil smear, dichroic shards with beams, data grid, fuzzy static and hit tears (`shaders.ts`) | The look asked for: dark ground, foil drift, a sparse shard cloud, static. |
| Shard simulation in WebAssembly (`wasm/shards.ts`, AssemblyScript) with a TypeScript twin (`shards.ts`) | To measure whether WASM pays off. It does not, yet: at 600, 2000 and 6000 shards both take about 0.04, 0.15 and 0.6 ms a frame in Bun, and their output agrees to 1e-6 (`shards.test.ts`). WASM stays as an option in the lab. |
| Play: lean, ripple, nudges, greeting, settling | Holo answers clicks and app events (keep, discard, runs), not only audio. |
| Presets as one small set of numbers (`params.ts`), the lab at `/holo` | To steer the look quickly from reference pictures. |
| GLSL fixes: `patch` renamed `foilPatch` (reserved word), `precision highp int` in the shard shader | Some drivers refused to compile. |
