// Kept moments: a moment of ozo fm saved exactly, so it plays again note for note. The music is the composer's
// output for a seed and the puck it was given at each phrase it wrote (its path), so a moment keeps the seed, the
// start point, that path up to the phrase sounding, which phrase that was, and the meld; replaying the path
// rebuilds the composer as it was. "Hold here" then keeps the puck still; "travel on" carries on the same journey.
// Kept in this browser (localStorage, ozo.fm.moments); none of it leaves the page except as a download.
import { Composer, type Phrase } from './compose';
import { blendAt, travel } from './genres';
import { blendOfCode } from './genreMeld';
import { colour, type AtmosLevel } from './colour';
import { voxLive, writeVox } from './vovov';
import KEPT from './moments/kept.json';

export interface MomentInfo { genre: string; blend: string; key: string; tempo: number; bar: number; layers: string; chords?: string; meldName?: string }

/** The puck behind a phrase: [x, y] when it was written without the colour pass (v1 moments), [x, y, atmosphere
 * level] with it, [x, y, level, vovov boost] when a playlist stop turned vovov up, plus a meld code during a genre meld (v2: breaks, atmosphere and warp from colour.ts, all seeded, so they rebuild the same). */
export type PathPoint = [number, number] | [number, number, number] | [number, number, number, number]
  /** A genre meld's phrase: [x, y, level, vovov boost, "from>to@s"] (genreMeld.ts), its blend rebuilt from the code. */
  | [number, number, number, number, string];

export interface Moment {
  /** 1: kept before the colour pass (every path point [x, y]); 2: with it. */
  v: 1 | 2;
  id: string;
  name: string;
  savedAt: string;
  seed: number;
  /** The puck the composer was made with. */
  origin: { x: number; y: number };
  /** The puck behind each phrase the composer wrote, in order, up to the one after the sounding phrase. */
  path: PathPoint[];
  /** Index (in path) of the phrase sounding when kept, and of the one written to follow it. */
  sounding: number;
  next: number;
  /** Rows played when the sounding phrase began (the meld and travel clocks). */
  rows: number;
  /** The held meld, or null when the meld was moving with the music. */
  meld: number | null;
  /** Whether the puck was travelling when kept. */
  travel: boolean;
  info: MomentInfo;
}

export interface Rebuilt { composer: Composer; sounding: Phrase; next: Phrase }

/** Replay a moment's path: the composer as it was, and the two phrases it had written. */
export function rebuild(m: Moment): Rebuilt {
  const composer = new Composer(m.seed, m.origin);
  let sounding: Phrase | null = null, next: Phrase | null = null;
  const last = Math.max(m.sounding, m.next);
  for (let i = 0; i <= last; i++) {
    const pt = m.path[i]!;
    composer.setBlend(blendOfPoint(pt));
    const raw = composer.next();
    const p = pt.length >= 3 ? withColour(raw, m.seed, pt[2] as AtmosLevel, (pt[3] as number | undefined) ?? 1) : raw;
    if (i === m.sounding) sounding = p;
    if (i === m.next) next = p;
  }
  if (!sounding || !next) throw new Error('moment: path too short');
  return { composer, sounding, next };
}

/** The blend behind a path point: a genre meld's (its code), else the puck's. */
export function blendOfPoint(pt: PathPoint) {
  return (typeof pt[4] === 'string' ? blendOfCode(pt[4]) : null) ?? blendAt({ x: pt[0], y: pt[1] });
}

/** A phrase with its colour pass applied (the engine does the same as it writes). */
export function withColour(p: Phrase, seed: number, level: AtmosLevel, voxBoost = 1): Phrase {
  const c = colour(p, seed, level);
  const out: Phrase = { ...c.phrase, fx: c.fx };
  out.vox = voxLive() ? writeVox(out, seed, { boost: voxBoost }) : null;
  return out;
}

/** The path auto travel gives a seed up to phrase `upto` (what the page writes when nobody moves the puck). */
export function travelPath(seed: number, upto: number, rowsPerPhrase: number): { origin: { x: number; y: number }; path: [number, number][] } {
  const origin = travel(0, seed);
  const path: [number, number][] = [];
  for (let k = 0; k <= upto; k++) { const p = k < 2 ? origin : travel(((k - 1) * rowsPerPhrase) / 16, seed); path.push([p.x, p.y]); }
  return { origin, path };
}

/** Kept moments that ship with the page (the owner's picks), then this browser's own, newest first. */
const STORE = 'ozo.fm.moments';
export const SHIPPED: readonly Moment[] = KEPT as Moment[];

/** What this browser holds, raw: entries this build can't play (a newer version) are kept, never written over. */
function stored(): { all: unknown[]; ok: boolean } {
  let raw: string | null = null;
  try { raw = localStorage.getItem(STORE); } catch { return { all: [], ok: false }; }
  if (!raw) return { all: [], ok: true };
  try { const v = JSON.parse(raw) as unknown; return { all: Array.isArray(v) ? v : [], ok: Array.isArray(v) }; } catch { return { all: [], ok: false }; }
}
const playable = (m: unknown): m is Moment => !!m && typeof m === 'object' && ((m as Moment).v === 1 || (m as Moment).v === 2) && Array.isArray((m as Moment).path);
const idOf = (m: unknown) => (m && typeof m === 'object' ? (m as { id?: unknown }).id : undefined);

/** Whether the last save reached this browser's storage (false: storage is off or full, or what it held is unreadable). */
export let lastSaveOk = true;

export function loadMoments(): Moment[] {
  const mine = stored().all.filter(playable);
  return [...mine, ...SHIPPED.filter((s) => !mine.some((m) => m.id === s.id))];
}

function write(all: unknown[]): boolean {
  try { localStorage.setItem(STORE, JSON.stringify(all)); return true; } catch { return false; }
}

export function saveMoment(m: Moment): Moment[] {
  const st = stored();
  // Unreadable storage is never overwritten (that is how kept moments were lost): keep a copy aside first.
  if (!st.ok) { try { const raw = localStorage.getItem(STORE); if (raw) localStorage.setItem(`${STORE}.unreadable.${Date.now()}`, raw); } catch { /* off */ } }
  const rest = st.all.filter((x) => idOf(x) !== m.id && !SHIPPED.some((s) => s.id === idOf(x)));
  const all = [m, ...rest];
  lastSaveOk = write(all);
  const mine = all.filter(playable);
  return [...mine, ...SHIPPED.filter((s) => !mine.some((x) => x.id === s.id))];
}

export function forgetMoment(id: string): Moment[] {
  const st = stored();
  if (st.ok) write(st.all.filter((x) => idOf(x) !== id));
  return loadMoments();
}

export const momentName = (i: MomentInfo): string => `${i.genre} · ${i.key} · ${i.tempo} BPM`;
