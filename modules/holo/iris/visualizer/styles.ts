/**
 * Pure TypeScript twins of the shader style motifs in `shaders.ts`.
 *
 * Each motif is driven by a 0..1 weight on the preset (`mirror`, `tunnel`,
 * `scope`, `torus`). The GLSL and the functions here must agree: tests pin the
 * maths here, and the shader copies it. A weight of 0 must be an exact no-op so
 * presets without the style look as they did before.
 */

/** Positive modulo: `-0.3` wraps to `period - 0.3` instead of `-0.3`. */
function mod(value: number, period: number): number {
  const remainder = value % period;
  return remainder < 0 ? remainder + period : remainder;
}

/**
 * Folds a polar angle into one kaleidoscope wedge.
 *
 * `segments` wedges span the circle, each `2 * PI / segments` wide. The angle
 * is reflected into the first half-wedge, then blended back towards the
 * original by `weight` (clamped to 0..1). Weight 0 returns `angle` untouched.
 */
export function mirrorAngle(angle: number, segments: number, weight: number): number {
  const w = Math.min(1, Math.max(0, weight));
  if (w === 0) return angle;

  const wedge = (2 * Math.PI) / segments;
  const folded = Math.abs(mod(angle, wedge) - wedge / 2);
  return angle + (folded - angle) * w;
}

/**
 * Rushes a polar radius inward: a gentle log-polar pull toward the centre
 * plus a fine ripple, blended back towards the original by `weight`
 * (clamped to 0..1). Weight 0 returns `radius` untouched; the result is
 * never negative.
 */
export function tunnelRadius(radius: number, time: number, weight: number): number {
  const w = Math.min(1, Math.max(0, weight));

  const target =
    radius * (1 - 0.035 * (1 + 0.5 * Math.sin(time * 0.7))) -
    0.004 * Math.sin(radius * 28 - time * 3) * radius;

  // w === 0 gives `radius` back exactly; the clamp keeps lengths non-negative.
  return Math.max(0, radius + (target - radius) * w);
}

function gauss(x: number, w: number): number {
  return Math.exp(-((x / w) * (x / w)));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function torusRingRadius(time: number): number {
  return 0.27 + 0.012 * Math.sin(time * 0.6);
}

export function torusRadius(radius: number, time: number, weight: number): number {
  const w = Math.min(1, Math.max(0, weight));
  if (w === 0) return radius;
  const R = torusRingRadius(time);
  const pull = 0.03 * (0.45 + gauss(radius - R, 0.18));
  return radius + pull * w;
}

export function torusTwist(radius: number, weight: number): number {
  const w = Math.min(1, Math.max(0, weight));
  return w * (0.03 + 0.05 * Math.exp(-radius * 4));
}

export function torusHole(radius: number, weight: number): number {
  const w = Math.min(1, Math.max(0, weight));
  return 1 - w * 0.6 * gauss(radius, 0.1);
}

export function torusLight(
  radius: number,
  angle: number,
  time: number,
): { tube: number; plume: number } {
  const R = torusRingRadius(time);
  const tube = gauss(radius - R, 0.035);
  const s =
    0.5 +
    0.5 * Math.sin(angle * 14 + radius * 18 - time * 1.2 + 2 * Math.sin(angle * 5 + time * 0.3));
  const plume =
    s *
    s *
    s *
    smoothstep(0.03, 0.12, radius) *
    (1 - smoothstep(R - 0.02, R + 0.2, radius)) *
    (0.5 + 0.5 * Math.exp(-radius * 6));
  return { tube, plume };
}

/**
 * Brightness multiplier outside the ring: 1 up to just past `torusRingRadius`,
 * then falling to `1 - 0.85 * weight` so the donut has an outer edge.
 * Weight 0 returns 1 exactly.
 */
export function torusOuter(radius: number, time: number, weight: number): number {
  const w = Math.min(1, Math.max(0, weight));
  const ring = torusRingRadius(time);
  const t = Math.min(1, Math.max(0, (radius - (ring + 0.02)) / 0.16));
  return 1 - w * 0.85 * (t * t * (3 - 2 * t));
}
