// ozo fm's station glyphs (7 Dec 2026, the owner: "16 differnt stations with a glyph or design to make them each stand
// out"). Every glyph is data drawn by maia-ui's GlyphMark, never a pasted picture. Three styles from the design pass
// fm-station-glyphs, all selectable; the owner picked A, Line (7 Dec 2026): the default on the home, in the player's Stations
// tab and in Settings, with B and C kept as choices (GLYPH_STYLES, the default first):
//   A  line:  one-line monoline glyphs (GlyphMark look "line").
//   B  pixel: 12 by 12 pixel glyphs, two tones (each "#" or "+" a filled square, look "duo").
//   C  reel:  the line glyph inside a tape-reel window (look "hub"); the reel turns on the station playing here.
// Colours are the viviv spectrum on ozo's dark field: each station gets a main and a second tone from it.
import type { GlyphLook, GlyphPart } from 'maia-ui';
import { VIVIV_SPECTRUM } from '../../src/brand/viviv';

export type GlyphStyle = 'A' | 'B' | 'C';
export interface GlyphStyleDef { id: GlyphStyle; name: string; note: string; look: GlyphLook }
/** The styles, the default first. */
export const GLYPH_STYLES: readonly GlyphStyleDef[] = [
  { id: 'A', name: 'Line', note: 'One-line monoline glyphs', look: 'line' },
  { id: 'B', name: 'Pixel', note: '8-bit pixel glyphs in two tones', look: 'duo' },
  { id: 'C', name: 'Reel', note: 'The line glyph in a tape-reel window', look: 'hub' },
];
export const DEFAULT_GLYPH_STYLE: GlyphStyle = GLYPH_STYLES[0]!.id;

const SPEC = [VIVIV_SPECTRUM.ecto, VIVIV_SPECTRUM.violet, VIVIV_SPECTRUM.pink, VIVIV_SPECTRUM.amber] as const;

// ---- A and C: line glyphs on a 48 grid. Small helpers keep each one a line or two of numbers. ----
const P = (d: string, dim?: number): GlyphPart => ({ el: 'path', a: { d }, ...(dim ? { dim } : {}) });
const C = (cx: number, cy: number, r: number, o: { fill?: boolean; dim?: number; detail?: boolean } = {}): GlyphPart => ({ el: 'circle', a: { cx, cy, r }, ...o });
const R = (x: number, y: number, w: number, h: number, rx = 2, o: { fill?: boolean; dim?: number } = {}): GlyphPart => ({ el: 'rect', a: { x, y, width: w, height: h, rx }, ...o });
const PL = (pts: number[], dim?: number): GlyphPart => ({ el: 'polyline', a: { points: pts.join(' ') }, ...(dim ? { dim } : {}) });
/** A sine-ish wave across the glyph at height y, `n` humps of amplitude a (cubic curves). */
const wave = (y: number, a: number, n = 2, x0 = 8, x1 = 40): string => {
  const w = (x1 - x0) / n;
  let d = `M${x0} ${y}`;
  for (let i = 0; i < n; i++) { const s = i % 2 ? a : -a; d += `c${w / 3} ${s} ${(2 * w) / 3} ${s} ${w} 0`; }
  return d;
};

/** Amen rinse's bolt (points), reused by the glyphs drawn from it. */
const BOLT = [27, 6, 15, 26, 25, 26, 19, 42, 34, 19, 24, 19, 30, 6];
const scaled = (pts: readonly number[], k: number, dx: number, dy: number) => pts.map((v, i) => +(v * k + (i % 2 ? dy : dx)).toFixed(2));

