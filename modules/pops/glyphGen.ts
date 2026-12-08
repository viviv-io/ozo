// Generated pop glyphs (8 Dec 2026, the owner: "many pops don't have icons, can we auto generate some"). Pure; glyphGen.test.ts
// runs it. Follows ozo fm's stationNames.ts: a new glyph is drawn from motifs the pop's words point at, never a picture.
//
// The house style is src/ui/glyphs.tsx: a 16 by 16 viewBox, stroke currentColor 1.4, round caps and joins, no fills.
// A generated glyph is one motif (the pop's main idea: an EQ curve, a knob, tape reels, a head…) drawn at three quarters
// size in one corner, and one small accent (stereo arrows, a beat tick, a spark…) in the opposite corner. Which motif and
// which accent come from the pop's title, keywords, category and line through the tag tables below; the corner and any
// tie or fallback come from a hash of the pop's id, so a pop's glyph is the same on every machine and every run.
//
// A generated glyph is a name like 'gen:eq.arrows.br' (motif, accent, accent corner), so it travels where glyph names
// already go (PopListing.glyph, popGlyph, the Glyph component) and needs no lookup: genGlyphPath(name) draws it.
// Hand-made glyphs always win: popGlyph (library.ts) uses a pop's own glyph, then its engine's, and only then this.
import type { PopListing } from './registry';

/** A motif: path data on the 16 grid (absolute or relative commands, as in glyphs.tsx), and the words that call it. */
interface Motif { d: string; tags: readonly string[] }

/** A circle as two arcs, so a motif is one path. */
const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

