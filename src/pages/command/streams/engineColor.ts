// Each synth engine's own colour in the cockpit (8 Dec 2026, the owner: "assign colors"): the mixer strip, its fader and
// meter, the "what" line, and the same colour wherever that engine shows up (Sound layers, vovov, murum, the Pop out).
// From maia-ui's track palette (--track-0..11, a theme's hues warm to cool), so it follows the theme. Related engines
// share a hue family and differ in lightness: drums warm reds, pads and leads blues and violets, beds greens.
// The UI's map only: modules/broadcast/sound.ts stays colour-free.
import type { CSSProperties } from 'react';
import type { MixLayer } from '../../../../modules/broadcast/sound';

const t = (i: number) => `var(--track-${i})`;
/** Lighter (towards the ink) or deeper (towards the ground) of a hue, so family members differ in lightness too. */
const light = (c: string, pct: number) => `color-mix(in oklab, ${c}, var(--ink) ${pct}%)`;
const deep = (c: string, pct: number) => `color-mix(in oklab, ${c}, #05050a ${pct}%)`;

export const ENGINE_COLOR: Record<string, string> = {
  // drums: a red family
  tumut: t(0),
  breaks: light(t(11), 35),
  // bass and chip: the warm, bright end
  wubuw: t(1),
  pipip: t(2),
  // pads and leads: blues and violets, stepping in lightness
  humuh: deep(t(7), 12),
  wawaw: t(8),
  tabat: t(9),
  ziriz: light(t(7), 40),
  // beds: greens
  sasas: t(5),
  atmosphere: light(t(4), 40),
  murum: deep(t(3), 10),
  // vocals and the Generate engine
  vovov: t(10),
  generate: t(6),
  // the owner's jam keys: a light violet, apart from the engines the stream plays itself
  kekek: light(t(10), 45),
};

/** An engine's colour; unknown engines get the dim ink. */
export const engineColor = (id: string): string => ENGINE_COLOR[id] ?? 'var(--ink-dim)';

/** Which engine colours each fm layer (the engine that most often plays it). */
export const LAYER_ENGINE: Record<MixLayer, string> = { lead: 'ziriz', arps: 'pipip', bass: 'wubuw', pad: 'humuh', drums: 'tumut' };

/** The style that hands the colour to an element and its maia-ui children (`--engine`, read by streams.css). */
export const engineStyle = (id: string): CSSProperties => ({ ['--engine' as string]: engineColor(id) } as CSSProperties);
