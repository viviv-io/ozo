// What a right-click on a knob can do, pure and portable (no DOM, no ozo imports): reset, copy and paste a value,
// randomise within the range, lock, and MIDI learn (a CC mapped to a knob, its 0..127 turned into the knob's range).
// Locks and MIDI maps are kept per machine through a small Storage.

export interface KnobSpec { id: string; label: string; min: number; max: number; step: number; default: number; unit?: string; curve?: 'linear' | 'log'; options?: readonly string[] }
export interface KeyStore { load(): KnobPrefs; save(v: KnobPrefs): void }
export interface KnobPrefs { locked: string[]; cc: Record<string, number> }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function snap(s: KnobSpec, v: number): number {
  const x = Math.round((clamp(v, s.min, s.max) - s.min) / s.step) * s.step + s.min;
  return clamp(Number(x.toFixed(6)), s.min, s.max);
}

/** A random value inside the range, along the knob's own curve (log knobs spread by ratio, not by hertz). */
export function randomIn(s: KnobSpec, rnd: () => number = Math.random): number {
  const u = rnd();
  if (s.curve === 'log' && s.min > 0) return snap(s, s.min * (s.max / s.min) ** u);
  return snap(s, s.min + u * (s.max - s.min));
}

/** Text for the clipboard: the number alone, so it pastes anywhere. */
export const copyText = (v: number) => String(Number(v.toFixed(6)));
/** A pasted value: a number (units and commas allowed), or a choice by its name. Null when it isn't one. */
export function parsePaste(s: KnobSpec, text: string): number | null {
  const t = text.trim();
  if (s.options) { const i = s.options.findIndex((o) => o.toLowerCase() === t.toLowerCase()); if (i >= 0) return i; }
  const m = /-?\d+(?:[.,]\d+)?/.exec(t);
  if (!m) return null;
  let v = Number(m[0].replace(',', '.'));
  if (/k\s*hz/i.test(t)) v *= 1000;
  if (/\bms\b/i.test(t) && (s.unit === 's')) v /= 1000;
  return snap(s, v);
}

/** A CC value 0..127 to the knob's value, along its curve. */
export function ccToValue(s: KnobSpec, cc: number): number {
  const u = clamp(cc, 0, 127) / 127;
  if (s.curve === 'log' && s.min > 0) return snap(s, s.min * (s.max / s.min) ** u);
  return snap(s, s.min + u * (s.max - s.min));
}

/** A MIDI message to a CC, or null (status 0xB0–0xBF). */
export function ccOf(data: ArrayLike<number>): { channel: number; cc: number; value: number } | null {
  if (data.length < 3 || (data[0] & 0xf0) !== 0xb0) return null;
  return { channel: data[0] & 0x0f, cc: data[1], value: data[2] };
}

export const memoryKnobStore = (init: KnobPrefs = { locked: [], cc: {} }): KeyStore => { let v = init; return { load: () => v, save: (n) => { v = n; } }; };

/** Locks and MIDI maps, keyed "<engine>:<param>". One CC drives one knob: learning it again moves it. */
export function createKnobPrefs(store: KeyStore) {
  let v = store.load();
  const subs = new Set<() => void>();
  const put = (n: KnobPrefs) => { v = n; store.save(v); for (const f of subs) f(); };
  return {
    isLocked: (key: string) => v.locked.includes(key),
    toggleLock: (key: string) => put({ ...v, locked: v.locked.includes(key) ? v.locked.filter((k) => k !== key) : [...v.locked, key] }),
    ccFor: (key: string): number | undefined => v.cc[key],
    keyForCc: (cc: number): string | undefined => Object.entries(v.cc).find(([, c]) => c === cc)?.[0],
    learn: (key: string, cc: number) => { const cc2 = Object.fromEntries(Object.entries(v.cc).filter(([k, c]) => c !== cc && k !== key)); put({ ...v, cc: { ...cc2, [key]: cc } }); },
    forget: (key: string) => { const { [key]: _, ...rest } = v.cc; put({ ...v, cc: rest }); },
    /** Random values for every unlocked knob of a list (locked ones are left out). */
    randomiseAll: (engine: string, specs: readonly KnobSpec[], rnd: () => number = Math.random) =>
      Object.fromEntries(specs.filter((s) => !v.locked.includes(`${engine}:${s.id}`)).map((s) => [s.id, randomIn(s, rnd)])),
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    get: () => v,
  };
}
export type KnobPrefsApi = ReturnType<typeof createKnobPrefs>;
