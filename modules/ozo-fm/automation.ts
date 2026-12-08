// ozo fm's effect automation, EDM-style (8 Dec 2026: "build in automations for the effects on the instruments ...
// learning from how edm does automations and blending"). Pure: a phrase in, its automation out as data (points on
// the AudioContext timeline, linear between them), so the tests read every curve. automationAudio.ts plays it.
//
// The composer writes two-bar phrases on a 16-phrase cycle (compose.ts CYCLE): intro, groove, full, break, build. A
// build is always followed by a groove or full phrase, so that phrase is the drop. The moves (sound.ts AUTO_MOVES):
//  - filterBuild: over break + build (up to 4 bars), the low-pass opens and the high-pass climbs (most of it in the
//    last bar, a resonance hint at the top), and everything snaps open on the drop's downbeat (a 12 ms glide). An
//    intro opens its low-pass the other way round.
//  - riser: a noise riser (and a pitch riser where the genre likes one) over the build, extra snare hits rolling up to
//    32nds in its last bar, an impact and downlifter on the drop. Capped well under the limiter's headroom.
//  - sidechain: pads, bass, texture (and a little chip and lead) duck on every kick; depth and release per genre.
//  - throws: the last lead or vocal note before a gap thrown into a tempo-synced delay or the long reverb; dub genres
//    throw into a high-feedback delay that rings on.
//  - wobble: a tempo-synced LFO on wubuw's filter (dubstep, riddim, psybass), its rate picked per bar from the
//    genre's (1/4, 1/8, 1/8T, 1/16), faster in builds.
//  - breakdown: drums faded down in a break (and the colour pass's breakdowns), pads opened and sent into the reverb,
//    then brought back in over the build.
//  - rides: slow low-pass and reverb rides on the pads and chip across the 32-bar cycle, so long stretches breathe.
//  - transitions: when the leading genre changes, DJ-style: the outgoing phrase's last bar low-cuts the bass and
//    closes the music's low-pass, with an echo-out on the lead; the incoming bass comes back on the phrase's downbeat
//    and the low-pass reopens over its first bar. A deck handover (the stream page's crossfade) uses planOutro.
// `amount` scales every depth (0.5 as designed, 0 nothing); a move off is flat; `on: false` is no automation at all.
import type { AutomationSound } from '../broadcast/sound';
import type { DrumHit, Section } from './compose';
import { ALL_GENRES } from './genres';

export const MOVE_IDS = ['filterBuild', 'riser', 'sidechain', 'throws', 'wobble', 'breakdown', 'rides', 'transitions'] as const;
export type Move = (typeof MOVE_IDS)[number];
export type { AutomationSound };

/** On, as designed, every move: the same as sound.ts defaultSound().automation (a test keeps them equal). */
export const defaultAutomation = (): AutomationSound => ({ on: true, amount: 0.5, moves: Object.fromEntries(MOVE_IDS.map((m) => [m, true])) as AutomationSound['moves'] });

/** The buses the moves touch (an automation strip sits in front of each). */
export const STRIPS = ['chip', 'lead', 'bass', 'pad', 'drums', 'tex', 'vox', 'breaks'] as const;
export type Strip = (typeof STRIPS)[number];
/** Per strip: high-pass and its Q, low-pass, a level, the sidechain duck, the wobble filter, and three sends (the
 *  reverb ride, the delay throw and the reverb throw). `fb` is the shared delay's feedback (strip 'fx'). */
export type Param = 'hp' | 'hpQ' | 'lp' | 'level' | 'duck' | 'wob' | 'verb' | 'dly' | 'tverb' | 'fb';
export const NEUTRAL: Record<Param, number> = { hp: 20, hpQ: 0.707, lp: 20000, level: 1, duck: 1, wob: 20000, verb: 0, dly: 0, tverb: 0, fb: 0.3 };

/** A point: the param reaches `v` at `t` (seconds on the AudioContext clock), linearly from the point before. */
export interface Pt { t: number; v: number }
export interface Lane { strip: Strip | 'fx'; param: Param; pts: Pt[] }
export type AutoEvent =
  | { kind: 'riser'; t: number; dur: number; peak: number; pitch: boolean }
  | { kind: 'impact'; t: number; peak: number; dur: number }
  | { kind: 'snare'; t: number; vel: number };
export interface Plan { t0: number; dur: number; lanes: Lane[]; events: AutoEvent[]; /** Which moves acted (tests, the HUD). */ moves: Move[] }