/** Main motifs on the 16 grid (drawn inside 1.5 to 14.5). Those marked "glyphs.tsx" reuse that set's drawing as it is. */
export const MOTIFS: Readonly<Record<string, Motif>> = {
  // reused from glyphs.tsx
  wave: { d: 'M1.5 8c1.6-4 3.2-4 4.8 0s3.2 4 4.8 0 2.4-3 3.4-2', tags: ['wave', 'sine', 'oscillator', 'audio', 'sound', 'tone', 'music'] },
  saw: { d: 'M1.5 12 6 4v8l4.5-8v8L14.5 4', tags: ['saw', 'synth', 'harsh'] },
  square: { d: 'M1.5 11V5h4v6h4V5h5', tags: ['distort', 'distortion', 'fuzz', 'fuzuf', 'clip', 'diode', 'rectifier', 'tube', 'op-amp'] },
  noise: { d: 'M1.5 9l1.5-3 1.5 5 1.5-7 1.5 6 1.5-4 1.5 5 1.5-6 1.5 4 1.5-2', tags: ['noise', 'hiss', 'static'] },
  grid: { d: 'M2 5.5h12M2 10.5h12M5.5 2v12M10.5 2v12', tags: ['grid', 'matrix', 'step', 'steps', 'sequencer', 'voxel'] },
  shard: { d: 'M8 1.5 13.5 9 7 14.5 2.5 6z', tags: ['shard', 'glass', 'crystal', 'prism', 'facet'] },
  eye: { d: `M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z${circle(8, 8, 1.8)}`, tags: ['eye', 'look', 'watch', 'view', 'visuals', 'shader', 'lens', 'see'] },
  bolt: { d: 'M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z', tags: ['drive', 'saturation', 'saturate', 'overdrive', 'energy', 'hot'] },
  tape: { d: `${circle(5, 8, 2.5)}${circle(11, 8, 2.5)}M5 10.5h6`, tags: ['tape', 'cassette', 'reel', 'reels', 'worn'] },
  glitch: { d: 'M2 4h5v3H4v3h6v-3h4M9 12h5', tags: ['glitch', 'stutter', 'stutters', 'repeats', 'buffer'] },
  mixer: { d: 'M4 2v12M8 2v12M12 2v12M2.5 10h3M6.5 5h3M10.5 8h3', tags: ['mixer', 'fader', 'faders', 'channel', 'strip', 'levels'] },
  keys: { d: 'M2 3h12v10H2zM5.5 3v6M8 3v6M10.5 3v6M4.5 9h2M7 9h2M9.5 9h2M5.5 9v4M8 9v4M10.5 9v4', tags: ['keys', 'keyboard', 'piano'] },
  loop: { d: 'M12.5 6A5 5 0 1 0 13 9.5M12.5 2.5V6H9', tags: ['loop', 'looper', 'loops', 'cycle'] },
  // new in the same hand
  knob: { d: `${circle(8, 8.5, 5)}M8 8.5 10.8 5.4M3 14.5h.01M13 14.5h.01`, tags: ['knob', 'dial', 'macro', 'control', 'amount'] },
  eq: { d: 'M1.5 10.5C4 10.5 4.5 5 6.5 5S8.5 12 10.5 12 12.5 7 14.5 7M1.5 14h13', tags: ['eq', 'equaliser', 'equalizer', 'bands', 'band', 'bell', 'bells', 'shelf', 'shelves', 'tilt'] },
  filter: { d: 'M1.5 6h6.5c2.6 0 3.2-1.4 4 .8l2.5 7.2M1.5 14h13', tags: ['filter', 'filters', 'cutoff', 'resonance', 'ladder', 'lowpass', 'svf', 'formant'] },
  squeeze: { d: 'M8 1.5v4M5.8 3.5 8 5.6l2.2-2.1M8 14.5v-4M5.8 12.5 8 10.4l2.2 2.1M1.5 8h13', tags: ['compressor', 'compress', 'compression', 'squash', 'dynamics', 'knee'] },
  ceiling: { d: 'M1.5 3.5h13M1.5 12c1.5-6.5 3-6.5 4.5 0s3-6.5 4.5 0 2.5-5.5 4-4.5', tags: ['limiter', 'ceiling', 'brickwall', 'loudness', 'lufs'] },
  fold: { d: 'M1.5 12.5 4 3.5l2 6 2-6 2 6 2-6 2.5 9', tags: ['fold', 'folder', 'wavefolder', 'folds'] },
  stairs: { d: 'M1.5 13.5h3v-3h3v-3h3v-3h3v-3', tags: ['crush', 'bitcrush', 'bits', 'bit', 'quantise', 'lofi', 'sample-rate', 'dither'] },
  chip: { d: 'M4.5 4.5h7v7h-7zM6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14', tags: ['chip', '8-bit', 'nes', 'game', 'pixel'] },
  mic: { d: 'M6 2.5h4v6a2 2 0 0 1-4 0zM3.5 8a4.5 4.5 0 0 0 9 0M8 12.5v2M5.5 14.5h5', tags: ['mic', 'microphone', 'voice', 'vocal', 'announcer', 'retro', 'gramophone'] },
  echo: { d: 'M2.5 3v10M6 4.5v7M9.5 6v4M13 7.2v1.6', tags: ['delay', 'echo', 'echoes', 'feedback', 'bucket', 'bbd', 'ping-pong'] },
  taps: { d: `M2 13.5h12${circle(3.5, 9, 1.2)}${circle(6.5, 5, 1.2)}${circle(9.5, 7, 1.2)}${circle(12.5, 3.5, 1.2)}`, tags: ['multitap', 'taps', 'tap'] },
  cloud: { d: 'M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.6-.7 3.3 3.3 0 0 1 .2 6.7z', tags: ['cloud', 'wash', 'diffuse', 'diffusers', 'blur', 'haze'] },
  grains: { d: `${circle(4, 5, 1)}${circle(8.5, 3.5, 1)}${circle(12, 6.5, 1)}${circle(5.5, 10, 1)}${circle(10, 11, 1)}${circle(3.5, 13.5, .6)}${circle(13, 13, .6)}`, tags: ['granular', 'grains', 'grain', 'particles', 'smear'] },
  reverse: { d: 'M14 8H2.5M6 4.5 2.5 8 6 11.5M14 4.5v7', tags: ['reverse', 'backwards', 'reversed'] },
  ripple: { d: `${circle(8, 8, 1.2)}M4.5 4.5a5 5 0 0 0 0 7M11.5 4.5a5 5 0 0 1 0 7M3 2.5a9 9 0 0 0 0 11M13 2.5a9 9 0 0 1 0 11`, tags: ['reverb', 'tail', 'fdn', 'rt60', 'hall', 'shimmer'] },
  room: { d: 'M2 2.5h12v11H2zM2 2.5l3.5 3h5l3.5-3M5.5 5.5v5h5v-5M2 13.5l3.5-3M14 13.5l-3.5-3', tags: ['room', 'plate', 'rooms', 'chamber'] },
  reflect: { d: 'M13.5 2v12M2 4l11.5 4L2 12', tags: ['reflections', 'reflection', 'placer', 'early', 'bounce'] },
  head: { d: 'M5.5 14.5V12A5.2 5.2 0 1 1 13 7.2l1.3 2.3H13v2a1.5 1.5 0 0 1-1.5 1.5H10v1.5', tags: ['head', 'headphones', 'binaural', 'hrtf', '3d', '4d', 'azimuth', 'elevation', 'spatial'] },
  width: { d: 'M1.5 8h13M4.5 5 1.5 8l3 3M11.5 5l3 3-3 3M8 3v10', tags: ['width', 'wide', 'stereo', 'mono'] },
  stretch: { d: 'M1.5 3v10M14.5 3v10M4 8h8M6 6 4 8l2 2M10 6l2 2-2 2', tags: ['stretch', 'time stretch', 'paulstretch', 'wsola', 'half time', 'pitch shift'] },
  chorus: { d: 'M1.5 6c1.6-3.5 3.2-3.5 4.8 0s3.2 3.5 4.8 0 2.4-2.5 3.4-1.8M1.5 11c1.6-3.5 3.2-3.5 4.8 0s3.2 3.5 4.8 0 2.4-2.5 3.4-1.8', tags: ['chorus', 'ensemble', 'dimension', 'unison', 'detune', 'string-machine'] },
  sweep: { d: 'M1.5 13.5C5 13.5 5 2.5 8 2.5s3 11 6.5 11M4 8h.01M8 8h.01M12 8h.01', tags: ['phaser', 'flanger', 'sweep', 'jet', 'notch'] },
  chord: { d: `M2 4h12M2 8h12M2 12h12${circle(5.5, 10, 1.4)}${circle(8.5, 6, 1.4)}${circle(11.5, 10, 1.4)}`, tags: ['chord', 'chords', 'harmony', 'scale', 'theory', 'notes'] },
  spiral: { d: 'M8 8a1.5 1.5 0 1 1 1.5 1.5A3 3 0 1 1 12.5 6.5 4.5 4.5 0 1 1 8 2', tags: ['mess', 'swirl', 'vortex', 'chaos'] },
};