const LINE: Record<string, GlyphPart[]> = {
  // A crescent moon with a two-step pair of dots.
  'garage-nights': [P('M30 9a15 15 0 1 0 9 27a12 12 0 1 1 -9 -27z'), C(37, 12, 2, { fill: true, dim: 0.6 }), C(41, 19, 1.6, { fill: true, dim: 0.6, detail: true })],
  // Echo: a dot and its widening ripples.
  'deep-and-dubby': [C(24, 24, 4, { fill: true }), C(24, 24, 11), C(24, 24, 18, { dim: 0.5 })],
  // Three warped lines.
  'warp-field': [P(wave(15, 8, 2)), P(wave(24, 8, 2)), P(wave(33, 8, 2), 0.55)],
  // Five petals round a heart.
  'hyper-bloom': [0, 72, 144, 216, 288].map((r): GlyphPart => ({ el: 'ellipse', a: { cx: 24, cy: 14, rx: 4.5, ry: 8, transform: `rotate(${r} 24 24)` } })).concat([C(24, 24, 2.5, { fill: true })]),
  // An aerial: a dot and its broadcast arcs.
  'ozo-live': [C(24, 24, 3, { fill: true }), P('M17 17a10 10 0 0 0 0 14'), P('M31 17a10 10 0 0 1 0 14'), P('M11 11a18 18 0 0 0 0 26', 0.5), P('M37 11a18 18 0 0 1 0 26', 0.5)],
  // A record: rim, label, spindle and a groove.
  'void-token': [C(24, 24, 17), C(24, 24, 5), C(24, 24, 1.5, { fill: true }), C(24, 24, 11, { dim: 0.45, detail: true })],
  // A fast zigzag bolt: amen breaks at 170.
  'amen-rinse': [PL(BOLT)],
  // Three stepping chevrons.
  'footwork-circle': [PL([8, 33, 16, 24, 8, 15]), PL([20, 33, 28, 24, 20, 15]), PL([32, 33, 40, 24, 32, 15], 0.5)],
  // A sun half under the horizon, and a slow swell.
  'slow-tide': [P('M15 28a9 9 0 0 1 18 0'), P('M6 28h36'), P(wave(36, 4, 2, 10, 38), 0.55)],
  // A cassette: shell, two reels, the tape window.
  'dust-and-tape': [R(7, 12, 34, 24, 4), C(17, 23, 3.5), C(31, 23, 3.5), P('M15 36l3-5h12l3 5', 0.55)],
  // A house with a door, in the sun.
  'sunday-house': [P('M9 24L24 11l15 13'), P('M13 21v16h22V21'), P('M21 37v-8h6v8', 0.55), C(38, 9, 2.5, { fill: true, dim: 0.6, detail: true })],
  // Four on the floor: four squares, the kick filled.
  'night-shift': [R(9, 9, 12, 12, 2, { fill: true }), R(27, 9, 12, 12), R(9, 27, 12, 12), R(27, 27, 12, 12, 2, { dim: 0.55 })],
  // A line broken in two.
  'broken-glass': [PL([7, 31, 14, 19, 20, 27]), PL([25, 22, 31, 32, 41, 15], 0.6), P('M22 25l2-2', 0.6)],
  // A game pad: d-pad and two buttons (pipip, the chip synth).
  'pixel-pop': [R(6, 15, 36, 19, 9.5), P('M16 20v9M11.5 24.5h9'), C(31, 23, 2, { fill: true }), C(36, 27, 2, { fill: true, dim: 0.6 })],
  // Weight sinking into a deep wave.
  'low-pressure': [P('M24 7v13'), P('M19 15l5 5 5-5'), P('M6 28c7 0 9 12 18 12s11-12 18-12', 0.6)],
  // Drawn from Pixel pop's chip and Amen rinse's bolt (stationNames.ts suggestGlyphs): a pulse wave, the bolt under it.
  'pulse-pit': [PL([6, 22, 12, 22, 12, 8, 21, 8, 21, 22, 27, 22, 27, 8, 36, 8, 36, 22, 42, 22]), PL(scaled(BOLT, 0.5, 14.5, 24), 0.6)],
  // A striped sun over a perspective grid.
  'neon-dusk': [P('M13 25a11 11 0 0 1 22 0z'), P('M15 21h18', 0.5), P('M6 30h36'), P('M10 36h28', 0.5), P('M24 30v12M17 30l-5 12M31 30l5 12', 0.5)],
  // A gramophone horn and a swung eighth pair (retro swing / big band).
  'retro-swing': [P('M10 30c0-8 6-14 14-16l2 6c-5 1-9 5-9 10z'), C(26, 30, 5), C(26, 30, 1.6, { fill: true }), PL([34, 14, 34, 22, 38, 18, 38, 26], 0.6)],
  // Four stacked bricks: the gabber wall.
  'square-wall': [R(8, 8, 32, 6, 1), R(8, 17, 32, 6, 1), R(8, 26, 32, 6, 1), R(8, 35, 32, 6, 1, { dim: 0.55 })],
  // A squelch over a blast mark.
  'acid-blast': [P(wave(16, 6, 3, 8, 40)), PL([24, 22, 24, 40], 0.6), PL([16, 30, 24, 22, 32, 30], 0.6)],
  // A horn and a square pulse.
  'chip-parlour': [P('M8 32c2-10 8-16 16-16'), PL([8, 20, 14, 20, 14, 12, 22, 12, 22, 20, 30, 20]), C(36, 30, 5), C(36, 30, 1.5, { fill: true })],
  // A break slash and a pixel step.
  'byte-jungle': [PL([8, 38, 20, 10, 28, 28, 40, 8]), PL([10, 40, 16, 40, 16, 34, 22, 34], 0.55)],
  // The dembow tresillo as three dots, a square under them.
  'dembow-chip': [C(12, 16, 3, { fill: true }), C(24, 16, 3, { fill: true }), C(34, 26, 3, { fill: true, dim: 0.6 }), R(10, 32, 28, 8, 1)],
  // Two vowel arcs over a still line.
  'vowel-dream': [P('M10 18c6-8 12-8 14 0'), P('M24 18c6-8 12-8 14 0', 0.6), P('M8 34h32')],
  // A head with two tones, the beat between the ears.
  'theta-hush': [C(24, 22, 12), C(16, 20, 2, { fill: true }), C(32, 20, 2, { fill: true, dim: 0.6 }), P('M14 34h20', 0.55)],
};

