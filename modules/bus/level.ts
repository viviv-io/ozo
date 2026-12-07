// The level store: one small, smoothed reading of whatever is playing now (rms, peak, low/mid/high bands, onset,
// tempo) that any UI can follow without importing the router or making an AudioContext. One shared rAF loop runs while
// someone listens and the tab is visible; listeners get the frame object (the same object every frame, so write CSS
// variables from it, never React state). The source is pluggable: the shell hands in what drives Holo (Generate's
// own signal, Live, or the shared player), a page can hand in its own, and a bus node's routing().level(id) fits too.
// Pure maths (follow, stepLevel) are exported for the tests.

/** What a source returns each frame (Holo's signal has this shape; bass is optional). 0..1 values. */
export interface LevelInput {
  playing: boolean;
  level: number;
  bass?: number;
  low: number;
  mid: number;
  high: number;
  onset: number;
}

export interface LevelFrame {
  /** Something is audibly playing (the source says so and the smoothed level is above the floor). */
  playing: boolean;
  /** Smoothed RMS 0..1 (fast attack, slow release). */
  rms: number;
  /** Peak hold 0..1, falling back over about half a second. */
  peak: number;
  low: number;
  mid: number;
  high: number;
  /** Onset 0..1: jumps on a hit, decays in about 120 ms. */
  onset: number;
  /** Beats per minute of the playing engine when it says (Generate), else null. */
  tempo: number | null;
  /** Seconds since the last frame (for animation integrators). */
  dt: number;
}

export const SILENT_FRAME: LevelFrame = { playing: false, rms: 0, peak: 0, low: 0, mid: 0, high: 0, onset: 0, tempo: null, dt: 0 };

/** Below this smoothed level it counts as silence (reels coast to a stop). */
export const FLOOR = 0.02;

/** One-pole follower: rises with `attack` seconds, falls with `release` seconds. Pure. */
export function follow(prev: number, target: number, dt: number, attack: number, release: number): number {
  const tau = target > prev ? attack : release;
  if (tau <= 0) return target;
  const k = 1 - Math.exp(-Math.max(0, dt) / tau);
  return prev + (target - prev) * k;
}

const clamp01 = (v: number) => (v > 1 ? 1 : v < 0 || !Number.isFinite(v) ? 0 : v);

/** The next frame from the last one and the source's reading (null: no source, read as silence). Pure. */
export function stepLevel(prev: LevelFrame, input: LevelInput | null, dt: number, tempo: number | null = null, out: LevelFrame = { ...SILENT_FRAME }): LevelFrame {
  const on = !!input?.playing;
  const lvl = on ? clamp01(input!.level) : 0;
  const lo = on ? clamp01(Math.max(input!.low, input!.bass ?? 0)) : 0;
  const mi = on ? clamp01(input!.mid) : 0;
  const hi = on ? clamp01(input!.high) : 0;
  // a kick the source didn't flag: the low band jumping well above where it was
  const kick = on ? clamp01((lo - prev.low - 0.15) * 3) : 0;
  const hit = on ? Math.max(clamp01(input!.onset), kick) : 0;
  out.rms = follow(prev.rms, lvl, dt, 0.03, 0.35);
  out.peak = Math.max(lvl, prev.peak * Math.exp(-dt / 0.5));
  out.low = follow(prev.low, lo, dt, 0.02, 0.18);
  out.mid = follow(prev.mid, mi, dt, 0.03, 0.25);
  out.high = follow(prev.high, hi, dt, 0.01, 0.12);
  out.onset = Math.max(hit, prev.onset * Math.exp(-dt / 0.12));
  out.playing = on && out.rms > FLOOR;
  out.tempo = on ? tempo : null;
  out.dt = dt;
  return out;
}

type Listener = (f: LevelFrame) => void;
interface Store {
  source: (() => LevelInput | null) | null;
  tempo: (() => number | null) | null;
  frame: LevelFrame;
  subs: Set<Listener>;
  raf: number;
  last: number;
}
const G = globalThis as unknown as { __ozoLevels?: Store };
const store = (G.__ozoLevels ??= { source: null, tempo: null, frame: { ...SILENT_FRAME }, subs: new Set(), raf: 0, last: 0 });

/** Where levels come from (null: silence). Returns a function that puts the previous source back. */
export function setLevelSource(f: (() => LevelInput | null) | null): () => void {
  const before = store.source;
  store.source = f;
  return () => { if (store.source === f) store.source = before; };
}
/** The tempo of whatever is playing (the playable registry sets it). */
export function setTempoSource(f: (() => number | null) | null): void { store.tempo = f; }
export function hasLevelSource(): boolean { return !!store.source; }

/** The latest frame (the live object: read it, don't keep it). */
export function levelNow(): LevelFrame { return store.frame; }

function tick(now: number) {
  store.raf = 0;
  if (!store.subs.size) return;
  const dt = store.last ? Math.min(0.1, (now - store.last) / 1000) : 1 / 60;
  store.last = now;
  let input: LevelInput | null = null;
  try { input = store.source?.() ?? null; } catch { input = null; }
  let tempo: number | null = null;
  try { tempo = store.tempo?.() ?? null; } catch { tempo = null; }
  stepLevel(store.frame, input, dt, tempo, store.frame);
  for (const f of store.subs) { try { f(store.frame); } catch (e) { console.error('[levels]', e); } }
  schedule();
}
function schedule() {
  if (store.raf || !store.subs.size || typeof requestAnimationFrame !== 'function') return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; // resumes on visibilitychange
  store.raf = requestAnimationFrame(tick);
}
if (typeof document !== 'undefined' && !(G as Record<string, unknown>).__ozoLevelsVis) {
  (G as Record<string, unknown>).__ozoLevelsVis = true;
  document.addEventListener('visibilitychange', () => { store.last = 0; schedule(); });
}

/** Follow the levels once a frame (one shared loop for every listener). Returns the unsubscribe. */
export function subscribeLevels(f: Listener): () => void {
  store.subs.add(f);
  schedule();
  return () => { store.subs.delete(f); if (!store.subs.size && store.raf) { cancelAnimationFrame(store.raf); store.raf = 0; store.last = 0; } };
}

/** A bus node as a level source: routing().level(id) gives rms and peak; the bands follow the level. */
export function levelFromMeter(read: () => { rms: number; peak: number } | null): () => LevelInput | null {
  let prev = 0;
  return () => {
    const l = read();
    if (!l) return null;
    const level = Math.min(1, l.rms * 3);
    const onset = level - prev > 0.08 ? Math.min(1, (level - prev) * 5) : 0;
    prev = level;
    return { playing: l.peak > 1e-4, level, low: level * 0.9, mid: level * 0.7, high: Math.min(1, l.peak * 0.6), onset };
  };
}