/** Accents: small marks drawn in a 5 by 5 box (0 to 5), set in a corner beside the motif. At the house
 *  stroke (1.4) a 5 px box holds two or three strokes at most (bars, dots, one chevron or curve), never a shape with an inside. */
export const ACCENTS: Readonly<Record<string, Motif>> = {
  arrows: { d: 'M.5 .5v4M4.5 .5v4', tags: ['stereo', 'side', 'mid', 'pan', 'left', 'right', 'link', 'around', 'width', 'spread'] },
  tick: { d: 'M.5 4.5v-2M2.5 4.5V.5M4.5 4.5v-3', tags: ['synced', 'sync', 'tempo', 'beat', 'bar', 'bars', 'quantised', 'transport', 'lookahead'] },
  spark: { d: 'M2.5 0v1.5M2.5 3.5V5M0 2.5h1.5M3.5 2.5H5', tags: ['shimmer', 'random', 'seeded', 'freeze', 'bright', 'sacred', 'chrome', 'foil'] },
  wavelet: { d: 'M0 2.5c.8-2 1.7-2 2.5 0s1.7 2 2.5 0', tags: ['modulation', 'lfo', 'wobble', 'wow', 'flutter', 'oversampled', 'soft'] },
  ring: { d: circle(2.5, 2.5, 2), tags: ['loop', 'orbit', 'cycle', 'round', 'whatever'] },
  reels: { d: 'M.8 1.5h.01M4.2 1.5h.01M.5 4.5h4', tags: ['tape', 'reel', 'cassette', 'worn', 'wears', 'vinyl'] },
  eyelet: { d: 'M0 3.5Q2.5 0 5 3.5M2.5 3.6h.01', tags: ['watch', 'names', 'shows', 'see', 'look', 'reacting'] },
  press: { d: 'M.5 .5 2.5 2.5.5 4.5M4.5 .5 2.5 2.5l2 2', tags: ['dynamic', 'threshold', 'ducking', 'sidechain'] },
  plus: { d: 'M2.5 .5v4M.5 2.5h4', tags: ['makeup', 'gain', 'output', 'boost', 'stages', 'layer', 'several', 'auto'] },
  dot: { d: circle(2.5, 2.5, 1.1), tags: ['one', 'single', 'small'] },
  slash: { d: 'M.5 4.5l4-4', tags: ['cut', 'cuts', 'drops', 'drop', 'stop', 'error'] },
};

