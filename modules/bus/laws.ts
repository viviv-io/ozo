// Gain and pan laws, and the click-free ramp rules every routing change follows. Plain numbers, no Web Audio, so the
// tests prove them sample for sample.

/** The quietest level the bus treats as a real level; below it a fader reads -inf and the gain is 0. */
export const FLOOR_DB = -90;
/** Gains and sends glide this long (seconds) on every change: short enough to feel instant, long enough not to click. */
export const RAMP_S = 0.02;
/** A re-route crossfades the old path out and the new one in over this long (seconds). */
export const XFADE_S = 0.03;
/** The largest per-sample gain step a change may make (the click-free test's threshold). At 48 kHz a full 0..1 jump
 *  spread over XFADE_S is about 0.0007 a sample; this leaves headroom for rounding. */
export const MAX_STEP = 0.002;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function dbToGain(db: number): number {
  return db <= FLOOR_DB ? 0 : 10 ** (db / 20);
}
export function gainToDb(g: number): number {
  return g <= 0 ? -Infinity : Math.max(FLOOR_DB, 20 * Math.log10(g));
}
/** A fader's text: "-inf", "0.0 dB", "+3.5 dB". */
export function dbText(db: number): string {
  if (!Number.isFinite(db) || db <= FLOOR_DB) return '-inf';
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

/**
 * Constant-power (-3 dB centre) pan: -1 hard left .. 1 hard right. At centre both sides are 0.7071, so a mono source
 * keeps the same loudness wherever it sits. Returns [left, right] gains.
 */
export function panGains(pan: number): [number, number] {
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

/**
 * Stereo balance for a stereo source: centre leaves both sides at unity; turning right fades the left side out (and
 * vice versa) along the same constant-power curve, normalised so centre is 1.
 */
export function balanceGains(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  if (p === 0) return [1, 1];
  const [l, r] = panGains(p);
  const n = Math.SQRT1_2;
  return p > 0 ? [l / n, 1] : [1, r / n];
}

/** Fader position 0..1 to dB: the top quarter covers -10..+6, the rest a long taper to the floor. */
export function faderToDb(t: number): number {
  const x = clamp(t, 0, 1);
  if (x <= 0) return -Infinity;
  if (x >= 0.75) return -10 + ((x - 0.75) / 0.25) * 16;
  return -10 + 80 * Math.log10(x / 0.75) * 0.8;
}
export function dbToFader(db: number): number {
  if (!Number.isFinite(db) || db <= FLOOR_DB) return 0;
  if (db >= -10) return clamp(0.75 + ((db + 10) / 16) * 0.25, 0, 1);
  return clamp(0.75 * 10 ** ((db + 10) / 64), 0, 1);
}

/** Who is audible under mute and solo: a soloed node is heard; when anything is soloed, the rest are not, except
 *  buses a soloed node feeds (solo-safe paths). `feeds(id)` lists everything downstream of a node. */
export function audible(
  ids: readonly string[],
  muted: (id: string) => boolean,
  soloed: (id: string) => boolean,
  feeds: (id: string) => readonly string[],
  isSource: (id: string) => boolean,
): Set<string> {
  const anySolo = ids.some(soloed);
  const out = new Set<string>();
  const safe = new Set<string>();
  if (anySolo) for (const id of ids) if (soloed(id)) for (const d of feeds(id)) safe.add(d);
  for (const id of ids) {
    if (muted(id)) continue;
    if (!anySolo || soloed(id) || safe.has(id) || !isSource(id)) out.add(id);
  }
  return out;
}

/** One automation call on an AudioParam, as the router schedules it (the tests replay these). */
export type ParamEvent =
  | { kind: 'set'; value: number; at: number }
  | { kind: 'ramp'; value: number; at: number }
  | { kind: 'cancel'; at: number };

/**
 * Render a param's events to samples (linear ramps between events, like Web Audio's linearRampToValueAtTime), so the
 * tests can measure the largest per-sample step.
 */
export function renderEvents(start: number, events: readonly ParamEvent[], sampleRate: number, seconds: number): Float32Array {
  const n = Math.ceil(seconds * sampleRate);
  const out = new Float32Array(n);
  const pts: { at: number; value: number; ramp: boolean }[] = [{ at: 0, value: start, ramp: false }];
  for (const e of events) {
    if (e.kind === 'cancel') { while (pts.length > 1 && pts[pts.length - 1]!.at >= e.at) pts.pop(); continue; }
    pts.push({ at: e.at, value: e.value, ramp: e.kind === 'ramp' });
  }
  pts.sort((a, b) => a.at - b.at);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    while (j + 1 < pts.length && pts[j + 1]!.at <= t) j++;
    const a = pts[j]!, b = pts[j + 1];
    if (b && b.ramp && b.at > a.at) out[i] = a.value + (b.value - a.value) * ((t - a.at) / (b.at - a.at));
    else out[i] = a.value;
  }
  return out;
}

export function maxStep(buf: ArrayLike<number>): number {
  let m = 0;
  for (let i = 1; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]! - buf[i - 1]!));
  return m;
}
