/**
 * A mix is the whole listening state as JSON; a queue is a list of timed
 * blocks of mixes (a session, a pomodoro). Pure: parsing, validation, and
 * "what plays when". The app applies them through FlowSource.
 */

import type { ModeName, ModStyle } from './types';

export interface MixState {
  version: 1;
  mood?: string;
  /** 0 calm .. 0.5 deep focus .. 1 energised. */
  flow?: number;
  /** Overrides mood/flow: explicit genre weights or a pad point. */
  genre?: { weights: Record<string, number> } | { point: { energy: number; warmth: number } };
  key?: { tonic: number; mode: ModeName };
  modulation?: ModStyle | 'auto';
  tempo?: number;
  soundscape?: number;
  binaural?: { on: boolean; band: string; carrier: number; beat: number; level: number };
  cycle?: { timeOfDay: boolean; ultradian: boolean };
  seed?: number;
  volume?: number;
}

export type BlockState = Omit<MixState, 'version'>;
export interface MixBlock { label: string; minutes: number; blend: number; state: BlockState }
export interface MixQueue { version: 1; name?: string; loop?: boolean; blocks: MixBlock[] }

export type Parsed<T> = { ok: true; value: T; warnings: string[] } | { ok: false; error: string };
export interface Known { ids: readonly string[]; moods: readonly string[] }

const MODES: readonly ModeName[] = ['major', 'minor', 'dorian', 'lydian', 'mixolydian', 'pentatonic', 'minorPentatonic', 'phrygian'];
const STYLES: readonly (ModStyle | 'auto')[] = ['auto', 'functional', 'mediant', 'interchange', 'drift', 'fixed'];
const STATE_KEYS = ['version', 'mood', 'flow', 'genre', 'key', 'modulation', 'tempo', 'soundscape', 'binaural', 'cycle', 'seed', 'volume'];

class Bad extends Error {}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function num(v: unknown, path: string, lo: number, hi: number, warn: string[]): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Bad(`${path}: expected a number`);
  if (v < lo || v > hi) { warn.push(`${path}: ${v} clamped to ${lo}..${hi}`); return Math.min(hi, Math.max(lo, v)); }
  return v;
}
function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') throw new Bad(`${path}: expected true or false`);
  return v;
}
function str(v: unknown, path: string): string {
  if (typeof v !== 'string') throw new Bad(`${path}: expected a string`);
  return v;
}

function state(v: unknown, path: string, known: Known, warn: string[]): BlockState {
  if (!isObj(v)) throw new Bad(`${path || 'mix'}: expected an object`);
  const p = (k: string) => (path ? `${path}.${k}` : k);
  const out: BlockState = {};
  for (const k of Object.keys(v)) if (!STATE_KEYS.includes(k)) warn.push(`${p(k)}: unknown, ignored`);
  if (v.mood !== undefined) {
    const m = str(v.mood, p('mood'));
    if (known.moods.includes(m)) out.mood = m; else warn.push(`${p('mood')}: unknown mood '${m}', dropped`);
  }
  if (v.flow !== undefined) out.flow = num(v.flow, p('flow'), 0, 1, warn);
  if (v.genre !== undefined) {
    const g = v.genre;
    if (!isObj(g)) throw new Bad(`${p('genre')}: expected an object`);
    if (isObj(g.weights)) {
      const w: Record<string, number> = {};
      let total = 0;
      for (const [id, x] of Object.entries(g.weights)) {
        const n = num(x, `${p('genre')}.weights.${id}`, 0, Infinity, warn);
        if (!known.ids.includes(id)) { warn.push(`${p('genre')}.weights.${id}: unknown genre, dropped`); continue; }
        w[id] = n; total += n;
      }
      if (total <= 0) throw new Bad(`${p('genre')}.weights: needs at least one weight above 0`);
      for (const id of Object.keys(w)) w[id] /= total;
      out.genre = { weights: w };
    } else if (isObj(g.point)) {
      out.genre = { point: { energy: num(g.point.energy, `${p('genre')}.point.energy`, 0, 1, warn), warmth: num(g.point.warmth, `${p('genre')}.point.warmth`, 0, 1, warn) } };
    } else throw new Bad(`${p('genre')}: expected { weights } or { point }`);
  }
  if (v.key !== undefined) {
    if (!isObj(v.key)) throw new Bad(`${p('key')}: expected an object`);
    const tonic = Math.round(num(v.key.tonic, `${p('key')}.tonic`, 0, 11, warn));
    const mode = str(v.key.mode, `${p('key')}.mode`);
    if (!MODES.includes(mode as ModeName)) throw new Bad(`${p('key')}.mode: one of ${MODES.join(', ')}`);
    out.key = { tonic, mode: mode as ModeName };
  }
  if (v.modulation !== undefined) {
    const m = str(v.modulation, p('modulation'));
    if (!STYLES.includes(m as ModStyle)) throw new Bad(`${p('modulation')}: one of ${STYLES.join(', ')}`);
    out.modulation = m as ModStyle | 'auto';
  }
  if (v.tempo !== undefined) out.tempo = num(v.tempo, p('tempo'), 40, 180, warn);
  if (v.soundscape !== undefined) out.soundscape = num(v.soundscape, p('soundscape'), 0, 1, warn);
  if (v.volume !== undefined) out.volume = num(v.volume, p('volume'), 0, 1, warn);
  if (v.seed !== undefined) out.seed = Math.round(num(v.seed, p('seed'), 1, 9999, warn));
  if (v.binaural !== undefined) {
    const b = v.binaural;
    if (!isObj(b)) throw new Bad(`${p('binaural')}: expected an object`);
    const q = `${p('binaural')}`;
    out.binaural = {
      on: bool(b.on, `${q}.on`), band: str(b.band, `${q}.band`), carrier: num(b.carrier, `${q}.carrier`, 60, 500, warn),
      beat: num(b.beat, `${q}.beat`, 0.5, 50, warn), level: num(b.level, `${q}.level`, 0, 1, warn),
    };
  }
  if (v.cycle !== undefined) {
    if (!isObj(v.cycle)) throw new Bad(`${p('cycle')}: expected an object`);
    out.cycle = { timeOfDay: bool(v.cycle.timeOfDay, `${p('cycle')}.timeOfDay`), ultradian: bool(v.cycle.ultradian, `${p('cycle')}.ultradian`) };
  }
  return out;
}