export type Corner = 'tl' | 'tr' | 'bl' | 'br';
export const CORNERS: readonly Corner[] = ['br', 'tr', 'bl', 'tl'];
export interface GlyphSpec { motif: string; accent: string; corner: Corner }

/** FNV-1a, 32 bit: a pop id's stable number. */
export function hashId(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

const WORD = /[a-z0-9]+(?:-[a-z0-9]+)*/g;
/** The pop's words with their weights: title 3, keywords 2, category and id 1, the line 1 (summed when repeated). */
export function popWords(p: Pick<PopListing, 'id' | 'title' | 'line' | 'keywords' | 'category'>): { words: Map<string, number>; text: string } {
  const words = new Map<string, number>();
  const add = (s: string | undefined, w: number) => { for (const m of (s ?? '').toLowerCase().match(WORD) ?? []) { words.set(m, (words.get(m) ?? 0) + w); for (const part of m.split('-')) if (part !== m) words.set(part, (words.get(part) ?? 0) + w); } };
  add(p.title, 3);
  for (const k of p.keywords ?? []) add(k, 2);
  add(p.category?.label, 1);
  add(p.id, 1);
  add(p.line, 1);
  const text = [p.title, ...(p.keywords ?? []), p.line].join(' ').toLowerCase();
  return { words, text };
}

function score(tags: readonly string[], w: { words: Map<string, number>; text: string }): number {
  let s = 0;
  for (const t of tags) s += t.includes(' ') ? (w.text.includes(t) ? 2 : 0) : (w.words.get(t) ?? 0);
  return s;
}

/** The best entry of a table for these words; ties keep the table's order; nothing matched: one picked by the hash. */
function pick(table: Readonly<Record<string, Motif>>, w: { words: Map<string, number>; text: string }, h: number, fallback: readonly string[] = Object.keys(table)): string {
  let best = '', top = 0;
  for (const n of Object.keys(table)) { const s = score(table[n]!.tags, w); if (s > top) { top = s; best = n; } }
  return best || fallback[h % fallback.length]!;
}
/** Accents that say nothing in particular, for a pop whose words call none. */
const PLAIN_ACCENTS = ['dot', 'spark', 'plus', 'ring'] as const;

/** What a pop's generated glyph draws: a motif from its words, an accent from the rest, a corner from its id. Deterministic. */
export function glyphSpec(p: Pick<PopListing, 'id' | 'title' | 'line' | 'keywords' | 'category'>): GlyphSpec {
  const w = popWords(p), h = hashId(p.id);
  const motif = pick(MOTIFS, w, h);
  // the accent says something the motif does not: its own tags don't count again
  const own = new Set(MOTIFS[motif]!.tags);
  const rest = { words: new Map([...w.words].filter(([k]) => !own.has(k))), text: w.text };
  const accent = pick(ACCENTS, rest, h >>> 3, PLAIN_ACCENTS);
  return { motif, accent, corner: CORNERS[(h >>> 7) % CORNERS.length]! };
}

export const GEN_PREFIX = 'gen:';
export const glyphName = (s: GlyphSpec): string => `${GEN_PREFIX}${s.motif}.${s.accent}.${s.corner}`;
/** The generated glyph name for a pop (popGlyph uses it only when the pop has no glyph of its own or of its engine). */
export const generatedGlyph = (p: Pick<PopListing, 'id' | 'title' | 'line' | 'keywords' | 'category'>): string => glyphName(glyphSpec(p));
export const isGeneratedGlyph = (name: string): boolean => name.startsWith(GEN_PREFIX);

export function parseGlyphName(name: string): GlyphSpec | undefined {
  if (!isGeneratedGlyph(name)) return undefined;
  const [motif, accent, corner] = name.slice(GEN_PREFIX.length).split('.');
  if (!motif || !MOTIFS[motif] || !accent || !ACCENTS[accent] || !CORNERS.includes(corner as Corner)) return undefined;
  return { motif, accent, corner: corner as Corner };
}

// ---- path data: parse, make absolute, move and scale ----

export type Seg = { c: 'M' | 'L' | 'C' | 'Q' | 'A' | 'Z'; v: number[] };
const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Path data as absolute M, L, C, Q, A and Z segments (H, V, S and T expanded). Throws on anything that is not valid path data. */
export function parsePath(d: string): Seg[] {
  const toks = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/g) ?? [];
  if (toks.join('').length !== d.replace(/[\s,]/g, '').length) throw new Error(`bad path data: ${d}`);
  const out: Seg[] = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lc: [number, number] | null = null, lq: [number, number] | null = null;
  const num = () => { const t = toks[i++]; const n = Number(t); if (t === undefined || !Number.isFinite(n)) throw new Error(`bad number in path: ${d}`); return n; };
  while (i < toks.length) {
    if (/[a-z]/i.test(toks[i]!)) cmd = toks[i++]!;
    else if (!cmd) throw new Error(`path must start with a command: ${d}`);
    const C = cmd.toUpperCase(), rel = cmd !== C;
    if (!out.length && C !== 'M') throw new Error(`path must start with M: ${d}`);
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { out.push({ c: 'Z', v: [] }); x = sx; y = sy; lc = lq = null; continue; }
    const a = Array.from({ length: ARGS[C]! }, num);
    if (C === 'M') { x = a[0]! + ox; y = a[1]! + oy; sx = x; sy = y; out.push({ c: 'M', v: [x, y] }); cmd = rel ? 'l' : 'L'; lc = lq = null; continue; }
    if (C === 'L' || C === 'H' || C === 'V' || C === 'T') {
      if (C === 'T') {
        const q: [number, number] = lq ? [2 * x - lq[0], 2 * y - lq[1]] : [x, y];
        const nx = a[0]! + ox, ny = a[1]! + oy;
        out.push({ c: 'Q', v: [q[0], q[1], nx, ny] }); lq = q; lc = null; x = nx; y = ny; continue;
      }
      x = C === 'V' ? x : a[0]! + ox; y = C === 'H' ? y : C === 'V' ? a[0]! + oy : a[1]! + oy;
      out.push({ c: 'L', v: [x, y] }); lc = lq = null; continue;
    }
    if (C === 'C' || C === 'S') {
      const c1: [number, number] = C === 'S' ? (lc ? [2 * x - lc[0], 2 * y - lc[1]] : [x, y]) : [a[0]! + ox, a[1]! + oy];
      const k = C === 'S' ? 0 : 2;
      const c2: [number, number] = [a[k]! + ox, a[k + 1]! + oy];
      x = a[k + 2]! + ox; y = a[k + 3]! + oy;
      out.push({ c: 'C', v: [...c1, ...c2, x, y] }); lc = c2; lq = null; continue;
    }
    if (C === 'Q') { const q: [number, number] = [a[0]! + ox, a[1]! + oy]; x = a[2]! + ox; y = a[3]! + oy; out.push({ c: 'Q', v: [...q, x, y] }); lq = q; lc = null; continue; }
    // A: rx ry rotation large sweep x y
    x = a[5]! + ox; y = a[6]! + oy;
    out.push({ c: 'A', v: [Math.abs(a[0]!), Math.abs(a[1]!), a[2]!, a[3] ? 1 : 0, a[4] ? 1 : 0, x, y] }); lc = lq = null;
  }
  return out;
}

