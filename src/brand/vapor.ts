// Vapour letters: a line whose letters rise, wander, blur and thin out like vapour, and condense back. The same drift
// as viviv.io's hero tagline (viviv-site src/Vapor.tsx and site.css .vapor, 6 Dec 2026): same seeded PRNG and seed,
// same per-letter ranges and the same keyframe curve, as plain numbers so a canvas (the stream cards), an SVG still
// (GitHub banners, frozen mid-dissolve) or a video frame can draw it. Calm (Reduce Motion, Calm visuals,
// Performance mode): no letter moves; callers fade the whole line instead.

/** Small seeded PRNG so every draw gets the same drift (viviv-site's, unchanged). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface VaporGlyph {
  ch: string;
  /** When this letter starts and finishes leaving, on the line's 0..1 timeline. */
  start: number; end: number;
  /** End drift in em: up (negative), sideways, and the mid-way wander. */
  dy: number; dx: number; wx: number;
  /** End rotation in degrees. */
  rot: number;
  /** 0..1: how much ecto the letter takes (the spectrum at the ends of the line, ink in the middle). */
  mix: number;
}

/** The letters of a line with their drift. viviv-site measures start/end in vh of scroll (1.5..8.5 and +12..22);
 *  here they are scaled to 0..1 of the dissolve. */
export function vaporGlyphs(text: string, seed = 0x7cf3ff): VaporGlyph[] {
  const chars = [...text], n = chars.length, rand = rng(seed), SPAN = 8.5 + 22;
  return chars.map((ch, i) => {
    const t = n > 1 ? i / (n - 1) : 0;
    const s = 1.5 + rand() * 7, e = s + 12 + rand() * 10;
    const dy = -1.3 - rand() * 1.6, dx = (rand() - 0.5) * 0.9, wx = (rand() - 0.5) * 0.7, rot = (rand() - 0.5) * 24;
    const mix = t < 0.3 ? 1 - t / 0.3 : t > 0.7 ? (t - 0.7) / 0.3 : 0;
    return { ch, start: s / SPAN, end: e / SPAN, dy, dx, wx, rot, mix };
  });
}

export interface VaporPose { x: number; y: number; rot: number; scale: number; alpha: number; blur: number; glow: number }

/** One letter's pose at the line's dissolve progress p (0 whole, 1 gone), in em and px for blur/glow at 1 em = size.
 *  The curve is viviv-site's keyframes: 45% of the way it has wandered, is 70% there and lightly blurred; at 100% it
 *  is up and away, 1.25x, gone, blurred 10 px with a 12 px ecto glow. */
export function vaporPose(g: VaporGlyph, p: number): VaporPose {
  const q = Math.max(0, Math.min(1, (p - g.start) / Math.max(1e-6, g.end - g.start)));
  return {
    x: g.dx * q + g.wx * 4 * q * (1 - q),
    y: g.dy * q,
    rot: g.rot * q,
    scale: 1 + 0.25 * q,
    alpha: 1 - q,
    blur: 10 * q,
    glow: 12 * q,
  };
}

/** The frozen frame used for stills (GitHub banners, social cards): a line part-way through leaving. */
export const VAPOR_STILL = 0.42;

/** Calm in a page: Reduce Motion, Calm visuals or Performance mode (maia-ui ComfortControls' attributes), or Holo set
 *  to calm. Off the page (tests, renders) it is false. */
export function vaporCalm(): boolean {
  if (typeof document === 'undefined') return false;
  const h = document.documentElement;
  if (h.dataset.motion === 'reduce' || h.dataset.calm === 'on' || h.dataset.performance === 'on') return true;
  try { if (localStorage.getItem('ozo.holo') === 'calm') return true; } catch { /* storage blocked */ }
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
