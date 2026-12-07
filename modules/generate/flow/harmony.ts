/**
 * Keys, chords and modulation plans. Pure functions, no audio.
 *
 * Pitch classes are 0..11 (C = 0). A Key is a tonic pitch class and a mode.
 * The engine asks planModulation for a list of steps from the current key to
 * a target key and plays one step per bar line (or every few bars); each step
 * says which notes change, whether to sound a pivot chord or the new key's
 * dominant in the bar before, and whether to hide the switch under a filter dip.
 */

import { MODES, MODE_LADDER, stepMode } from './scales';
import type { ModeName, ModStyle } from './types';

export interface Key { tonic: number; mode: ModeName }
export interface Chord { root: number; pcs: number[]; name: string }
export interface ModStep {
  key: Key;
  /** A chord diatonic to both keys, sounded the bar before the switch. */
  pivot?: Chord;
  /** V7 of the new key, sounded the bar before the switch. */
  dominant?: Chord;
  /** True when several notes change at once: the switch hides under a filter dip. */
  dip: boolean;
  /** Pitch classes in the new key that were not in the previous one. */
  changed: number[];
}

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const pc = (n: number): number => ((n % 12) + 12) % 12;

const MODE_LABEL: Record<ModeName, string> = {
  major: 'major', minor: 'minor', dorian: 'dorian', lydian: 'lydian', mixolydian: 'mixolydian',
  phrygian: 'phrygian', pentatonic: 'major pentatonic', minorPentatonic: 'minor pentatonic',
};

export function keyName(key: Key): string {
  return `${NOTE_NAMES[pc(key.tonic)]} ${MODE_LABEL[key.mode]}`;
}

/** The key's scale in mode order, starting at the tonic. */
function scale(key: Key): number[] {
  return MODES[key.mode].map((i) => pc(key.tonic + i));
}

export function pitchClasses(key: Key): number[] {
  return scale(key).sort((a, b) => a - b);
}

export function sameKey(a: Key, b: Key): boolean {
  return pc(a.tonic) === pc(b.tonic) && a.mode === b.mode;
}

const QUALITY: Record<string, string> = {
  '0,4,7': '', '0,3,7': 'm', '0,3,6': 'dim', '0,4,8': 'aug', '0,4,7,10': '7', '0,4,7,11': 'maj7',
  '0,3,7,10': 'm7', '0,3,6,10': 'm7b5', '0,3,6,9': 'dim7', '0,5,7': 'sus4', '0,2,7': 'sus2', '0,3,7,11': 'mMaj7',
  '0,4,8,10': 'aug7', '0,4,8,11': 'augMaj7',
};

function makeChord(root: number, intervals: number[]): Chord {
  const r = pc(root);
  const name = `${NOTE_NAMES[r]}${QUALITY[intervals.join(',')] ?? '?'}`;
  return { root: r, pcs: intervals.map((i) => pc(r + i)), name };
}

/** The diatonic chord stacked in thirds on scale index `deg` (0-based). */
function diatonic(key: Key, deg: number, seventh: boolean): Chord {
  const s = scale(key);
  const n = s.length;
  const steps = seventh ? [0, 2, 4, 6] : [0, 2, 4];
  const root = s[((deg % n) + n) % n];
  return makeChord(root, steps.map((k) => pc(s[(((deg + k) % n) + n) % n] - root)));
}

export function diatonicTriads(key: Key): Chord[] {
  if (MODES[key.mode].length !== 7) return [];
  return [0, 1, 2, 3, 4, 5, 6].map((d) => diatonic(key, d, false));
}