const f = (n: number) => String(+n.toFixed(2));
/** Segments scaled by k and moved by (dx, dy), as compact absolute path data. */
export function placePath(segs: readonly Seg[], k: number, dx: number, dy: number): string {
  const X = (v: number) => f(v * k + dx), Y = (v: number) => f(v * k + dy);
  return segs.map((s) => {
    const v = s.v;
    switch (s.c) {
      case 'Z': return 'Z';
      case 'A': return `A${f(v[0]! * k)} ${f(v[1]! * k)} ${f(v[2]!)} ${v[3]} ${v[4]} ${X(v[5]!)} ${Y(v[6]!)}`;
      default: return s.c + v.map((n, i) => (i % 2 ? Y(n) : X(n))).join(' ');
    }
  }).join('');
}

/** The scale of the motif when an accent sits beside it, and where each sits. */
const MOTIF_K = 0.75;
const NEAR = 1, FAR = 10.2; // accent box origin (5 wide): near edge or far edge
const motifOffset = (accentAtFar: boolean) => (accentAtFar ? 0.3 : 3.7);

const pathCache = new Map<string, string>();
/** The path data of a generated glyph name ('gen:eq.arrows.br'), on the 16 grid; undefined for any other name. */
export function genGlyphPath(name: string): string | undefined {
  const hit = pathCache.get(name);
  if (hit) return hit;
  const s = parseGlyphName(name);
  if (!s) return undefined;
  const right = s.corner[1] === 'r', bottom = s.corner[0] === 'b';
  const d = placePath(parsePath(MOTIFS[s.motif]!.d), MOTIF_K, motifOffset(right), motifOffset(bottom))
    + placePath(parsePath(ACCENTS[s.accent]!.d), 1, right ? FAR : NEAR, bottom ? FAR : NEAR);
  pathCache.set(name, d);
  return d;
}

