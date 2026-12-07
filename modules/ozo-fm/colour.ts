// ozo fm's colour pass: what the composer's phrase gets on top, decided after it is written and from its own seeded
// draws (never the composer's), so a kept moment rebuilds the same and moments kept before colour existed still play
// as they were. Three things, each faded in by the blend's weights as the puck moves:
//   - breaks: tumut's break builder (modules/synths/drums/breaks.ts) as a layer, its kit and chop style from the
//     genres that want it (Rush for jungle and DnB, Byte for chip and glitch, Punch for acid, Boom for hip-hop), a new
//     source every four phrases, a re-chop every two, stutters, reverse slices and pitch drops at phrase ends;
//   - atmosphere: breakdowns, bridges and dropouts at musical points (the last quarter of each 16 bars; with "lots"
//     the second quarter too), more often in airy corners: arps and noise drums out, long bass, pads and beds in, the
//     breaks half-time, filtered or gone, and a long reverb;
//   - warp: the textural, glitchy end (glitch / experimental bass, ambient glitch, a little of IDM and hyperpop):
//     granular smears, mangled chops with tape stops and pitch ramps, half-time wubuw, micro-edits at phrase ends,
//     texture swells.
import { ROWS, rng, type AcidStep, type DrumHit, type Phrase } from './compose';
import { GENRES, type Genre } from './genres';

export type AtmosLevel = 0 | 1 | 2;
export const ATMOS_LABELS = ['None', 'Some', 'Lots'] as const;

export type BreakStyle = Genre['brkStyle'];
export interface BreakCell { src: number; reverse: boolean; pitch: number; stutter: number; gain: number; mute: boolean }
export interface BreakPlan {
  /** Level 0..1 (the blend's weight for breaks); the engine fades to it. */
  w: number;
  style: BreakStyle;
  kit: string;
  /** Which break in the bank (index), chosen every four phrases. */
  source: number;
  bpm: number;
  swing: number;
  ghost: number;
  /** The chop seed (a new chop every two phrases); the cells come from it and the phrase-end edits. */
  chop: number;
  /** Phrase-end edits on the last cells, and the atmosphere's treatment of the whole loop. */
  ends: { cell: number; reverse?: boolean; pitch?: number; stutter?: number; gain?: number; mute?: boolean }[];
  mode: 'full' | 'half' | 'filtered' | 'drop';
  /** Tape stop over the last eighth (warp). */
  tapeStop: boolean;
  grit: { bits: number; rate: number; sat: number; vinyl: number };
}

export interface Atmos { kind: 'breakdown' | 'bridge' | 'dropout'; enter: boolean; exit: boolean }

export interface Colour {
  brk: BreakPlan | null;
  atmos: Atmos | null;
  /** 0..1 */
  warp: number;
  air: number;
}

const BY_ID = new Map(GENRES.map((g) => [g.id, g]));
export const BREAK_COUNT = 8;
const STYLE_GRIT: Record<BreakStyle, BreakPlan['grit']> = {
  hiphop: { bits: 12, rate: 26000, sat: 0.25, vinyl: 0.35 },
  breaks: { bits: 14, rate: 36000, sat: 0.2, vinyl: 0.1 },
  jungle: { bits: 12, rate: 30000, sat: 0.3, vinyl: 0.15 },
  dnb: { bits: 14, rate: 40000, sat: 0.2, vinyl: 0.05 },
};
const SWING: Record<BreakStyle, number> = { hiphop: 0.57, breaks: 0.54, jungle: 0.55, dnb: 0.52 };