const ROMAN: Record<string, number> = { i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11 };
const ROMAN_RE = /^(b|#)?(VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i)(°7|o7|ø7|°|o|\+|maj7|7|sus4|sus2)?$/;

/**
 * A chord token in a key. Roman numerals sit on the major-scale reference
 * whatever the mode (I II III IV V VI VII; 'b' and '#' alter; uppercase major,
 * lowercase minor; '°'/'o' diminished, '+' augmented, '7' dominant or minor
 * seventh, 'ø7' half-diminished, '°7' diminished seventh, 'maj7', 'sus4',
 * 'sus2'). Digits '1'..'7' are the diatonic triad on that degree of the
 * current mode, and a trailing '7' makes it the diatonic seventh chord.
 */
export function parseChord(token: string, key: Key): Chord {
  const digit = /^([1-7])(7)?$/.exec(token);
  if (digit) return diatonic(key, Number(digit[1]) - 1, digit[2] === '7');
  const m = ROMAN_RE.exec(token);
  if (!m) throw new Error(`Not a chord token: '${token}'`);
  const [, acc, numeral, suffix = ''] = m;
  const upper = numeral === numeral.toUpperCase();
  const root = pc(key.tonic + ROMAN[numeral.toLowerCase()] + (acc === 'b' ? -1 : acc === '#' ? 1 : 0));
  let ints: number[];
  switch (suffix) {
    case '°': case 'o': ints = [0, 3, 6]; break;
    case '°7': case 'o7': ints = [0, 3, 6, 9]; break;
    case 'ø7': ints = [0, 3, 6, 10]; break;
    case '+': ints = [0, 4, 8]; break;
    case 'maj7': ints = upper ? [0, 4, 7, 11] : [0, 3, 7, 11]; break;
    case '7': ints = upper ? [0, 4, 7, 10] : [0, 3, 7, 10]; break;
    case 'sus4': ints = [0, 5, 7]; break;
    case 'sus2': ints = [0, 2, 7]; break;
    default: ints = upper ? [0, 4, 7] : [0, 3, 7];
  }
  return makeChord(root, ints);
}

/** Triads diatonic to both keys, in the order of b's degrees. */
export function pivotChords(a: Key, b: Key): Chord[] {
  const inA = new Set(pitchClasses(a));
  return diatonicTriads(b).filter((c) => c.pcs.every((p) => inA.has(p)));
}

/** major/lydian/mixolydian/pentatonic count as major; the rest as minor. */
export function family(mode: ModeName): 'major' | 'minor' {
  return mode === 'major' || mode === 'lydian' || mode === 'mixolydian' || mode === 'pentatonic' ? 'major' : 'minor';
}

/** Closely related keys: key signatures at most one accidental apart. */
export function relatedKeys(key: Key): Key[] {
  const t = pc(key.tonic);
  if (family(key.mode) === 'major') {
    return [
      { tonic: pc(t + 9), mode: 'minor' }, { tonic: pc(t + 7), mode: 'major' }, { tonic: pc(t + 5), mode: 'major' },
      { tonic: pc(t + 4), mode: 'minor' }, { tonic: pc(t + 2), mode: 'minor' },
    ];
  }
  return [
    { tonic: pc(t + 3), mode: 'major' }, { tonic: pc(t + 7), mode: 'minor' }, { tonic: pc(t + 5), mode: 'minor' },
    { tonic: pc(t + 10), mode: 'major' }, { tonic: pc(t + 8), mode: 'major' },
  ];
}

/** V7 of a key, always with a major third (E G# B D in A minor). */
export function dominantOf(key: Key): Chord {
  return makeChord(key.tonic + 7, [0, 4, 7, 10]);
}

/**
 * One MIDI note per pitch class within [low, high], sorted, moving the voices
 * as little as possible from `prev` (common tones stay). With no previous
 * chord: the closest position nearest the middle of the range.
 */
export function voiceLead(prev: readonly number[], pcs: readonly number[], low: number, high: number): number[] {
  const options = pcs.map((p) => {
    const out: number[] = [];
    for (let m = low; m <= high; m += 1) if (pc(m) === pc(p)) out.push(m);
    return out;
  });
  const sortedPrev = [...prev].sort((a, b) => a - b);
  const mid = (low + high) / 2;
  let best: number[] = [];
  let bestCost = Infinity;
  const pick: number[] = [];
  const walk = (i: number) => {
    if (i === options.length) {
      const v = [...pick].sort((a, b) => a - b);
      let cost: number;
      if (sortedPrev.length === 0) {
        cost = (v[v.length - 1] - v[0]) * 100 + Math.abs((v[0] + v[v.length - 1]) / 2 - mid);
      } else if (sortedPrev.length === v.length) {
        cost = v.reduce((s, n, k) => s + Math.abs(n - sortedPrev[k]), 0);
      } else {
        cost = v.reduce((s, n) => s + Math.min(...sortedPrev.map((q) => Math.abs(n - q))), 0);
      }
      // Ties: the narrower voicing.
      cost += (v[v.length - 1] - v[0]) * 0.001;
      if (cost < bestCost) { bestCost = cost; best = v; }
      return;
    }
    for (const m of options[i]) {
      if (pick.includes(m)) continue;
      pick.push(m);
      walk(i + 1);
      pick.pop();
    }
  };
  walk(0);
  return best;
}

function step(prev: Key, key: Key, dip: boolean, extra: Partial<ModStep> = {}): ModStep {
  const before = new Set(pitchClasses(prev));
  return { key, dip, changed: pitchClasses(key).filter((p) => !before.has(p)), ...extra };
}

const keyId = (k: Key) => `${pc(k.tonic)}:${k.mode}`;

/** Breadth-first search over keys; neighbours are tried in the order given (deterministic). */
function bfs(from: Key, to: Key, next: (k: Key) => Key[]): Key[] | null {
  const seen = new Map<string, string | null>([[keyId(from), null]]);
  const keys = new Map<string, Key>([[keyId(from), from]]);
  const queue = [from];
  while (queue.length) {
    const k = queue.shift()!;
    if (sameKey(k, to)) {
      const path: Key[] = [];
      let id: string | null = keyId(k);
      while (id) { path.unshift(keys.get(id)!); id = seen.get(id) ?? null; }
      return path.slice(1);
    }
    for (const n of next(k)) {
      const id = keyId(n);
      if (seen.has(id)) continue;
      seen.set(id, keyId(k));
      keys.set(id, n);
      queue.push(n);
    }
  }
  return null;
}

/** Drift neighbours: one ladder rung, one fifth, or the same notes with another tonic. */
function driftNext(k: Key): Key[] {
  const out: Key[] = [];
  const i = MODE_LADDER.indexOf(k.mode);
  if (i > 0) out.push({ tonic: k.tonic, mode: MODE_LADDER[i - 1] });
  if (i < MODE_LADDER.length - 1) out.push({ tonic: k.tonic, mode: MODE_LADDER[i + 1] });
  out.push({ tonic: pc(k.tonic + 7), mode: k.mode }, { tonic: pc(k.tonic - 7), mode: k.mode });
  const set = pitchClasses(k).join();
  for (const mode of MODE_LADDER) {
    for (let t = 0; t < 12; t += 1) {
      if (t === pc(k.tonic)) continue;
      const n = { tonic: t, mode };
      if (pitchClasses(n).join() === set) out.push(n);
    }
  }
  return out;
}

const isPenta = (m: ModeName) => m === 'pentatonic' || m === 'minorPentatonic';

/** The steps from one key to another in a modulation style. Empty when there is nothing to do. */
export function planModulation(style: ModStyle, from: Key, to: Key): ModStep[] {
  const target: Key = style === 'fixed' ? { tonic: pc(from.tonic), mode: to.mode } : { tonic: pc(to.tonic), mode: to.mode };
  const start: Key = { tonic: pc(from.tonic), mode: from.mode };
  if (sameKey(start, target)) return [];

  switch (style) {
    case 'fixed': {
      const out: ModStep[] = [];
      let k = start;
      // At most one step per rung; whatever is left lands as one jump under a dip (belt and braces for new modes).
      for (let guard = 0; k.mode !== target.mode && guard <= MODE_LADDER.length; guard += 1) {
        const n = { tonic: k.tonic, mode: stepMode(k.mode, target.mode) };
        out.push(step(k, n, false));
        k = n;
      }
      if (k.mode !== target.mode) out.push(step(k, target, true));
      return out;
    }
    case 'drift': {
      const out: ModStep[] = [];
      let a = start;
      // Pentatonic ends have no ladder neighbours: jump onto the ladder under a dip.
      if (isPenta(a.mode)) {
        const n = { tonic: a.tonic, mode: family(a.mode) === 'major' ? 'major' as const : 'minor' as const };
        out.push(step(a, n, true));
        a = n;
      }
      const b = isPenta(target.mode) ? { tonic: target.tonic, mode: family(target.mode) === 'major' ? 'major' as const : 'minor' as const } : target;
      let prev = a;
      for (const k of bfs(a, b, driftNext) ?? [b]) { out.push(step(prev, k, false)); prev = k; }
      if (!sameKey(prev, target)) out.push(step(prev, target, true));
      return out;
    }
    case 'functional': {
      const fam = (k: Key): Key => ({ tonic: k.tonic, mode: family(k.mode) });
      const a = fam(start);
      const b = fam(target);
      const route = bfs(a, b, (k) => [...relatedKeys(k), { tonic: k.tonic, mode: k.mode === 'major' ? 'minor' : 'major' }]) ?? [b];
      if (!sameKey(route[route.length - 1] ?? start, target)) route.push(target);
      const out: ModStep[] = [];
      let prev = start;
      for (const k of route) {
        if (sameKey(prev, k)) continue;
        const shared = pivotChords(prev, k);
        const prefer = family(k.mode) === 'major' ? [1, 3, 5] : [3, 5];
        const triads = diatonicTriads(k);
        const preferred = prefer.map((d) => triads[d]).find((c) => c && shared.some((s) => s.name === c.name));
        out.push(step(prev, k, false, { dominant: dominantOf(k), pivot: preferred ?? shared[0] }));
        prev = k;
      }
      return out;
    }
    case 'mediant': {
      if (start.tonic === target.tonic) return [step(start, target, false)];
      const route = bfs(start, { tonic: target.tonic, mode: start.mode }, (k) =>
        [4, -4, 3, -3].map((d) => ({ tonic: pc(k.tonic + d), mode: k.mode })))!;
      const out: ModStep[] = [];
      let prev = start;
      route.forEach((k, i) => {
        const n = i === route.length - 1 ? target : k;
        out.push(step(prev, n, true));
        prev = n;
      });
      return out;
    }
    case 'interchange':
      return [step(start, target, start.tonic !== target.tonic)];
  }
}

/**
 * Transposition by an interval: through fifths (each step changes one note,
 * no dip) or by semitones (each step shifts everything, under a dip). Takes
 * the shorter way round.
 */
export function transposePlan(from: Key, semitones: number, via: 'fifths' | 'semitones'): ModStep[] {
  const d = pc(semitones);
  if (d === 0) return [];
  const out: ModStep[] = [];
  let prev: Key = { tonic: pc(from.tonic), mode: from.mode };
  if (via === 'semitones') {
    const dir = d <= 6 ? 1 : -1;
    for (let i = 0; i < (dir > 0 ? d : 12 - d); i += 1) {
      const k = { tonic: pc(prev.tonic + dir), mode: prev.mode };
      out.push(step(prev, k, true));
      prev = k;
    }
    return out;
  }
  // d semitones = n fifths up (n = 7d mod 12); go down when that is shorter.
  const up = pc(7 * d);
  const dir = up <= 6 ? 7 : -7;
  for (let i = 0; i < (up <= 6 ? up : 12 - up); i += 1) {
    const k = { tonic: pc(prev.tonic + dir), mode: prev.mode };
    out.push(step(prev, k, false));
    prev = k;
  }
  return out;
}