/** Points along a path (curves and arcs sampled), for tests: every point a stroke passes through. */
export function samplePath(d: string, steps = 12): [number, number][] {
  const pts: [number, number][] = [];
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const s of parsePath(d)) {
    const v = s.v;
    if (s.c === 'M') { x = sx = v[0]!; y = sy = v[1]!; pts.push([x, y]); continue; }
    if (s.c === 'Z') { x = sx; y = sy; continue; }
    if (s.c === 'L') { x = v[0]!; y = v[1]!; pts.push([x, y]); continue; }
    if (s.c === 'C' || s.c === 'Q') {
      for (let t = 1; t <= steps; t++) {
        const u = t / steps, m = 1 - u;
        if (s.c === 'C') pts.push([m * m * m * x + 3 * m * m * u * v[0]! + 3 * m * u * u * v[2]! + u * u * u * v[4]!, m * m * m * y + 3 * m * m * u * v[1]! + 3 * m * u * u * v[3]! + u * u * u * v[5]!]);
        else pts.push([m * m * x + 2 * m * u * v[0]! + u * u * v[2]!, m * m * y + 2 * m * u * v[1]! + u * u * v[3]!]);
      }
      x = v[v.length - 2]!; y = v[v.length - 1]!; continue;
    }
    // A, by the endpoint-to-centre conversion (SVG 1.1 appendix F.6)
    let [rx, ry] = [v[0]!, v[1]!];
    const phi = (v[2]! * Math.PI) / 180, fa = v[3]!, fs = v[4]!, x2 = v[5]!, y2 = v[6]!;
    if (!rx || !ry || (x === x2 && y === y2)) { x = x2; y = y2; pts.push([x, y]); continue; }
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const x1p = (cp * (x - x2)) / 2 + (sp * (y - y2)) / 2, y1p = (-sp * (x - x2)) / 2 + (cp * (y - y2)) / 2;
    const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const co = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, num / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
    const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
    const cx = cp * cxp - sp * cyp + (x + x2) / 2, cy = sp * cxp + cp * cyp + (y + y2) / 2;
    const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
    const n = steps * 3;
    for (let t = 1; t <= n; t++) {
      const a = t1 + (dt * t) / n;
      pts.push([cx + rx * Math.cos(a) * cp - ry * Math.sin(a) * sp, cy + rx * Math.cos(a) * sp + ry * Math.sin(a) * cp]);
    }
    x = x2; y = y2;
  }
  return pts;
}
