// Where dusud · binaural puts its grain streams around the listener. Pure maths (no audio), so the tests and the orbit
// view use the same numbers the audio graph does.
//
// Coordinates are Web Audio's, as in modules/space/path.ts: x right, y up, z towards the back (the listener faces -z),
// metres. Every stream sits on a circle of radius R; the whole ring turns at the Orbit rate. A stream's position is
// a fixed mix of two oscillators (sin θ and cos θ, θ the orbit angle), so the graph drives each PannerNode from two
// shared OscillatorNodes and four gains, with no timers on the main thread (the 4D trick from modules/space).

/** Grain streams in the cloud: each is one dusud voice, placed on its own. */
export const STREAMS = 6;
/** Ring radius, metres. */
export const RING = 1.6;
/** Below this the grains are summed to mono and kept centred (the same rule as 4D: the low end stays still). */
export const MONO_BELOW = 120;

export interface CloudShape {
  /** 0..1: 0 all streams in front, 1 evenly all the way round. */
  spread: number;
  /** 0..1: how far the streams fan up and down. */
  height: number;
  /** Turns a minute, -12..12 (negative turns left). 0 holds the ring still. */
  orbit: number;
}

export const DEFAULT_SHAPE: CloudShape = { spread: 0.7, height: 0.35, orbit: 2 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : 0));

/** Stream k's angle round the head, radians: 0 in front, positive to the right. */
export function streamAngle(k: number, n: number, spread: number): number {
  if (n <= 1) return 0;
  return ((k + 0.5) / n - 0.5) * clamp(spread, 0, 1) * Math.PI * 2;
}

/** Stream k's height, metres: alternately up and down, the outer pair twice as far, scaled by `height`. */
export function streamHeight(k: number, n: number, height: number, r = RING): number {
  if (n <= 1) return 0;
  const side = k % 2 === 0 ? 1 : -1;
  const far = (k >> 1) % 2 === 0 ? 0.5 : 1;
  return side * far * clamp(height, 0, 1) * r * 0.75;
}

/** Gains from the sin θ and cos θ oscillators into x and z, for a stream at `angle`:
 *  x = r·sin(a+θ) = (r cos a)·sin θ + (r sin a)·cos θ;  z = -r·cos(a+θ) = (r sin a)·sin θ - (r cos a)·cos θ. */
export function orbitGains(angle: number, r = RING): { xs: number; xc: number; zs: number; zc: number } {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { xs: r * c, xc: r * s, zs: r * s, zc: -r * c };
}

export interface Point3 { x: number; y: number; z: number }

/** Where stream k is at orbit angle θ (what the graph's oscillators give). */
export function streamAt(k: number, n: number, shape: CloudShape, theta: number, r = RING): Point3 {
  const g = orbitGains(streamAngle(k, n, shape.spread), r);
  const st = Math.sin(theta), ct = Math.cos(theta);
  return { x: g.xs * st + g.xc * ct, y: streamHeight(k, n, shape.height, r), z: g.zs * st + g.zc * ct };
}

/** The orbit oscillators' frequency, Hz, for a rate in turns a minute. */
export const orbitHz = (turnsPerMinute: number): number => clamp(turnsPerMinute, -12, 12) / 60;

/** Each stream's gain so n streams sum (by power, they are uncorrelated) to one voice's level. */
export const streamGain = (n: number): number => 1 / Math.sqrt(Math.max(1, n));

// ---------------------------------------------------------------------------------------------------------------
// Safety: nothing loud on open. The pop's level and the beat layer's level are capped and fade in.

/** The most the cloud's output gain may be, before the safety limiter (about -3 dB of the stream sum). */
export const CLOUD_MAX = 0.7;
/** The beat layer's ceiling, per ear: 0.05 is about -26 dBFS, the flow engine's own figure (generate/flow). */
export const BEAT_MAX = 0.05;
/** Seconds the cloud and the beat take to fade in (time constant: about 95% after three of these). */
export const SOFT_START = 0.8;

/** A level control (0..1) to the cloud's output gain, capped. */
export const cloudGain = (level: number): number => clamp(level, 0, 1) * CLOUD_MAX;
/** A level control (0..1) to the beat layer's gain per ear, capped. */
export const beatGain = (level: number): number => clamp(level, 0, 1) * BEAT_MAX;
