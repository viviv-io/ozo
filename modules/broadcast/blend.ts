// The genre blend: a set of genres the owner picks, each with a weight, that the station drifts through on its own so
// it never sits on one genre too long, with or without chat.
//  - BlendSettings: which genres, their weights, how long a genre may hold (in bars), how restless the drift is, how
//    smoothly it steps (to a neighbour in energy and mood), and how much chat may pull. Saved by the server
//    (data/broadcast/blend.json) and changed live from the dashboard: no restart.
//  - Chat nudges: a viewer's `!more <genre>` is one vote; each vote fades with a half-life, a viewer counts once (their
//    latest vote), and votes only lean the weights of genres in the blend. They never replace the blend.
//  - Evolver: runs on the broadcast page. It counts bars at the playing tempo, and when a genre has held for its hold
//    it picks the next one (weighted, never the same, recent ones less likely). The move goes through the station's
//    usual genre path, which lands on a bar line and crossfades (the voices layer's own crossfade, else an 8 s mood
//    fade): never a hard switch.
//  - Two catalogues: Generate's on-air genres (the station's own, 25 coarse genres and moods), and ozo fm's genre map
//    (fmGenres.ts: 65 genres with their own tempo, drums, kit, bass and density), played by fm's engine on the page and
//    moved with fm's genre meld (a planned morph over phrases, its length scaled by Morph).
//  - Density: a lean on how busy the music is (the genre's own in the middle), drifting slowly by Density drift.
import { findGenre, GENRES_ON_AIR, type GenreOnAir } from './chat/owner';
import { fmGenre, findFmGenre } from './fmGenres';

export interface BlendSettings {
  /** Auto-evolve on or off. Off: the station keeps whatever genre was picked last (the old behaviour). */
  on: boolean;
  /** Which genres play: Generate's on-air genres, or ozo fm's genre map (more, and more exact). */
  engine: BlendEngine;
  /** Generate's genre id → weight 0..1. Missing or 0: not in the blend. */
  weights: Record<string, number>;
  /** The same for fm's genres. */
  fmWeights: Record<string, number>;
  /** Bars a genre holds at least, and at most (the most is a hard cap). */
  minBars: number;
  maxBars: number;
  /** 0..1: 0 holds near the most, 1 moves on near the least. */
  drift: number;
  /** 0..1: how much the next pick prefers a neighbour (close energy, same mood) over a jump across the blend. */
  smooth: number;
  /** 0..1: how much of the blend chat may pull toward the genres it votes for. 0: chat is ignored. */
  chatPull: number;
  /** Minutes for a chat vote to fade to half. */
  chatHalfLifeMin: number;
  /** 0..1: how busy the music is; 0.5 is each genre's own. */
  density: number;
  /** 0..1: how far density wanders on its own around that (slowly, over minutes). */
  densityDrift: number;
  /** 0..1: how long a move takes. 0.5 is the meld's own length; 0 twice as long, 1 half (fm genres). */
  morph: number;
}
export type BlendEngine = 'generate' | 'fm';

export const BLEND_DEFAULTS: BlendSettings = {
  on: false,
  engine: 'generate',
  weights: { halftime: 0.8, jungle: 0.6, 'future-garage': 0.6, 'deep-dubstep': 0.5, downtempo: 0.5, ambient: 0.3 },
  fmWeights: { 'dark-textural-halftime': 0.8, 'liquid-dnb': 0.6, jungle: 0.5, 'uk-garage-2-step': 0.5, 'future-garage': 0.6, 'deep-dubstep': 0.5, 'dub-techno': 0.5, 'trip-hop': 0.4, 'ambient-drone': 0.3, footwork: 0.3 },
  // livelier since 8 Dec 2026 (the owner: "the stream should move more"): 16-64 bars, more drift (was 32-128, 0.5)
  minBars: 16, maxBars: 64, drift: 0.65, smooth: 0.5, chatPull: 0.4, chatHalfLifeMin: 5,
  density: 0.5, densityDrift: 0.3, morph: 0.5,
};
/** The weights of the engine playing. */
export const activeWeights = (s: BlendSettings): Record<string, number> => (s.engine === 'fm' ? s.fmWeights : s.weights);
/** Whether an id is a genre of that catalogue. */
export const inCatalogue = (engine: BlendEngine, id: string): boolean => (engine === 'fm' ? Boolean(fmGenre(id)) : Boolean(genreById(id)));
/** A genre's name in either catalogue. */
export const genreName = (id: string | null): string => (id ? fmGenre(id)?.name ?? genreById(id)?.name ?? id : 'Generate’s own');
/** A viewer's or owner's words to a genre of that catalogue (Generate's names and aliases, or fm's labels). An on-air
 *  id asked of fm maps to fm's genre of the same name when there is one. */