export function validateState(v: unknown, known: Known): Parsed<MixState> {
  const warnings: string[] = [];
  try {
    return { ok: true, value: { version: 1, ...state(v, '', known, warnings) }, warnings };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

export function validateQueue(v: unknown, known: Known): Parsed<MixQueue> {
  const warnings: string[] = [];
  try {
    if (!isObj(v) || !Array.isArray(v.blocks)) throw new Bad('queue: expected { blocks: [...] }');
    const blocks = v.blocks.map((b, i): MixBlock => {
      const p = `blocks[${i}]`;
      if (!isObj(b)) throw new Bad(`${p}: expected an object`);
      return {
        label: b.label === undefined ? `Block ${i + 1}` : str(b.label, `${p}.label`),
        minutes: num(b.minutes, `${p}.minutes`, 0.25, 600, warnings),
        blend: b.blend === undefined ? 30 : num(b.blend, `${p}.blend`, 0, 600, warnings),
        state: state(b.state ?? {}, `${p}.state`, known, warnings),
      };
    });
    if (blocks.length === 0) throw new Bad('blocks: needs at least one block');
    const out: MixQueue = { version: 1, blocks };
    if (v.name !== undefined) out.name = str(v.name, 'name');
    if (v.loop !== undefined) out.loop = bool(v.loop, 'loop');
    return { ok: true, value: out, warnings };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

/** A JSON string: an object with `blocks` is a queue, anything else a single mix. */
export function parseMix(json: string, known: Known): Parsed<MixState | MixQueue> {
  let v: unknown;
  try { v = JSON.parse(json); } catch { return { ok: false, error: 'Not valid JSON' }; }
  return isObj(v) && 'blocks' in v ? validateQueue(v, known) : validateState(v, known);
}

export function mixToJson(v: MixState | MixQueue): string {
  return JSON.stringify(v, null, 2);
}

export const isQueue = (v: MixState | MixQueue): v is MixQueue => 'blocks' in v;

export function queueSeconds(blocks: readonly MixBlock[]): number {
  return blocks.reduce((s, b) => s + b.minutes * 60, 0);
}

export interface QueuePosition {
  index: number;
  block: MixBlock;
  /** Seconds into this block and left in it. */
  into: number;
  left: number;
  /** Which pass through a looping queue (0 = first). */
  lap: number;
}

/** What plays `elapsed` seconds after the queue started; null once a non-looping queue has run out. */
export function queueAt(blocks: readonly MixBlock[], elapsed: number, loop: boolean): QueuePosition | null {
  const total = queueSeconds(blocks);
  if (total <= 0 || elapsed < 0) return null;
  if (!loop && elapsed >= total) return null;
  const lap = Math.floor(elapsed / total);
  let t = elapsed - lap * total;
  for (let i = 0; i < blocks.length; i += 1) {
    const d = blocks[i].minutes * 60;
    if (t < d) return { index: i, block: blocks[i], into: t, left: d - t, lap };
    t -= d;
  }
  return null;
}

/** Start times (seconds from the queue's start) of the next `count` blocks after `elapsed`, for the timeline. */
export function upcoming(blocks: readonly MixBlock[], elapsed: number, loop: boolean, count: number): { at: number; block: MixBlock; index: number }[] {
  const out: { at: number; block: MixBlock; index: number }[] = [];
  const pos = queueAt(blocks, elapsed, loop);
  if (!pos) return out;
  let at = elapsed + pos.left;
  let i = pos.index;
  while (out.length < count) {
    i += 1;
    if (i >= blocks.length) { if (!loop) break; i = 0; }
    out.push({ at, block: blocks[i], index: i });
    at += blocks[i].minutes * 60;
  }
  return out;
}

export function moveBlock<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, item);
  return out;
}

export function removeBlock<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

/** Focus is steady and mid-energy with little variation; rest is a slower, soft soundscape. */
export const FOCUS_STATE: BlockState = { mood: 'deep', flow: 0.5, soundscape: 0.12 };
export const REST_STATE: BlockState = { mood: 'rest', flow: 0.15, soundscape: 0.6 };
export const LONG_REST_STATE: BlockState = { mood: 'night', flow: 0.05, soundscape: 0.8 };

export function pomodoro(focus = 25, rest = 5, rounds = 4, longRest = 20): MixBlock[] {
  const out: MixBlock[] = [];
  for (let r = 0; r < rounds; r += 1) {
    out.push({ label: `Focus ${r + 1}`, minutes: focus, blend: 20, state: FOCUS_STATE });
    if (r < rounds - 1) out.push({ label: 'Rest', minutes: rest, blend: 15, state: REST_STATE });
  }
  if (longRest > 0) out.push({ label: 'Long rest', minutes: longRest, blend: 30, state: LONG_REST_STATE });
  return out;
}

/** mm:ss, or h:mm:ss past an hour. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