/** A stable integer from parts (FNV-1a), for the colour's own seeded draws. */
export function mix(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) { h ^= p >>> 0; h = Math.imul(h, 0x01000193) >>> 0; h ^= (p / 4294967296) >>> 0; h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Where the colour comes from: the phrase's blend (ids and weights) in genre traits. */
export function traits(p: Pick<Phrase, 'blend'>): { brk: number; warp: number; air: number; lead: Genre | null } {
  let brk = 0, warp = 0, air = 0, lead: Genre | null = null, best = 0;
  for (const b of p.blend) {
    const g = BY_ID.get(b.id);
    if (!g) continue;
    brk += g.brk * b.w; warp += g.warp * b.w; air += g.air * b.w;
    if (g.brk * b.w > best) { best = g.brk * b.w; lead = g; }
  }
  return { brk, warp, air, lead };
}

/** Is phrase n an atmospheric one (and where in its run)? Decided per run from the seed, the level and the air. */
export function atmosAt(seed: number, n: number, level: AtmosLevel, air: number, warp: number): Atmos | null {
  if (level === 0 || n < 4) return null;
  const pos = n % 8;
  const spots = level === 2 ? [2, 3, 6, 7] : [6, 7];
  if (!spots.includes(pos)) return null;
  const run = Math.floor(n / 4);
  const r = rng(mix(seed, run, 0xa7a7));
  const p = Math.min(0.95, (level === 2 ? 0.45 + 0.5 * air : 0.2 + 0.6 * air) + 0.25 * warp);
  if (r() >= p) return null;
  const k = r();
  const kind: Atmos['kind'] = warp > 0.4 && k < 0.5 ? 'dropout' : k < 0.6 ? 'breakdown' : 'bridge';
  return { kind, enter: pos % 4 === 2, exit: pos % 4 === 3 };
}

const PC: Record<string, number> = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const fitTo = (n: number, lo: number, hi: number) => { while (n < lo) n += 12; while (n > hi) n -= 12; return n; };
const EMPTY_CELL = '--- . .. ...';

/** The colour of phrase `p` (its index is the phrase number), and the phrase as it should sound with it. */
export function colour(p: Phrase, seed: number, level: AtmosLevel): { phrase: Phrase; fx: Colour } {
  const n = p.index;
  const t = traits(p);
  const atmos = atmosAt(seed, n, level, t.air, t.warp);
  const r = rng(mix(seed, n, 0xc010));
  const out: Phrase = { ...p, rows: [...p.rows], acid: p.acid.map((a) => ({ ...a })), drums: p.drums.map((h) => [...h]), pad: p.pad.map((c) => [...c]) };

  // Breaks.
  let brk: BreakPlan | null = null;
  const w = Math.min(1, t.brk * 1.15);
  if (w >= 0.12 && t.lead && p.tempo >= 85 && p.tempo <= 180) {
    const style = t.lead.brkStyle;
    const ends: BreakPlan['ends'] = [];
    // phrase ends: a roll on the last eighth, sometimes a reversed slice before it, a pitch drop into the turn
    ends.push({ cell: 15, stutter: r() < 0.5 ? 2 : 4, gain: 0.85 });
    if (r() < 0.45) ends.push({ cell: 14, reverse: true, gain: 0.8 });
    if (r() < 0.3 + t.warp * 0.5) ends.push({ cell: 13, pitch: -5, stutter: 2 });
    if (t.warp > 0.3) {
      // mangled: pitch ramps down the last bar, an octave-up roll, a dropped slice
      for (let c = 8; c < 16; c++) if (r() < t.warp * 0.35) ends.push({ cell: c, pitch: -Math.round(1 + r() * 7), stutter: r() < 0.5 ? 3 : 1 });
      if (r() < t.warp * 0.5) ends.push({ cell: 6 + Math.floor(r() * 4), pitch: 12, stutter: 4, gain: 0.7 });
      if (r() < t.warp * 0.4) ends.push({ cell: 4 + Math.floor(r() * 8), mute: true });
    }
    const g = STYLE_GRIT[style];
    brk = {
      w, style, kit: t.lead.brkKit,
      source: Math.floor(rng(mix(seed, Math.floor(n / 4), 0xb4ea))() * BREAK_COUNT),
      bpm: p.tempo, swing: p.groove ? SWING[style] + 0.03 : SWING[style], ghost: 0.75,
      chop: mix(seed, Math.floor(n / 2), 0xc409) % 100000,
      ends, mode: 'full', tapeStop: t.warp > 0.35 && r() < t.warp * 0.6,
      // grit stays mild: no bit or rate drops that would put hash into 8-14 kHz
      grit: { bits: Math.max(11, Math.round(g.bits - t.warp * 2)), rate: Math.max(24000, g.rate), sat: Math.min(0.5, g.sat + t.warp * 0.2), vinyl: Math.min(0.6, g.vinyl + t.warp * 0.25) },
    };
  }

  // Warp (outside atmosphere): half-time wubuw, chip micro-edits at the phrase end.
  if (t.warp > 0.3 && !atmos) {
    if (out.acid.length && r() < t.warp) out.acid = out.acid.map((a, i) => (i % 8 === 0 && a.note !== null ? { ...a, len: 6, accent: true, slide: false } : i % 8 === 0 ? a : { note: null, accent: false, slide: false, len: 1 }));
    if (r() < t.warp * 0.8) { const from = ROWS - 4 - Math.floor(r() * 2) * 2; for (let i = from + 1; i < ROWS; i++) out.rows[i] = out.rows[from]!; }
    if (!out.texture && r() < t.warp) out.texture = 'Tape bed';
  }

  // Atmosphere.
  if (atmos) {
    out.section = 'atmos';
    out.rows = out.rows.map((row, i) => {
      const c = row.split('|');
      c[1] = EMPTY_CELL; c[3] = EMPTY_CELL;
      if (atmos.kind === 'dropout' && i < 16) c[0] = i === 0 ? c[0]!.replace(/^\S+/, '===') : EMPTY_CELL;
      return c.join('|');
    });
    const rest: AcidStep = { note: null, accent: false, slide: false, len: 1 };
    if (out.acid.length) out.acid = out.acid.map((a, i) => (atmos.kind === 'dropout' && i < 16 ? rest : i % 16 === 0 ? { note: a.note ?? out.acid.find((x) => x.note !== null)?.note ?? null, accent: false, slide: false, len: 14 } : rest));
    out.drums = out.drums.map((h, i): DrumHit[] => (atmos.kind === 'breakdown' && i % 16 === 0 ? h.filter((x) => x.v === 'kick').map((x) => ({ ...x, vel: x.vel * 0.6 })) : []));
    if (!out.pad.length) {
      out.pad = [0, 1].map((bar) => { const root = PC[p.chords[bar] ?? p.chords[0] ?? 'C'] ?? 0; const base = fitTo(48 + root, 48, 59); return [base, base + 7, base + 12, base + 14].map((x) => fitTo(x, 48, 72)); });
      if (t.warp > 0.4) out.padEngine = 'humuh';
    }
    out.texture = out.texture ?? (t.warp > 0.4 ? 'Tape bed' : 'Night wind');
    if (brk) brk = { ...brk, mode: atmos.kind === 'dropout' ? 'drop' : atmos.kind === 'breakdown' ? 'half' : 'filtered', tapeStop: atmos.exit && t.warp > 0.2 };
  }

  return { phrase: out, fx: { brk, atmos, warp: t.warp, air: t.air } };
}

/** The break's cells: the builder's chop for the plan's style and seed, then the phrase-end edits and the mode. */
export function planCells(base: BreakCell[], plan: BreakPlan): BreakCell[] {
  const cells = base.map((c) => ({ ...c }));
  for (const e of plan.ends) {
    const c = cells[e.cell]!;
    if (e.reverse !== undefined) c.reverse = e.reverse;
    if (e.pitch !== undefined) c.pitch = e.pitch;
    if (e.stutter !== undefined) c.stutter = e.stutter;
    if (e.gain !== undefined) c.gain = e.gain;
    if (e.mute !== undefined) c.mute = e.mute;
  }
  if (plan.mode === 'half') for (const c of cells) { c.pitch = -12; c.stutter = 1; }
  if (plan.mode === 'drop') cells.forEach((c, i) => { c.mute = i < 14; if (i >= 14) { c.reverse = true; c.gain = 0.7; } });
  return cells;
}
