// The key an engine plays, as pages declare it, so gigig can say whether you match ("pipip: A minor"). A page calls
// engineKeys.declare('pipip', 'pipip', 'A minor') when it knows its key (null when it stops or leaves); ozo fm and the
// studio radio already publish theirs through kekek's nowKey, which engineNow() folds in. No React, no audio; one
// shared state on globalThis so every chunk sees the same one.
import { KEY_SCALES, bestTonic, detectKey, formatNoteName, keyPitchClasses, parseKey } from 'theory';
import { nowKey } from '../kekek/nowKey';
import type { KeyRef } from './watch';

export interface EngineKey extends KeyRef {
  /** Who declared it: 'pipip', 'fm', 'radio'. */
  source: string;
  /** Shown before the key: "pipip", "ozo fm". */
  label: string;
}

/** "A minor", "B♭ major", "F# harmonic minor" from any key text the theory package reads ("Am", "Bb", "f# dorian"). */
export function readKey(text: string): KeyRef | null {
  const k = parseKey(text);
  if (!k) return null;
  const scale = k.scale.id === 'minor' ? 'minor' : k.scale.id === 'major' ? 'major' : k.scale.name.toLowerCase();
  return { tonic: k.tonic, pcs: keyPitchClasses(k), name: `${formatNoteName(bestTonic(k.scale, k.tonic))} ${scale}` };
}

type Listener = () => void;
interface State { keys: EngineKey[]; subs: Set<Listener>; v: number }
const G = globalThis as unknown as { __ozoEngineKeys?: State };
const state: State = (G.__ozoEngineKeys ??= { keys: [], subs: new Set(), v: 0 });
const bump = () => { state.v++; for (const f of [...state.subs]) f(); };

export const engineKeys = {
  /** A page says the key it plays (any text parseKey reads), or null when it stops. Unreadable text counts as null. */
  declare(source: string, label: string, text: string | null): void {
    const k = text ? readKey(text) : null;
    const was = state.keys.find((x) => x.source === source);
    if (!k) { if (was) { state.keys = state.keys.filter((x) => x !== was); bump(); } return; }
    if (was && was.name === k.name && was.label === label) return;
    state.keys = [{ ...k, source, label }, ...state.keys.filter((x) => x !== was)];
    bump();
  },
  /** Newest first. */
  list: (): EngineKey[] => state.keys,
  subscribe(f: Listener): () => void { state.subs.add(f); return () => { state.subs.delete(f); }; },
  version: (): number => state.v,
};

/** Every engine key now: declared pages first, then ozo fm or the radio (not kekek's hand pick). */
export function engineNow(): EngineKey[] {
  const out = [...state.keys];
  const fm = nowKey.get();
  if (fm.from !== 'hand') {
    const k = readKey(fm.name);
    if (k) out.push({ ...k, source: fm.from, label: fm.from === 'fm' ? 'ozo fm' : 'radio' });
  }
  return out;
}
/** Changes to either source. */
export function subscribeEngines(f: Listener): () => void {
  const a = engineKeys.subscribe(f), b = nowKey.subscribe(() => f());
  return () => { a(); b(); };
}
let cache: { v: string; list: EngineKey[] } | null = null;
/** A stable snapshot for useSyncExternalStore. */
export function engineSnapshot(): EngineKey[] {
  const v = `${state.v}:${nowKey.version()}`;
  if (cache?.v !== v) cache = { v, list: engineNow() };
  return cache.list;
}

/** A key name for notes an engine holds (a tracker song's notes, weighted by length), or null when they can't tell.
 *  Major or natural minor only, and only when the guess is at least "likely". */
export function guessKeyName(notes: readonly { pitch: number; weight?: number }[]): string | null {
  const d = detectKey(notes, { scales: KEY_SCALES.filter((s) => s.id === 'major' || s.id === 'minor'), limit: 2 });
  if (!d.best || d.confidence < 0.34) return null;
  return `${formatNoteName(bestTonic(d.best.scale, d.best.tonic))} ${d.best.scale.id === 'minor' ? 'minor' : 'major'}`;
}