export function resolveGenre(engine: BlendEngine, q: string): string | null {
  if (engine === 'fm') return (fmGenre(q) ?? findFmGenre(q) ?? findFmGenre(findGenre(q)?.name ?? ''))?.id ?? null;
  return findGenre(q)?.id ?? null;
}
/** Morph as a meld-length factor: 2 (long) at 0, 1 at 0.5, 0.5 (quick) at 1. */
export const morphScale = (morph: number): number => Math.pow(2, (0.5 - clamp(morph, 0, 1)) * 2);
/** Density at a time (seconds): the setting, wandering by densityDrift on two slow waves (minutes long). */
export function densityAt(s: Pick<BlendSettings, 'density' | 'densityDrift'>, tSec: number): number {
  const wave = (Math.sin(tSec / 47) + Math.sin(tSec / 113 + 1.3)) / 2;
  return clamp(s.density + clamp(s.densityDrift, 0, 1) * 0.35 * wave, 0, 1);
}
/** Density as fm's lean on its genres' own density: 0.4 at 0, 1 at 0.5, 1.6 at 1. */
export const fmDensityBias = (d: number): number => 0.4 + 1.2 * clamp(d, 0, 1);


const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const genreById = (id: string): GenreOnAir | undefined => GENRES_ON_AIR.find((g) => g.id === id);

/** A settings patch, checked: unknown genres dropped, every number clamped, min ≤ max. */
export function applyBlendPatch(cur: BlendSettings, raw: unknown): BlendSettings {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s: BlendSettings = { ...cur, weights: { ...cur.weights }, fmWeights: { ...cur.fmWeights } };
  if (typeof p.on === 'boolean') s.on = p.on;
  if (p.engine === 'generate' || p.engine === 'fm') s.engine = p.engine;
  for (const [key, engine] of [['weights', 'generate'], ['fmWeights', 'fm']] as const) {
    if (!p[key] || typeof p[key] !== 'object') continue;
    for (const [id, v] of Object.entries(p[key] as Record<string, unknown>)) {
      if (!inCatalogue(engine, id)) continue;
      const w = v === null ? 0 : num(v);
      if (w === null) continue;
      if (w <= 0) delete s[key][id]; else s[key][id] = clamp(w, 0, 1);
    }
  }
  const n = (k: 'minBars' | 'maxBars' | 'drift' | 'smooth' | 'chatPull' | 'chatHalfLifeMin' | 'density' | 'densityDrift' | 'morph', lo: number, hi: number) => { const v = num(p[k]); if (v !== null) s[k] = clamp(v, lo, hi); };
  n('minBars', 4, 512); n('maxBars', 4, 512); n('drift', 0, 1); n('smooth', 0, 1); n('chatPull', 0, 1); n('chatHalfLifeMin', 0.5, 60);
  n('density', 0, 1); n('densityDrift', 0, 1); n('morph', 0, 1);
  s.minBars = Math.round(s.minBars); s.maxBars = Math.round(s.maxBars);
  if (s.minBars > s.maxBars) { if (num(p.minBars) !== null && num(p.maxBars) === null) s.maxBars = s.minBars; else s.minBars = s.maxBars; }
  return s;
}