// ---- B: pixel glyphs, 12 by 12. "#" the main tone, "+" the second, "." empty. ----
const PIXEL: Record<string, string[]> = {
  'garage-nights': ['....####....', '..###.....+.', '.###......++', '.##.........', '##..........', '##..........', '##..........', '##.........#', '.##.......##', '.###....###.', '..########..', '....####....'],
  'deep-and-dubby': ['....++++....', '..++....++..', '.+........+.', '.+...##...+.', '+...####...+', '+..######..+', '+..######..+', '+...####...+', '.+...##...+.', '.+........+.', '..++....++..', '....++++....'],
  'warp-field': ['............', '.##.....##..', '#..#...#..#.', '....#.#....#', '.....#......', '............', '.##.....##..', '#..#...#..#.', '....#.#....#', '.....#......', '............', '.++.....++..'],
  'hyper-bloom': ['.....##.....', '....####....', '.##.####.##.', '####.##.####', '####....####', '.##..++..##.', '....++++....', '.##..++..##.', '####....####', '####.##.####', '.##.####.##.', '....####....'],
  'ozo-live': ['............', '.+........+.', '+..#....#..+', '+.#......#.+', '+.#..##..#.+', '+.#..##..#.+', '+..#....#..+', '.+...##...+.', '.....##.....', '....####....', '...######...', '............'],
  'void-token': ['....####....', '..##++++##..', '.#++####++#.', '.#+#....#+#.', '#+#......#+#', '#+#..##..#+#', '#+#..##..#+#', '#+#......#+#', '.#+#....#+#.', '.#++####++#.', '..##++++##..', '....####....'],
  'amen-rinse': ['............', '.......##...', '......##....', '.....##.....', '....##......', '...#######..', '......##....', '.....##.....', '....##......', '...##.......', '..#.........', '............'],
  'footwork-circle': ['............', '##...##...++', '.##...##...+', '..##...##...', '...##...##..', '....##...##.', '...##...##..', '..##...##...', '.##...##...+', '##...##...++', '............', '............'],
  'slow-tide': ['............', '............', '....####....', '...######...', '..########..', '############', '............', '.++++..++++.', '............', '..++++++++..', '............', '............'],
  'dust-and-tape': ['............', '############', '#..........#', '#.##....##.#', '#.##.++.##.#', '#..........#', '#..........#', '#..######..#', '#.#......#.#', '############', '............', '............'],
  'sunday-house': ['.....##...++', '....####..++', '...######...', '..########..', '.##########.', '############', '.#........#.', '.#.++.....#.', '.#.++..##.#.', '.#.....##.#.', '.#.....##.#.', '.##########.'],
  'night-shift': ['............', '.####..++++.', '.####..++++.', '.####..++++.', '.####..++++.', '............', '............', '.++++..++++.', '.++++..++++.', '.++++..++++.', '.++++..++++.', '............'],
  'broken-glass': ['............', '.........#..', '........##..', '.......#.#..', '......#..#..', '.....#...#..', '............', '..+...#.....', '..++...#....', '..+.+...#...', '..+..+...#..', '..+++++.....'],
  'pixel-pop': ['............', '..##....##..', '.#++#..####.', '#.++########', '############', '############', '.##########.', '..########..', '...######...', '....####....', '.....##.....', '............'],
  'low-pressure': ['.....##.....', '.....##.....', '.....##.....', '..#..##..#..', '...#.##.#...', '....####....', '.....##.....', '............', '+..........+', '.+........+.', '..++....++..', '....++++....'],
  'pulse-pit': ['............', '.####..####.', '.#..#..#..#.', '.#..#..#..#.', '.#..#..#..#.', '##..####..##', '............', '......++....', '.....++.....', '....+++++...', '.....++.....', '....++......'],
  'neon-dusk': ['............', '....####....', '..########..', '.##########.', '............', '.##########.', '############', '............', '+.+.+..+.+.+', '.+..+..+..+.', '+...+..+...+', '............'],
  'retro-swing': ['............', '....++......', '...++++.....', '..######....', '.##....##...', '##......##..', '##...##.##..', '.##..##.##..', '..####..##..', '........##..', '.......++...', '............'],
  'square-wall': ['............', '############', '############', '............', '++++++++++++', '++++++++++++', '............', '############', '############', '............', '++++++++++++', '++++++++++++'],
  'acid-blast': ['............', '..#.#.#.#...', '.#.#.#.#.#..', '#.#.#.#.#.#.', '............', '.....##.....', '.....##.....', '...#####....', '.....##.....', '.....##.....', '....++.+....', '............'],
  'chip-parlour': ['............', '.##....##...', '.##....##...', '.####..####.', '............', '....######..', '...##....##.', '...##.##.##.', '....######..', '............', '.....++.....', '............'],
  'byte-jungle': ['..........#.', '.........#..', '........#...', '.......#....', '......#.#...', '.....#..#...', '....#....#..', '...#......#.', '..#.........', '.#..........', '#+++........', '............'],
  'dembow-chip': ['............', '..##....##..', '..##....##..', '............', '......##....', '......##....', '............', '.##########.', '.##########.', '.++++++++++.', '............', '............'],
  'vowel-dream': ['............', '..###..+++..', '.#...#.++..+', '#.....#.+..+', '.#...#.++..+', '..###..+++..', '............', '............', '############', '............', '............', '............'],
  'theta-hush': ['...######...', '..##.....##.', '.#..##....#.', '#..#..#...+#', '#..#..#...+#', '.#..##...+#+', '..##...++++.', '...######...', '............', '.....++.....', '............', '............'],
};