/** What the planner reads of a phrase (compose.ts Phrase has all of it). */
export interface AutoPhrase {
  index: number; section: Section; genre: string; tempo: number;
  blend?: { id: string; w: number }[];
  drums: DrumHit[][];
  rows?: string[];
  acid: { note: number | null }[];
  lead?: { notes: { row: number; len: number; arp: boolean }[] };
  vox?: { notes: { row: number; len: number }[] } | null;
  fx?: { atmos?: { kind: 'breakdown' | 'bridge' | 'dropout' } | null } | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Per-genre defaults

/** How each genre automates, depths 0..1 at amount 0.5. `release` in beats; `rates` (wobble) in beats. */
export interface GenreAuto {
  build: number; riser: number; pitchRiser: boolean;
  pump: number; release: number;
  throws: number; dub: boolean;
  wobble: number; rates: number[];
  breakdown: number; rides: number; swap: number;
}
const base: GenreAuto = { build: 0.5, riser: 0.4, pitchRiser: false, pump: 0.25, release: 0.5, throws: 0.3, dub: false, wobble: 0, rates: [], breakdown: 0.5, rides: 0.5, swap: 0.7 };
const fam = (o: Partial<GenreAuto>): GenreAuto => ({ ...base, ...o });
const Q = 1, E = 0.5, ET = 1 / 3, S = 0.25;

/** By the genre map's family (genres.gen.json `family`). */
export const FAMILY_AUTO: Record<string, GenreAuto> = {
  'chip / tracker': fam({ build: 0.6, riser: 0.5, pump: 0.3, release: 0.4, throws: 0.3 }),
  // metal (Pulse pit): breakdowns are the drop, so big builds and impacts, a dry mix (few throws), barely any pump
  'chip / metal': fam({ build: 0.7, riser: 0.8, pump: 0.15, release: 0.25, throws: 0.15, breakdown: 0.9, rides: 0.3 }),
  'bass music': fam({ build: 0.9, riser: 0.9, pitchRiser: true, pump: 0.5, release: 0.4, throws: 0.4, breakdown: 0.7, rides: 0.4 }),
  'breaks / jungle / DnB': fam({ build: 0.8, riser: 0.7, pump: 0.2, release: 0.3, throws: 0.35, breakdown: 0.6 }),
  'techno / house': fam({ build: 0.8, riser: 0.6, pump: 0.5, release: 0.5, throws: 0.3, breakdown: 0.6, rides: 0.6 }),
  'ambient / drone': fam({ build: 0.2, riser: 0.1, pump: 0.05, release: 1, throws: 0.5, breakdown: 0.3, rides: 1, swap: 0.4 }),
  'IDM / glitch': fam({ build: 0.4, riser: 0.3, pump: 0.15, release: 0.4, throws: 0.5, rides: 0.8 }),
  'hip-hop / beat scene': fam({ build: 0.3, riser: 0.2, pump: 0.2, release: 0.5, throws: 0.45, breakdown: 0.5, rides: 0.6 }),
  'synthwave / vapor': fam({ build: 0.6, riser: 0.5, pitchRiser: true, pump: 0.45, release: 0.6, throws: 0.35, rides: 0.7 }),
  'footwork / juke': fam({ build: 0.3, riser: 0.3, pump: 0.2, release: 0.3, throws: 0.3 }),
  'UKG / 2-step': fam({ build: 0.6, riser: 0.5, pump: 0.35, release: 0.45, throws: 0.4 }),
  'trance / psy': fam({ build: 1, riser: 1, pitchRiser: true, pump: 0.5, release: 0.5, throws: 0.4, breakdown: 0.8, rides: 0.6 }),
  'dub / reggae / dancehall': fam({ build: 0.2, riser: 0.1, pump: 0.1, release: 0.6, throws: 0.8, dub: true, breakdown: 0.6, rides: 0.6 }),
  'jazz-adjacent': fam({ build: 0.3, riser: 0.2, pump: 0.15, release: 0.5, throws: 0.3, rides: 0.6 }),
  'world rhythms': fam({ build: 0.4, riser: 0.3, pump: 0.25, release: 0.45, throws: 0.3 }),
  others: fam({ build: 0.8, riser: 0.8, pitchRiser: true, pump: 0.35, release: 0.35, throws: 0.3 }),
};

/** Genres that automate unlike their family. */
export const GENRE_AUTO: Record<string, Partial<GenreAuto>> = {
  'deep-dubstep': { wobble: 0.6, rates: [Q, E, ET], pump: 0.4, dub: true, throws: 0.6 },
  'melodic-dubstep': { pump: 0.7, release: 0.6, wobble: 0.4, rates: [E, ET, Q] },
  riddim: { wobble: 0.9, rates: [E, ET, S, S], pump: 0.45, release: 0.3 },
  psybass: { wobble: 0.7, rates: [S, E, ET], pump: 0.4 },
  'future-bass': { pump: 0.8, release: 0.75, riser: 1 },
  trap: { pump: 0.3, release: 0.3, build: 0.6 },
  'glitch-hop': { wobble: 0.4, rates: [E, S] },
  'dark-textural-halftime': { pump: 0.3, rides: 0.7, throws: 0.5 },
  wave: { pump: 0.6, release: 0.7, rides: 0.7 },
  'house-deep-house': { pump: 0.6, release: 0.55 },
  'tech-house': { pump: 0.55, release: 0.45 },
  techno: { pump: 0.4, release: 0.4, rides: 0.8 },
  'minimal-techno': { pump: 0.25, build: 0.5, riser: 0.3, rides: 0.9 },
  'dub-techno': { pump: 0.12, build: 0.3, riser: 0.15, throws: 0.8, dub: true, rides: 1 },
  'acid-lines': { pump: 0.4, build: 0.9 },
  'afro-house': { pump: 0.4, riser: 0.4 },
  amapiano: { pump: 0.3, riser: 0.3, throws: 0.4 },
  'liquid-dnb': { pump: 0.25, release: 0.4, rides: 0.7 },
  neurofunk: { wobble: 0.35, rates: [S, E] },
  'speed-garage': { wobble: 0.3, rates: [E, S], pump: 0.45 },
  'future-garage': { pump: 0.3, throws: 0.55, rides: 0.8 },
  psytrance: { pump: 0.35, release: 0.3 },
  'trip-hop': { throws: 0.55, dub: true },
  'witch-house': { throws: 0.5, rides: 0.8 },
  phonk: { pump: 0.4, release: 0.4 },
  'lo-fi-hip-hop': { pump: 0.25, release: 0.6, rides: 0.8 },
  reggaeton: { pump: 0.3 }, 'reggaeton-dembow': { pump: 0.3 },
  'hardcore-gabber': { pump: 0.3, release: 0.25 },
  hyperpop: { pump: 0.6, release: 0.4, riser: 0.9 },
  'ambient-drone': { pump: 0, build: 0.1, riser: 0, swap: 0.3 },
};

const familyOf = new Map(ALL_GENRES.map((g) => [g.id, g.family]));
/** One genre's automation (its family's, with its own changes). Unknown ids get the middle of the road. */
export function autoFor(id: string): GenreAuto {
  return { ...(FAMILY_AUTO[familyOf.get(id) ?? ''] ?? base), ...(GENRE_AUTO[id] ?? {}) };
}
/** A blend's automation: numbers weighted by the blend, the leading genre's wobble rates and dub feel. */
export function autoForBlend(p: Pick<AutoPhrase, 'genre' | 'blend'>): GenreAuto {
  const ws = p.blend?.length ? p.blend : [{ id: p.genre, w: 1 }];
  const sum = ws.reduce((a, x) => a + x.w, 0) || 1;
  const top = autoFor(p.genre);
  const out: GenreAuto = { ...top };
  for (const k of ['build', 'riser', 'pump', 'release', 'throws', 'wobble', 'breakdown', 'rides', 'swap'] as const) out[k] = ws.reduce((a, x) => a + autoFor(x.id)[k] * x.w, 0) / sum;
  // wobble only where the leading genre wobbles (a dubstep neighbour's weight must not wobble a house phrase)
  if (!top.rates.length) out.wobble = 0;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Helpers

/** amount → depth multiplier: 0 → 0, 0.5 → 1 (as designed), 1 → 1.6. */
export const depthOf = (amount: number): number => { const a = Math.min(1, Math.max(0, amount)); return a <= 0.5 ? a * 2 : 1 + (a - 0.5) * 1.2; };
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
/** Log-frequency interpolation: k=0 → a, k=1 → b. */
const logLerp = (a: number, b: number, k: number) => a * (b / a) ** clamp(k);
/** Small stable hash for per-phrase choices (same phrase, same choice). */
export const hash = (...n: number[]): number => { let h = 2166136261; for (const x of n) { h ^= Math.floor(x) & 0xffff; h = Math.imul(h, 16777619) >>> 0; h ^= (Math.floor(x) >>> 16); h = Math.imul(h, 16777619) >>> 0; } return (h >>> 0) / 4294967296; };
const SNAP = 0.012;
/** The most a riser or impact peaks at (linear, before the master): about -20 dBFS, so it never eats the headroom. */
export const RISER_CAP = 0.1;
/** The most any high-pass Q gets (a hint of resonance, never a whistle). */
export const Q_CAP = 2.5;
/** The most the delay's feedback gets (dub throws ring on but always die away). */
export const FB_CAP = 0.82;
const ROWS = 32;

const isDrop = (p: AutoPhrase, prev: AutoPhrase | null) => prev?.section === 'build' && (p.section === 'full' || p.section === 'groove');
const leadsToDrop = (p: AutoPhrase, next: AutoPhrase | null) => p.section === 'build' && !!next && (next.section === 'full' || next.section === 'groove');

/** Rows with a kick: tumut's, else pipip's noise column (kick or noise-kick instrument). */
export function kickRows(p: Pick<AutoPhrase, 'drums' | 'rows'>): number[] {
  const out: number[] = [];
  p.drums.forEach((hits, r) => { if (hits.some((h) => h.v === 'kick' && h.vel > 0.2)) out.push(r); });
  if (out.length || !p.rows) return out;
  p.rows.forEach((row, r) => { const c = row.split('|')[3]?.trim().split(/\s+/); if (c && /^[A-G][-#]\d$/.test(c[0]!) && (c[1] === '5' || c[1] === '8')) out.push(r); });
  return out;
}

/** The notes a throw may take: the lead (non-arp) on its engine, else pipip's lead column; vovov's notes. */
function throwNotes(p: AutoPhrase): { strip: Strip; notes: { row: number; len: number }[] }[] {
  const out: { strip: Strip; notes: { row: number; len: number }[] }[] = [];
  if (p.lead?.notes.length) out.push({ strip: 'lead', notes: p.lead.notes.filter((n) => !n.arp) });
  else if (p.rows) {
    const notes: { row: number; len: number }[] = [];
    p.rows.forEach((row, r) => { const c = row.split('|')[0]?.trim() ?? ''; if (/^[A-G][-#]\d/.test(c)) { const last = notes.at(-1); if (last) last.len = r - last.row; notes.push({ row: r, len: ROWS - r }); } else if (c.startsWith('===')) { const last = notes.at(-1); if (last && last.row + last.len > r) last.len = r - last.row; } });
    out.push({ strip: 'chip', notes });
  }
  if (p.vox?.notes.length) out.push({ strip: 'vox', notes: p.vox.notes });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The planner

export interface PlanCtx {
  /** The phrase's first row on the AudioContext clock, and one row (a sixteenth) in seconds. */
  t0: number; row: number;
  prev: AutoPhrase | null; next: AutoPhrase | null;
  settings: AutomationSound;
}

type Grid = Record<Strip, Partial<Record<Param, number[]>>>;
const GRID_PARAMS: Param[] = ['hp', 'hpQ', 'lp', 'level', 'verb'];
/** How each grid param combines several moves: high-passes and resonance take the highest, low-passes the lowest,
 *  levels multiply, sends take the most. */
const combine: Record<string, (a: number, b: number) => number> = { hp: Math.max, hpQ: Math.max, lp: Math.min, level: (a, b) => a * b, verb: Math.max };

/** Every move for one phrase, as lanes and events (none in the past of t0; the binding clamps to the clock). */
export function planPhrase(p: AutoPhrase, c: PlanCtx): Plan {
  const s = c.settings, t0 = c.t0, row = c.row, dur = ROWS * row, beat = 4 * row;
  const k = s.on ? depthOf(s.amount) : 0;
  const on = (m: Move) => k > 0 && s.moves[m];
  const g = autoForBlend(p);
  const moves = new Set<Move>();
  const grid: Grid = Object.fromEntries(STRIPS.map((st) => [st, {}])) as Grid;
  /** Fold a move's value at each of the 33 row edges (x = 0..1 through the phrase) into a strip's param. */
  const put = (st: Strip, param: Param, f: (x: number) => number) => {
    const arr = (grid[st][param] ??= Array.from({ length: ROWS + 1 }, () => NEUTRAL[param]));
    for (let i = 0; i <= ROWS; i++) arr[i] = combine[param]!(arr[i]!, f(i / ROWS));
  };
  const music: Strip[] = ['chip', 'lead', 'pad', 'tex', 'vox', 'bass'];
  const events: AutoEvent[] = [];
  const lanes: Lane[] = [];

  // filterBuild: the window is break + build (4 bars) or the build alone; drops snap open (every phrase starts from
  // neutral, so the drop's first point, 12 ms in, is fully open).
  if (on('filterBuild') && g.build > 0) {
    const d = clamp(g.build * k);
    let span: [number, number] | null = null;
    if (p.section === 'build') span = c.prev?.section === 'break' ? [0.5, 1] : [0, 1];
    else if (p.section === 'break' && c.next?.section === 'build') span = [0, 0.5];
    if (span) {
      moves.add('filterBuild');
      const [a, b] = span, w = (x: number) => a + (b - a) * x;
      const hpTop: Record<Strip, number> = { chip: 350, lead: 300, bass: 420, pad: 650, tex: 900, vox: 260, drums: 140, breaks: 220 };
      for (const st of STRIPS) {
        put(st, 'hp', (x) => logLerp(20, hpTop[st], w(x) ** 2.2 * d));
        put(st, 'hpQ', (x) => NEUTRAL.hpQ + (Q_CAP - NEUTRAL.hpQ) * w(x) ** 3 * d);
      }
      for (const st of music) if (st !== 'bass') put(st, 'lp', (x) => logLerp(20000, 900, (1 - w(x)) ** 1.5 * d));
    }
    if (p.section === 'intro') {
      moves.add('filterBuild');
      for (const st of music) put(st, 'lp', (x) => logLerp(20000, 700, (1 - x) ** 2 * d * 0.7));
    }
  }

  // riser: noise (and pitch) riser over the build into a drop, snare roll in its last bar; impact on the drop.
  if (on('riser') && g.riser > 0) {
    const d = clamp(g.riser * k, 0, 1.6);
    if (leadsToDrop(p, c.next)) {
      moves.add('riser');
      events.push({ kind: 'riser', t: t0, dur, peak: Math.min(RISER_CAP, 0.07 * d), pitch: g.pitchRiser && d > 0.4 });
      if (p.drums.some((h) => h.length)) {
        for (let r = 17; r < ROWS; r += 2) events.push({ kind: 'snare', t: t0 + r * row, vel: Math.min(0.7, (0.12 + 0.4 * ((r - 16) / 16)) * d) });
        for (let r = 28; r < ROWS; r++) events.push({ kind: 'snare', t: t0 + (r + 0.5) * row, vel: Math.min(0.7, 0.45 * d) });
      }
    }
    if (isDrop(p, c.prev)) { moves.add('riser'); events.push({ kind: 'impact', t: t0, peak: Math.min(RISER_CAP, 0.08 * d), dur: 8 * row }); }
  }

  // breakdown: drums down through a break (and the colour pass's breakdown phrases), pads open and into the reverb;
  // the build after a break brings the drums back in.
  if (on('breakdown') && g.breakdown > 0) {
    const d = clamp(g.breakdown * k);
    const atm = p.fx?.atmos?.kind;
    if (p.section === 'break' || atm === 'breakdown') {
      moves.add('breakdown');
      const low = 1 - 0.85 * d;
      for (const st of ['drums', 'breaks'] as Strip[]) put(st, 'level', (x) => 1 - (1 - low) * clamp(x * 4));
      put('pad', 'verb', (x) => 0.35 * d * clamp(x * 2));
      put('lead', 'verb', (x) => 0.2 * d * clamp(x * 2));
      put('chip', 'verb', (x) => 0.15 * d * clamp(x * 2));
    } else if (p.section === 'build' && c.prev?.section === 'break') {
      moves.add('breakdown');
      const low = 1 - 0.85 * d;
      for (const st of ['drums', 'breaks'] as Strip[]) put(st, 'level', (x) => low + (1 - low) * x ** 1.5);
      put('pad', 'verb', (x) => 0.35 * d * (1 - x));
    }
  }

  // rides: across the 32-bar cycle, the pads' low-pass and the reverb sends breathe (a slow sine on the bar clock).
  if (on('rides') && g.rides > 0) {
    moves.add('rides');
    const d = clamp(g.rides * k);
    const bar0 = p.index * 2;
    const ph = (x: number) => Math.sin(((bar0 + 2 * x) / 32) * 2 * Math.PI);
    const ph2 = (x: number) => Math.sin(((bar0 + 2 * x) / 24) * 2 * Math.PI + 1.3);
    put('pad', 'lp', (x) => logLerp(20000, 3500, (0.5 + 0.5 * ph(x)) * d * 0.8));
    put('tex', 'lp', (x) => logLerp(20000, 2500, (0.5 + 0.5 * ph2(x)) * d * 0.7));
    put('pad', 'verb', (x) => 0.12 * d * (0.5 - 0.5 * ph(x)));
    put('chip', 'verb', (x) => 0.08 * d * (0.5 + 0.5 * ph2(x)));
    put('chip', 'hp', (x) => logLerp(20, 160, (0.5 + 0.5 * ph2(x)) * d * 0.6));
  }

  // transitions: the leading genre changes at the next phrase (outgoing) or changed at this one (incoming).
  const fb: Pt[] = [];
  const sends: Record<'dly' | 'tverb', Partial<Record<Strip, Pt[]>>> = { dly: {}, tverb: {} };
  const send = (which: 'dly' | 'tverb', st: Strip, pts: Pt[]) => { (sends[which][st] ??= []).push(...pts); };
  if (on('transitions') && g.swap > 0) {
    const d = clamp(g.swap * k);
    if (c.next && c.next.genre !== p.genre) {
      moves.add('transitions');
      // the last bar: bass low-cut (the outgoing bass leaves), the music's low-pass eases down, an echo-out on the lead
      put('bass', 'hp', (x) => logLerp(20, 300, clamp((x - 0.5) * 2) ** 1.5 * clamp(d * 1.4))); // a bass cut is decisive
      for (const st of ['chip', 'lead', 'pad', 'tex'] as Strip[]) put(st, 'lp', (x) => logLerp(20000, 2200, clamp((x - 0.5) * 2) ** 2 * d));
      const te = t0 + dur - beat;
      for (const st of ['lead', 'chip', 'vox'] as Strip[]) send('dly', st, [{ t: te - 0.005, v: 0 }, { t: te + 0.01, v: 0.55 * d }, { t: t0 + dur - 0.02, v: 0.55 * d }, { t: t0 + dur, v: 0 }]);
      fb.push({ t: te, v: NEUTRAL.fb }, { t: te + 0.05, v: Math.min(FB_CAP, 0.5 + 0.2 * d) });
    }
    if (c.prev && c.prev.genre !== p.genre) {
      moves.add('transitions');
      // the incoming bass is in on the downbeat (the swap); the low-pass reopens over the first bar
      for (const st of ['chip', 'lead', 'pad', 'tex'] as Strip[]) put(st, 'lp', (x) => logLerp(20000, 2200, (1 - clamp(x * 2)) ** 2 * d));
    }
  }

  // throws: the last lead or vocal note before a gap (4 rows or more, or the phrase's end into a break or build).
  if (on('throws') && g.throws > 0) {
    const d = clamp(g.throws * k, 0, 1.6);
    const gapAfter = !c.next || c.next.section === 'break' || c.next.section === 'build' || c.next.section === 'intro';
    for (const { strip, notes } of throwNotes(p)) {
      if (!notes.length || hash(p.index, strip.length, 7) >= clamp(g.throws * k * 0.8, 0, 0.95)) continue;
      let pick: { row: number; len: number } | null = null;
      for (let i = notes.length - 1; i >= 0 && !pick; i--) {
        const n = notes[i]!, nextRow = notes[i + 1]?.row ?? (gapAfter ? Infinity : ROWS + 2);
        if (nextRow - (n.row + n.len) >= 4) pick = n;
      }
      if (!pick) continue;
      moves.add('throws');
      const ts = t0 + pick.row * row, te = t0 + Math.min(ROWS, pick.row + Math.max(1, pick.len)) * row;
      const lvl = Math.min(0.85, 0.45 + 0.25 * d);
      const delay = g.dub || hash(p.index, 3) < 0.6;
      send(delay ? 'dly' : 'tverb', strip, [{ t: Math.max(t0, ts - 0.004), v: 0 }, { t: ts + 0.008, v: lvl }, { t: Math.max(ts + 0.01, te - 0.01), v: lvl }, { t: te + 0.02, v: 0 }]);
      if (g.dub && delay) fb.push({ t: ts, v: NEUTRAL.fb }, { t: ts + 0.05, v: Math.min(FB_CAP, 0.62 + 0.15 * d) }, { t: Math.min(t0 + dur, te + 6 * beat), v: NEUTRAL.fb });
    }
  }

  // Grid lanes: a 12 ms glide to the phrase's first value (a snap on drops), then a point per row.
  for (const st of STRIPS) for (const param of GRID_PARAMS) {
    const arr = grid[st][param] ?? Array.from({ length: ROWS + 1 }, () => NEUTRAL[param]);
    lanes.push({ strip: st, param, pts: [{ t: t0 + SNAP, v: arr[0]! }, ...arr.slice(1).map((v, i) => ({ t: t0 + (i + 1) * row, v }))] });
  }

  // Sidechain: a dip on every kick (4 ms down, then a shaped release), continuing from the last kick's.
  if (on('sidechain') && g.pump > 0) {
    const kicks = kickRows(p).map((r) => t0 + r * row);
    if (kicks.length) {
      moves.add('sidechain');
      const depth = clamp(g.pump * k, 0, 0.9), rel = Math.max(0.06, g.release * beat), atk = 0.004;
      const scale: Partial<Record<Strip, number>> = { pad: 1, bass: 0.8, tex: 1, chip: 0.45, lead: 0.25, vox: 0.3 };
      for (const [st, f] of Object.entries(scale) as [Strip, number][]) lanes.push({ strip: st, param: 'duck', pts: duckPts(kicks, 1 - depth * f, atk, rel, t0) });
    }
  }
  for (const st of ['pad', 'bass', 'tex', 'chip', 'lead', 'vox'] as Strip[]) if (!lanes.some((l) => l.strip === st && l.param === 'duck')) lanes.push({ strip: st, param: 'duck', pts: [{ t: t0 + 0.03, v: 1 }] });

  // Wobble: wubuw's own filter, an LFO per bar at a rate picked from the genre's (builds speed it up).
  if (on('wobble') && g.wobble > 0 && g.rates.length && p.acid.some((a) => a.note !== null) && (p.section === 'full' || p.section === 'groove' || p.section === 'build')) {
    moves.add('wobble');
    const d = clamp(g.wobble * k);
    const hi = logLerp(20000, 3200, d), lo = logLerp(20000, 160, d);
    const pts: Pt[] = [{ t: t0 + SNAP, v: hi }];
    for (let bar = 0; bar < 2; bar++) {
      let rate = g.rates[Math.floor(hash(p.index, bar, 11) * g.rates.length)]!;
      // a build winds the wobble up: an 1/8 at most in its first bar, 1/16 then 1/32 in its last
      if (p.section === 'build') rate = bar === 0 ? Math.min(rate, E) : rate <= S ? S / 2 : S;
      const per = rate * beat, start = t0 + bar * 16 * row, end = start + 16 * row;
      const steps = 8;
      for (let ct = start; ct < end - 1e-6; ct += per) for (let i = 1; i <= steps; i++) {
        const tt = Math.min(end, ct + (per * i) / steps);
        const lfo = 0.5 + 0.5 * Math.cos((2 * Math.PI * i) / steps); // open on the grid, closed between
        pts.push({ t: tt, v: logLerp(lo, hi, lfo) });
      }
    }
    lanes.push({ strip: 'bass', param: 'wob', pts });
  } else lanes.push({ strip: 'bass', param: 'wob', pts: [{ t: t0 + 4 * row, v: NEUTRAL.wob }] });

  // Sends: every strip that can throw gets a lane (a closing point when nothing is thrown, so nothing is left open).
  for (const which of ['dly', 'tverb'] as const) for (const st of ['lead', 'chip', 'vox'] as Strip[]) {
    const pts = (sends[which][st] ?? []).sort((a, b) => a.t - b.t);
    lanes.push({ strip: st, param: which, pts: pts.length ? pts : [{ t: t0 + 0.05, v: 0 }] });
  }
  fb.sort((a, b) => a.t - b.t);
  lanes.push({ strip: 'fx', param: 'fb', pts: fb.length ? [...fb, ...(fb.at(-1)!.v !== NEUTRAL.fb ? [{ t: t0 + dur, v: NEUTRAL.fb }] : [])] : [{ t: t0 + 4 * row, v: NEUTRAL.fb }] });

  for (const l of lanes) l.pts = monotone(l.pts, t0);
  events.sort((a, b) => a.t - b.t);
  return { t0, dur, lanes, events, moves: MOVE_IDS.filter((m) => moves.has(m)) };
}

/** Kick-keyed ducking: at each kick the envelope's value then, down to `low` in `atk`, back up over `rel` (a fast
 *  then easing curve), cut short where the next kick comes. */
export function duckPts(kicks: number[], low: number, atk: number, rel: number, t0: number): Pt[] {
  const env = (x: number) => low + (1 - low) * (1 - (1 - clamp(x)) ** 2.5);
  const pts: Pt[] = [];
  let lastKick = -Infinity;
  for (let i = 0; i < kicks.length; i++) {
    const tk = Math.max(t0 + 0.001, kicks[i]!), nk = kicks[i + 1] ?? Infinity;
    const vAt = Number.isFinite(lastKick) ? env((tk - lastKick - atk) / rel) : 1;
    pts.push({ t: tk, v: vAt }, { t: tk + atk, v: low });
    for (const x of [0.15, 0.35, 0.6, 1]) { const tt = tk + atk + x * rel; if (tt < nk - 0.001) pts.push({ t: tt, v: env(x) }); }
    lastKick = tk;
  }
  return pts;
}

/** Points sorted, none before t0, and no two at the same time (a ramp to the same time would be a step). */
export function monotone(pts: Pt[], t0: number): Pt[] {
  const out: Pt[] = [];
  for (const p of [...pts].sort((a, b) => a.t - b.t)) {
    if (p.t < t0 || !Number.isFinite(p.v)) continue;
    const last = out.at(-1);
    if (last && p.t - last.t < 0.0005) { out[out.length - 1] = { t: Math.max(last.t, p.t), v: p.v }; continue; }
    out.push({ ...p });
  }
  return out;
}

/** A lane's value at `t`: linear between its points, held after the last; `before` until the first. */
export function valueAt(pts: readonly Pt[], t: number, before: number): number {
  if (!pts.length || t <= pts[0]!.t) return pts.length && t === pts[0]!.t ? pts[0]!.v : before;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    if (t <= b.t) return a.v + (b.v - a.v) * ((t - a.t) / Math.max(1e-9, b.t - a.t));
  }
  return pts.at(-1)!.v;
}

/** Only what is still to come: points after `now`, led by the value the lane has at `now` (so a late phrase starts
 *  where the param is, never in the past). */
export function future(pts: readonly Pt[], now: number, before: number): Pt[] {
  if (!pts.length || pts[0]!.t > now) return [...pts];
  const rest = pts.filter((p) => p.t > now);
  return [{ t: now, v: valueAt(pts, now, before) }, ...rest];
}

/**
 * A deck handover (the stream page's crossfade to another station or genre): the reverse of a build. Over `bars`
 * from `t`: the bass low-cut at once, the music's low-pass closing, the high-pass rising, an echo-out on the lead.
 */
export function planOutro(t: number, row: number, bars: number, settings: AutomationSound, genre: string): Plan {
  const k = settings.on ? depthOf(settings.amount) : 0, g = autoFor(genre);
  const dur = bars * 16 * row, n = Math.max(2, bars * 16);
  const lanes: Lane[] = [];
  const moves: Move[] = [];
  if (k > 0 && settings.moves.transitions) {
    moves.push('transitions');
    const d = clamp(g.swap * k);
    const ramp = (st: Strip, param: Param, f: (x: number) => number) => lanes.push({ strip: st, param, pts: monotone([{ t: t + SNAP, v: f(0) }, ...Array.from({ length: n }, (_, i) => ({ t: t + ((i + 1) / n) * dur, v: f((i + 1) / n) }))], t) });
    ramp('bass', 'hp', (x) => logLerp(20, 300, clamp(x * 4) * clamp(d * 1.4)));
    for (const st of ['chip', 'lead', 'pad', 'tex', 'vox'] as Strip[]) ramp(st, 'lp', (x) => logLerp(20000, 500, x ** 1.5 * d));
    if (settings.moves.filterBuild) for (const st of ['chip', 'lead', 'pad', 'tex', 'drums'] as Strip[]) ramp(st, 'hp', (x) => logLerp(20, 400, x ** 2 * d));
    for (const st of ['lead', 'chip', 'vox'] as Strip[]) lanes.push({ strip: st, param: 'dly', pts: [{ t: t + 0.01, v: 0 }, { t: t + 0.03, v: 0.6 * d }, { t: t + dur * 0.5, v: 0.6 * d }, { t: t + dur * 0.5 + 0.05, v: 0 }] });
    lanes.push({ strip: 'fx', param: 'fb', pts: [{ t: t + 0.03, v: Math.min(FB_CAP, 0.55 + 0.2 * d) }] });
  }
  return { t0: t, dur, lanes, events: [], moves };
}

/** What applying a lane needs of an AudioParam (a test fake has it too). */
export interface ParamLike {
  value: number;
  cancelScheduledValues(t: number): unknown;
  cancelAndHoldAtTime?(t: number): unknown;
  setValueAtTime(v: number, t: number): unknown;
  linearRampToValueAtTime(v: number, t: number): unknown;
}

/**
 * Schedule a lane on a param from `t0` (never before `now`): hold where the last lane had it at that time (continuous,
 * so no click), then ramp through the points still to come. Returns the lane as scheduled (the next call's `prev`),
 * or `prev` unchanged when nothing would move.
 */
export function applyLane(param: ParamLike, prev: readonly Pt[], pts: readonly Pt[], t0: number, now: number): Pt[] {
  const start = Math.max(t0, now + 0.002);
  const held = valueAt(prev, start, param.value);
  const ahead = pts.filter((p) => p.t > start);
  const still = (prev.at(-1)?.t ?? -Infinity) <= start;
  if (still && ahead.every((p) => Math.abs(p.v - held) < 1e-4 * Math.max(1, Math.abs(held)))) return [...prev];
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(start);
  else { param.cancelScheduledValues(start); param.setValueAtTime(held, start); }
  for (const p of ahead) param.linearRampToValueAtTime(p.v, p.t);
  return [{ t: start, v: held }, ...ahead];
}