/** Bars as the dashboard shows them, with the time at a typical 145 BPM: "32 bars · ~53 s", "128 bars · ~3.5 min". */
export function barsText(bars: number, bpm = 145): string {
  const sec = (bars * 240) / bpm;
  return `${bars} bars · ~${sec < 90 ? `${Math.round(sec)} s` : `${Math.round(sec / 30) / 2} min`}`;
}

// ---------- chat nudges ----------
export interface Vote { genre: string; at: number }
/** Viewer hash → their latest vote. Votes fade with a half-life; one viewer counts once. */
export class ChatNudges {
  private votes = new Map<string, Vote>();
  constructor(private now: () => number = Date.now) {}
  vote(user: string, genre: string) { this.votes.set(user, { genre, at: this.now() }); if (this.votes.size > 5000) this.votes.delete(this.votes.keys().next().value!); }
  /** Genre → summed vote strength now (1 for a fresh vote). Votes below 2% are forgotten. */
  strengths(halfLifeMin: number): Record<string, number> {
    const now = this.now(), hl = Math.max(0.5, halfLifeMin) * 60_000, out: Record<string, number> = {};
    for (const [u, v] of this.votes) {
      const k = Math.pow(0.5, (now - v.at) / hl);
      if (k < 0.02) { this.votes.delete(u); continue; }
      out[v.genre] = (out[v.genre] ?? 0) + k;
    }
    return out;
  }
  clear() { this.votes.clear(); }
}

/** Votes at which chat reaches its full pull (fewer votes pull less: one stray vote is only a lean). */
export const CHAT_FULL_AT = 4;

/** The weights the page plays from: the owner's weights, with chat's share added on top. Chat adds at most
 *  chatPull × (the blend's total weight), split by vote strength, and only to genres in the blend. Sums to 1. */
export function effectiveWeights(s: BlendSettings, chat: Record<string, number> = {}): Record<string, number> {
  const W = activeWeights(s);
  const ids = Object.keys(W).filter((id) => W[id] > 0 && inCatalogue(s.engine, id));
  const base = ids.reduce((a, id) => a + W[id], 0);
  if (!ids.length || base <= 0) return {};
  const votes = ids.reduce((a, id) => a + (chat[id] ?? 0), 0);
  const pull = s.chatPull * base * Math.min(1, votes / CHAT_FULL_AT);
  const out: Record<string, number> = {};
  let total = 0;
  for (const id of ids) { const w = W[id] + (votes > 0 ? (pull * (chat[id] ?? 0)) / votes : 0); out[id] = w; total += w; }
  for (const id of ids) out[id] = out[id] / total;
  return out;
}

// ---------- the evolver (on the page) ----------
/** Bars the next genre holds: restless drift sits near the least, calm near the most; a heavier weight holds longer,
 *  ±15% jitter, and never past the most. */
export function holdBars(s: BlendSettings, weight: number, maxWeight: number, r: number): number {
  const base = s.maxBars + (s.minBars - s.maxBars) * clamp(s.drift, 0, 1);
  const rel = maxWeight > 0 ? clamp(weight / maxWeight, 0, 1) : 1;
  const jitter = 0.85 + 0.3 * r;
  return Math.round(clamp(base * (0.6 + 0.4 * rel) * jitter, s.minBars, s.maxBars));
}

/** The next genre: weighted by the effective blend, never the current one, the last two less likely, and with
 *  smoothing, a neighbour (close energy, same mood) more likely than a jump. Null when there is nothing else. */
/** How far apart two genres are (0 close .. 1 far) and whether they share a mood or family: fm by its map and family,
 *  Generate by energy and mood. Null when either is unknown. */
