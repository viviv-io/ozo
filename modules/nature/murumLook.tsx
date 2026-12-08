// murum's look, shared by its page (NaturePage.tsx) and the stream cockpit's Murum panel (src/pages/command/streams):
// the layer and scene glyphs (48 grid, like engines.ts), each layer's name, parts and hue, and each scene's line.
import { GlyphMark, type GlyphPart } from 'maia-ui';
import type { LayerId } from '../synths/nature/params';

/* ---------------------------------------------------------------- glyphs for the layers (48 grid, like engines.ts) */
const p = (d: string, x: Partial<GlyphPart> = {}): GlyphPart => ({ el: 'path', a: { d }, ...x } as GlyphPart);
const c = (cx: number, cy: number, r: number, x: Partial<GlyphPart> = {}): GlyphPart => ({ el: 'circle', a: { cx, cy, r }, ...x } as GlyphPart);
export const GLYPHS: Record<LayerId | 'seed' | 'nature', GlyphPart[]> = {
  water: [p('M8 20 q4 -5 8 0 t8 0 t8 0 t8 0'), p('M8 29 q4 -5 8 0 t8 0 t8 0 t8 0', { dim: 0.6 }), c(18, 38, 1.4, { fill: true, detail: true }), c(30, 38, 1.4, { fill: true, detail: true, dim: 0.7 })],
  birds: [p('M8 26 Q15 17 22 25 Q29 17 36 26'), p('M28 34 Q32 30 36 34 Q40 30 42 33', { dim: 0.55, detail: true })],
  insects: [p('M10 30 l3 -6 l3 6 l3 -6 l3 6 l3 -6 l3 6 l3 -6 l3 6'), c(24, 14, 2.2, { fill: true }), p('M22 12 l-4 -4 M26 12 l4 -4', { detail: true })],
  fire: [p('M24 40 C14 38 13 28 19 22 C20 27 23 27 23 23 C23 16 27 12 30 9 C29 16 36 20 35 29 C34 36 30 40 24 40 Z'), c(31, 14, 1.2, { fill: true, detail: true, dim: 0.7 })],
  wind: [p('M8 18 H30 a5 5 0 1 0 -5 -5'), p('M8 26 H38 a5 5 0 1 1 -5 5'), p('M8 34 H22', { dim: 0.55, detail: true })],
  thunder: [p('M12 22 a7 7 0 0 1 9 -9 a9 9 0 0 1 17 3 a6 6 0 0 1 -2 12 H14 a6 6 0 0 1 -2 -6 Z', { dim: 0.7 }), p('M26 28 L21 36 H27 L23 44')],
  seed: [c(24, 24, 9), c(24, 24, 3, { fill: true }), p('M24 8 V12 M24 36 V40 M8 24 H12 M36 24 H40', { detail: true })],
  nature: [p('M8 32 q4 -5 8 0 t8 0 t8 0 t8 0'), p('M11 20 Q16 13 21 19 Q26 13 31 20'), c(37, 12, 2.6, { fill: true }), p('M8 39 q4 -4 8 0 t8 0 t8 0 t8 0', { dim: 0.5 })],
};
export const LG = ({ k, size = 18, tint }: { k: keyof typeof GLYPHS; size?: number; tint?: string }) => <GlyphMark parts={GLYPHS[k]} size={size} tint={tint} />;

export const LAYER_INFO: Record<LayerId, { name: string; parts: string; hue: string }> = {
  water: { name: 'Water', parts: 'brook, lake lap, rain, waves', hue: '#7cf3ff' },
  birds: { name: 'Birds', parts: 'chorus, calls, an owl at night', hue: '#ffd59a' },
  insects: { name: 'Insects', parts: 'crickets, cicadas, frogs', hue: '#b6f28a' },
  fire: { name: 'Fire', parts: 'crackle, pops, hiss, embers', hue: '#ff9a6b' },
  wind: { name: 'Wind', parts: 'gusts, leaves', hue: '#a99bff' },
  thunder: { name: 'Thunder', parts: 'distant rolls', hue: '#8fb3ff' },
};
export const SCENE_INFO: Record<string, { line: string; glyphs: LayerId[] }> = {
  'Campfire': { line: 'Logs, embers, crickets, an owl far off', glyphs: ['fire', 'insects'] },
  'Creek at dawn': { line: 'A brook over stones, the first chorus', glyphs: ['water', 'birds'] },
  'Summer night': { line: 'Crickets, frogs by the pond, warm air', glyphs: ['insects', 'water'] },
  'Rainy forest': { line: 'Rain on leaves, drips, thunder far off', glyphs: ['water', 'thunder'] },
  'Lake at dusk': { line: 'Lapping water, the last calls, first crickets', glyphs: ['water', 'birds'] },
  'Storm rolls in': { line: 'Waves, wind and thunder getting closer', glyphs: ['wind', 'thunder'] },
};
