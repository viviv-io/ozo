// What a right-click on a knob can do, pure and portable (no DOM, no ozo imports): reset, copy and paste a value,
// randomise within the range, lock, and MIDI learn (a CC mapped to a knob, its 0..127 turned into the knob's range).
// Locks and MIDI maps are kept per machine through a small Storage.

export interface KnobSpec { id: string; label: string; min: number; max: number; step: number; default: number; unit?: string; curve?: 'linear' | 'log'; options?: readonly string[] }
export interface KeyStore { load(): KnobPrefs; save(v: KnobPrefs): void }

/** A learned control. A plain number in storage is an old map: that CC, absolute, from any device. */
export interface CcBinding {
  cc: number;
  /** 0–15. Omitted: any channel. */
  ch?: number;
  /** Input name. Omitted: any device (the old maps). */
  device?: string;
  /** abs: the position is the value. rel: an endless encoder, each click a step. */
  mode: 'abs' | 'rel';
  /** rel only. center: 64 is still (Arturia Relative 1). ends: 1 is up, 127 is down (Relative 2). */
  rel?: 'center' | 'ends';
}
export type CcMap = Record<string, number | CcBinding>;
export interface KnobPrefs { locked: string[]; cc: CcMap }

export function asBinding(v: number | CcBinding): CcBinding {
  return typeof v === 'number' ? { cc: v, mode: 'abs' } : { ...v, mode: v.mode ?? 'abs' };
}

/** "Arturia MiniLab 3 MIDI" reads as "MiniLab 3 MIDI". The port stays, so MIDI and DAW stay distinct. */
export function deviceShort(name?: string): string {
  if (!name) return 'Controller';
  return name.replace(/^arturia\s+/i, '').trim() || name;
}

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

/**
 * What a burst of CC values was. Endless encoders repeat a few detents (63/65, or 1/127). A pot walks
 * through its position, so a real turn has many different values. One lone value stays absolute.
 */
export function ccMode(values: readonly number[]): 'abs' | 'rel' {
  if (values.length < 2) return 'abs';
  const near64 = values.every((v) => v >= 56 && v <= 72);
  const ends = values.every((v) => v <= 7 || v >= 121);
  return (near64 || ends) && new Set(values).size <= 6 ? 'rel' : 'abs';
}

/** Which relative encoding a burst used. */
export function relKind(values: readonly number[]): 'center' | 'ends' {
  const ends = values.filter((v) => v <= 7 || v >= 121).length;
  const center = values.filter((v) => Math.abs(v - 64) <= 8).length;
  return ends > center ? 'ends' : 'center';
}

/** One relative message to a step. Center: 65 is +1, 63 is −1. Ends: 1 is +1, 127 is −1. */
export function ccDelta(value: number, rel: 'center' | 'ends'): number {
  if (rel === 'center') return clamp(value - 64, -63, 63);
  if (value === 0 || value === 64) return 0;
  return value < 64 ? value : value - 128;
}

/** Move the current value by `delta` detents (one detent is 1/127 of the range), along the knob's curve. */
export function nudge(s: KnobSpec, current: number, delta: number): number {
  if (!delta) return snap(s, current);
  const span = s.max - s.min;
  const u = span === 0 ? 0 : s.curve === 'log' && s.min > 0
    ? Math.log(Math.max(s.min, current) / s.min) / Math.log(s.max / s.min)
    : (current - s.min) / span;
  const next = clamp(u + delta / 127, 0, 1);
  const v = s.curve === 'log' && s.min > 0 ? s.min * (s.max / s.min) ** next : s.min + next * span;
  return snap(s, v);
}

/** The binding a learn burst becomes. */
export function bindingFrom(values: readonly number[], cc: number, ch: number, device: string): CcBinding {
  const mode = ccMode(values);
  return mode === 'rel' ? { cc, ch, device, mode, rel: relKind(values) } : { cc, ch, device, mode };
}

/** A MIDI message to a CC, or null (status 0xB0–0xBF). */
export function ccOf(data: ArrayLike<number>): { channel: number; cc: number; value: number } | null {
  if (data.length < 3 || (data[0] & 0xf0) !== 0xb0) return null;
  return { channel: data[0] & 0x0f, cc: data[1], value: data[2] };
}

export const memoryKnobStore = (init: KnobPrefs = { locked: [], cc: {} }): KeyStore => { let v = init; return { load: () => v, save: (n) => { v = n; } }; };

/** Locks and MIDI maps, keyed "<engine>:<param>". One CC from one device drives one knob: learning it again moves it. A MiniLab and a MicroFreak can share a CC number. */
export function createKnobPrefs(store: KeyStore) {
  let v = store.load();
  const subs = new Set<() => void>();
  const put = (n: KnobPrefs) => { v = n; store.save(v); for (const f of subs) f(); };
  return {
    isLocked: (key: string) => v.locked.includes(key),
    toggleLock: (key: string) => put({ ...v, locked: v.locked.includes(key) ? v.locked.filter((k) => k !== key) : [...v.locked, key] }),
    ccFor: (key: string): number | undefined => { const b = v.cc[key]; return b === undefined ? undefined : asBinding(b).cc; },
    bindingFor: (key: string): CcBinding | undefined => { const b = v.cc[key]; return b === undefined ? undefined : asBinding(b); },
    /** The knob a message should move. A device-specific map wins over an old map that names only the CC. */
    keyFor: (cc: number, device?: string, ch?: number): string | undefined => {
      let any: string | undefined;
      for (const [k, raw] of Object.entries(v.cc)) {
        const b = asBinding(raw);
        if (b.cc !== cc) continue;
        if (b.ch !== undefined && ch !== undefined && b.ch !== ch) continue;
        if (b.device) { if (b.device === device) return k; }
        else any = k;
      }
      return any;
    },
    keyForCc: (cc: number): string | undefined => Object.entries(v.cc).find(([, c]) => asBinding(c).cc === cc)?.[0],
    learn: (key: string, src: number | CcBinding) => {
      const b = asBinding(src);
      const cc2: CcMap = {};
      for (const [k, raw] of Object.entries(v.cc)) {
        if (k === key) continue;
        const o = asBinding(raw);
        if (o.cc === b.cc && (!b.device || !o.device || b.device === o.device)) continue;
        cc2[k] = raw;
      }
      cc2[key] = typeof src === 'number' ? src : b;
      put({ ...v, cc: cc2 });
    },
    forget: (key: string) => { const { [key]: _, ...rest } = v.cc; put({ ...v, cc: rest }); },
    /** Random values for every unlocked knob of a list (locked ones are left out). */
    randomiseAll: (engine: string, specs: readonly KnobSpec[], rnd: () => number = Math.random) =>
      Object.fromEntries(specs.filter((s) => !v.locked.includes(`${engine}:${s.id}`)).map((s) => [s.id, randomIn(s, rnd)])),
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    get: () => v,
  };
}
export type KnobPrefsApi = ReturnType<typeof createKnobPrefs>;