export function nearness(engine: BlendEngine, a: string, b: string): { d: number; same: boolean } | null {
  if (engine === 'fm') { const A = fmGenre(a), B = fmGenre(b); return A && B ? { d: Math.min(1, Math.hypot(A.x - B.x, A.y - B.y) / 0.6), same: A.family === B.family } : null; }
  const A = genreById(a), B = genreById(b);
  return A && B ? { d: Math.min(1, Math.abs((A.energy ?? 0.5) - (B.energy ?? 0.5))), same: A.mood === B.mood } : null;
}
export function pickNext(weights: Record<string, number>, current: string | null, recent: readonly string[], smooth: number, r: number, engine: BlendEngine = 'generate'): string | null {
  const cands = Object.entries(weights).filter(([id, w]) => id !== current && w > 0);
  if (!cands.length) return null;
  const scored = cands.map(([id, w]) => {
    let k = w;
    const ri = recent.indexOf(id); if (ri >= 0) k *= ri === 0 ? 0.25 : 0.5;
    const near = current && smooth > 0 ? nearness(engine, current, id) : null;
    if (near) { k *= 1 - smooth * near.d * 0.9; if (near.same) k *= 1 + 0.5 * smooth; }
    return [id, Math.max(1e-6, k)] as const;
  });
  const total = scored.reduce((a, [, k]) => a + k, 0);
  let x = r * total;
  for (const [id, k] of scored) { x -= k; if (x <= 0) return id; }
  return scored[scored.length - 1][0];
}

export interface EvolverState {
  current: string | null;
  /** Bars the current genre has played, and the bars it holds for. */
  held: number;
  hold: number;
  recent: string[];
  /** Why the current genre is on: the blend moved, the owner picked it, or chat leant there. */
  by: 'blend' | 'owner' | 'start';
}

/** Counts bars and says when to move. Feed it the time and tempo; it answers the genre to move to, or null. */
export class Evolver {
  state: EvolverState = { current: null, held: 0, hold: 0, recent: [], by: 'start' };
  private last: number | null = null;
  private skipSeq: number | null = null;
  constructor(private rand: () => number = Math.random) {}

  /** A genre came on from elsewhere (the owner, the Streams page, the stream's start genre): it holds its own hold. */
  adopt(id: string | null, s: BlendSettings, weights: Record<string, number>, by: EvolverState['by'] = 'owner') {
    const st = this.state;
    if (st.current && st.current !== id) st.recent = [st.current, ...st.recent.filter((x) => x !== st.current)].slice(0, 2);
    st.current = id; st.held = 0; st.by = by;
    st.hold = this.holdFor(id, s, weights);
  }
  private holdFor(id: string | null, s: BlendSettings, weights: Record<string, number>) {
    // a genre outside the blend gets the least, so the blend takes over soon
    if (!id || !(id in weights)) return s.minBars;
    const max = Math.max(...Object.values(weights));
    return holdBars(s, weights[id], max, this.rand());
  }

  /** Once in a while (every 250 ms is plenty). `tempo` in BPM; `skip` is the dashboard's "next genre" counter.
   *  Returns the genre to move to now, or null. */
  tick(nowMs: number, tempo: number, s: BlendSettings, weights: Record<string, number>, skip = 0): string | null {
    const dt = this.last === null ? 0 : Math.max(0, Math.min(5, (nowMs - this.last) / 1000));
    this.last = nowMs;
    if (this.skipSeq === null) this.skipSeq = skip;
    if (!s.on || !Object.keys(weights).length) return null;
    const st = this.state;
    st.held += (dt * clamp(tempo, 40, 240)) / 240;
    // the hold can shrink live (a lower most, more drift): never past the most
    if (st.hold > s.maxBars) st.hold = s.maxBars;
    const skipped = skip !== this.skipSeq; this.skipSeq = skip;
    if (!skipped && st.current !== null && st.held < st.hold) return null;
    const next = pickNext(weights, st.current, st.recent, s.smooth, this.rand(), s.engine);
    if (!next) { st.held = 0; st.hold = this.holdFor(st.current, s, weights); return null; }
    this.adopt(next, s, weights, 'blend');
    return next;
  }
}