/** A pixel grid as GlyphMark parts on a 48 grid: each filled cell a square, "+" cells as the second tone. Pure. */
export function pixelParts(rows: readonly string[]): GlyphPart[] {
  const n = Math.max(rows.length, ...rows.map((r) => r.length)), u = 48 / n;
  const out: GlyphPart[] = [];
  rows.forEach((r, y) => [...r].forEach((c, x) => {
    if (c === '#' || c === '+') out.push({ el: 'rect', a: { x: x * u, y: y * u, width: u + 0.05, height: u + 0.05 }, fill: true, ...(c === '+' ? { dim: 0.6 } : {}) });
  }));
  return out;
}

export interface StationGlyph { parts: GlyphPart[]; look: GlyphLook; tint: string; ink: string; grid: number }

/** The stations that have a glyph (every station on the home). */
export const GLYPH_IDS: readonly string[] = Object.keys(LINE);

/** A station's colours: its main tone and its second, from the viviv spectrum, by its place on the home. */
export function stationTones(index: number): { tint: string; ink: string } {
  return { tint: SPEC[index % 4]!, ink: SPEC[(index + 2) % 4]! };
}

/** A station's glyph in a style (null for a station with none). */
export function stationGlyph(id: string, style: GlyphStyle, index: number): StationGlyph | null {
  const line = LINE[id], pix = PIXEL[id];
  if (!line || !pix) return null;
  const look = GLYPH_STYLES.find((s) => s.id === style)?.look ?? 'line';
  return { parts: style === 'B' ? pixelParts(pix) : line, look, grid: 48, ...stationTones(index) };
}

// The listener's choice of style (kept in this browser). Unknown or missing: the default.
const STORE = 'ozo.fm.glyphs';
export function savedGlyphStyle(): GlyphStyle {
  try { const v = localStorage.getItem(STORE); return GLYPH_STYLES.some((s) => s.id === v) ? (v as GlyphStyle) : DEFAULT_GLYPH_STYLE; } catch { return DEFAULT_GLYPH_STYLE; }
}
export function saveGlyphStyle(s: GlyphStyle): void { try { localStorage.setItem(STORE, s); } catch { /* storage blocked */ } }

/** For tests: the raw data. */
export const GLYPH_DATA = { LINE, PIXEL } as const;