/** The page's step, once per scheduler tick: a genre picked elsewhere (the owner, the Streams page, the stream's start
 *  genre: `ownerGenre` changed since `seen`) is adopted and holds its own hold; while Generate plays (`tempo` not null)
 *  the bars count, and the answer's `move` is the genre to switch to now. Songs (tempo null) pause the clock.
 *  `seen` must be the owner's genre as last read, so a move the owner path applies late (on the next bar) is not
 *  mistaken for a pick. */
export function blendStep(ev: Evolver, view: BlendView, ownerGenre: string | null, seen: string | null, tempo: number | null, nowMs: number): { seen: string | null; move: string | null } {
  const s = view.settings, w = view.effective;
  if (ownerGenre !== seen) { seen = ownerGenre; if (ownerGenre !== ev.state.current) ev.adopt(ownerGenre, s, w, ev.state.current === null ? 'start' : 'owner'); }
  if (tempo === null) return { seen, move: null };
  return { seen, move: ev.tick(nowMs, tempo, s, w, view.skip) };
}

/** What a page tells the server, for the dashboard. */
export interface BlendNow { stream: string; genre: string | null; held: number; hold: number; by: EvolverState['by']; at: number }
/** What the server hands every page and the dashboard. */
export interface BlendView {
  settings: BlendSettings;
  /** The weights the pages play from (owner's plus chat's lean), summing to 1. */
  effective: Record<string, number>;
  /** Chat vote strength per genre now (only genres in the blend count). */
  chat: Record<string, number>;
  /** Bumps when the dashboard asks for the next genre now. */
  skip: number;
  /** Each page's last report. */
  now: BlendNow[];
}

/** The server's side: settings, chat votes and the pages' reports, persisted through save(). */
export class BlendStore {
  settings: BlendSettings;
  readonly nudges: ChatNudges;
  skip = 0;
  private reports = new Map<string, BlendNow>();
  constructor(initial: unknown, private save: (s: BlendSettings) => void = () => {}, private now: () => number = Date.now) {
    const has = (k: string) => Boolean(initial && typeof initial === 'object' && k in initial);
    this.settings = applyBlendPatch({ ...BLEND_DEFAULTS, weights: has('weights') ? {} : { ...BLEND_DEFAULTS.weights }, fmWeights: has('fmWeights') ? {} : { ...BLEND_DEFAULTS.fmWeights } }, initial);
    this.nudges = new ChatNudges(now);
  }
  set(patch: unknown) { this.settings = applyBlendPatch(this.settings, patch); this.save(this.settings); return this.view(); }
  /** A viewer's `!more <genre>`: counted when the blend is on and the genre is in it. */
  vote(user: string, words: string): 'counted' | 'off' | 'not-in-blend' {
    if (!this.settings.on || this.settings.chatPull <= 0) return 'off';
    const genre = resolveGenre(this.settings.engine, words);
    if (!genre || !(activeWeights(this.settings)[genre] > 0)) return 'not-in-blend';
    this.nudges.vote(user, genre); return 'counted';
  }
  next() { this.skip++; return this.view(); }
  report(r: Omit<BlendNow, 'at'>) { this.reports.set(r.stream, { ...r, at: this.now() }); if (this.reports.size > 32) this.reports.delete(this.reports.keys().next().value!); }
  view(): BlendView {
    const raw = this.nudges.strengths(this.settings.chatHalfLifeMin), chat: Record<string, number> = {};
    const W = activeWeights(this.settings);
    for (const [id, v] of Object.entries(raw)) if (W[id] > 0) chat[id] = Math.round(v * 100) / 100;
    const fresh = [...this.reports.values()].filter((r) => this.now() - r.at < 15_000);
    return { settings: this.settings, effective: effectiveWeights(this.settings, chat), chat, skip: this.skip, now: fresh };
  }
}
