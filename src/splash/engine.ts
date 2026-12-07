// The ozo splash: a live canvas animation of the real mark (src/brand/mark-display.svg: two reels r 22 at (68,40) and
// (172,40), packs r 17.74, the tape M68,18 L136,18 L104,62 L172,62) made of dust, with a little depth. One ink on the
// dark ground, every tone an alpha of that ink: no colour. Pure drawing (no DOM), so it is tested with a recording
// context. Three timelines share it: BOOT (loops while loading, then resolves), RESUME (coming back to the app: the
// formed mark is on screen from the first frame and the hand-over takes RESUME_MS, under 400 ms) and STILL (Reduce
// Motion: one frame, no clock).
export const GROUND = '#05050a';
export const INK = '236,236,230';
export const ink = (a: number) => `rgba(${INK},${Math.max(0, Math.min(1, a))})`;

/** Seconds a boot loop runs before it may resolve (so a fast load still shows the mark forming), and the hand-over. */
export const MIN_LOAD = 1.3;
export const RESOLVE = 0.55;
/** The quick hand-over for coming back to the app, in milliseconds. */
export const RESUME_MS = 360;
export const STILL_T = 1.9;
/** A page hidden for at least this long (ms) gets the resume splash when it comes back. */
export const RESUME_AFTER_MS = 1500;

export interface Frame {
  /** Seconds on the loading clock. */
  t: number;
  /** 0..1: how far the mark has formed (a resume starts at 1). */
  form: number;
  /** 0..1: the hand-over to the app. */
  p: number;
  still: boolean;
}

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeOut = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
const easeInOut = (x: number) => { const t = clamp(x); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const TAU = Math.PI * 2;

/** The frame for a boot loop `c` seconds in, resolving from `resolveAt` seconds (Infinity while still loading). */
export function bootFrame(c: number, resolveAt = Infinity): Frame {
  return { t: c, form: clamp(c / 1.0), p: easeInOut(clamp((c - resolveAt) / RESOLVE)), still: false };
}
/** The frame for a resume `ms` milliseconds in: formed already, hand-over over RESUME_MS. */
export function resumeFrame(ms: number): Frame {
  return { t: 4 + ms / 1000, form: 1, p: easeInOut(clamp(ms / RESUME_MS)), still: false };
}
export const stillFrame = (): Frame => ({ t: STILL_T, form: 1, p: 0, still: true });

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TAPE: [number, number][] = [[68, 18], [136, 18], [104, 62], [172, 62]];
const SEG = TAPE.slice(1).map((p, i) => Math.hypot(p[0] - TAPE[i][0], p[1] - TAPE[i][1]));
const LEN = SEG.reduce((a, b) => a + b, 0);

/** The point and direction a fraction u (0..1) along the tape. */
function onTape(u: number): [number, number, number, number] {
  let d = (((u % 1) + 1) % 1) * LEN;
  for (let i = 0; i < SEG.length; i++) {
    if (d <= SEG[i] || i === SEG.length - 1) {
      const a = TAPE[i], b = TAPE[i + 1], k = d / SEG[i];
      return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), (b[0] - a[0]) / SEG[i], (b[1] - a[1]) / SEG[i]];
    }
    d -= SEG[i];
  }
  return [172, 62, 1, 0];
}

const DUST = (() => { const r = rng(0x0620); return Array.from({ length: 640 }, () => ({ u: r(), v: 0.05 + r() * 0.1, s: r() * 2 - 1, a: r(), sx: r() * 2 - 1, sy: r() * 2 - 1, lag: r() * 0.5, off: r() * 6.28 })); })();

/** The mark's scale and centre for a w × h screen. */
export function place(w: number, h: number) {
  return { cx: w / 2, cy: h * 0.45, sc: Math.min((w * 0.68) / 168, (h * 0.3) / 76) };
}

type G = CanvasRenderingContext2D;
function tapePath(g: G) { g.beginPath(); g.moveTo(TAPE[0][0], TAPE[0][1]); for (let i = 1; i < TAPE.length; i++) g.lineTo(TAPE[i][0], TAPE[i][1]); }
function ring(g: G, x: number, r: number, a: number, dash?: number[], off = 0) {
  g.save(); g.setLineDash(dash ?? []); g.lineDashOffset = off; g.lineWidth = 5; g.strokeStyle = ink(a);
  g.beginPath(); g.arc(x, 40, r, 0, TAU); g.stroke(); g.restore();
}
function spokes(g: G, x: number, base: number, rot: number, a: number) {
  g.save(); g.strokeStyle = ink(a); g.lineWidth = 4; g.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const t = ((base + i * 120) * Math.PI) / 180 + rot;
    g.beginPath(); g.moveTo(x + Math.cos(t) * 4.84, 40 + Math.sin(t) * 4.84); g.lineTo(x + Math.cos(t) * 17.6, 40 + Math.sin(t) * 17.6); g.stroke();
  }
  g.restore();
}
function hub(g: G, x: number, a: number) {
  g.fillStyle = GROUND; g.beginPath(); g.arc(x, 40, 5.28, 0, TAU); g.fill();
  g.fillStyle = ink(a); g.beginPath(); g.arc(x, 40, 2.64, 0, TAU); g.fill();
}

/** The solid mark, in mark space (the caller sets the transform), at alpha `a`. */
function solidMark(g: G, a: number, rot: number) {
  if (a <= 0) return;
  ring(g, 68, 22, a); ring(g, 172, 22, a);
  spokes(g, 68, -90, rot, a); spokes(g, 172, -55, -rot * 2.2, a);
  g.fillStyle = ink(a); g.beginPath(); g.arc(68, 40, 17.74, 0, TAU); g.fill(); g.beginPath(); g.arc(172, 40, 17.74 * 0.34, 0, TAU); g.fill();
  hub(g, 68, a); hub(g, 172, a);
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = ink(a); g.lineWidth = 4; tapePath(g); g.stroke(); g.restore();
}

function word(g: G, w: number, h: number, f: Frame, cy: number, sc: number) {
  const open = easeOut(f.form), fs = Math.max(13, Math.min(w, h * 1.4) * 0.15), y = cy + 46 * sc + fs * 0.95, adv = fs * 0.78;
  g.save(); g.font = `600 ${fs}px ui-sans-serif, -apple-system, "SF Pro Display", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  'ozo'.split('').forEach((ch, i) => {
    const z = Math.sin(f.t * 0.8 + i * 1.9) * 0.55 * open + (1 - open) * (1.4 - i * 0.7);
    const lift = easeInOut(clamp(f.p * 1.4 - i * 0.12));
    const s = (1 / (1 - z * 0.25)) * (1 + lift * 0.5), al = clamp(open * 2 - Math.abs(z) * 0.18) * (1 - lift);
    if (al < 0.02) return;
    g.save(); g.translate(w / 2 + (i - 1) * adv, y - lift * fs * 1.6 + z * 2); g.scale(s, s);
    g.shadowColor = ink(0.7); g.shadowBlur = (Math.abs(z) * 7 + lift * 12) * (f.still ? 0 : 1);
    g.fillStyle = ink(al); g.fillText(ch, 0, 0); g.restore();
  });
  g.restore();
}

/** Draw one frame into a w × h (CSS pixel) canvas that is already scaled for the device pixel ratio. */
export function draw(g: G, w: number, h: number, f: Frame) {
  g.clearRect(0, 0, w, h);
  const { cx, cy, sc } = place(w, h);
  const n = Math.round(clamp((w * h) / 90, 200, DUST.length));
  const wob = 1 - easeInOut(f.p), open = easeOut(f.form), flat = easeInOut(f.p), solid = smooth(0.2, 1, f.p) * f.form;
  // three layers (left reel, tape, right reel) drift a little near and far, then come flat on the hand-over
  const lay = (layer: number) => {
    const z = Math.sin(f.t * 0.95 + layer * 2.1) * 0.8 * open * (1 - flat) * (f.still ? 0.6 : 1);
    return { z, s: 1 / (1 - z * 0.28), al: clamp(1 - Math.max(0, -z) * 0.42) };
  };
  g.save(); g.translate(cx, cy); g.scale(sc, sc); g.translate(-120, -40);
  solidMark(g, solid, f.still ? 0.5 : f.t * 0.6);
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = ink(0.1 * (1 - solid)); g.lineWidth = 3; tapePath(g); g.stroke(); g.restore();
  const ra = smooth(0, 0.6, f.form) * (1 - solid);
  if (ra > 0) for (const [x, k, layer] of [[68, 1, 0], [172, 0.34, 2]] as const) {
    const L = lay(layer);
    g.save(); g.translate(120, 40); g.scale(L.s, L.s); g.translate(-120 + (L.z * 7) / sc, -40); g.globalAlpha = L.al;
    ring(g, x, 22, ra * 0.9, [3.2, 3.2], (x === 68 ? -1 : 1) * f.t * (x === 68 ? 14 : 20));
    for (let j = 0; j < 3; j++) { g.strokeStyle = ink(ra * (0.5 - j * 0.12)); g.lineWidth = 1.4; g.beginPath(); g.arc(x, 40, 17.74 * k * (1 - j * 0.28) + 0.01, 0, TAU); g.stroke(); }
    g.fillStyle = ink(ra); g.beginPath(); g.arc(x, 40, 2.64, 0, TAU); g.fill();
    g.restore();
  }
  g.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const d = DUST[i], k = easeOut(clamp(f.form * 1.5 - d.lag));
    const L = lay(d.u < 0.34 ? 0 : d.u < 0.67 ? 1 : 2);
    const [x, y, dx, dy] = onTape(d.u + (f.still ? 0 : f.t) * d.v * (1 + 2.5 * f.p));
    const j = wob * (Math.sin(f.t * 2.2 + d.off) * 1.4 + d.s * 1.1) + d.s * 0.35;
    let px = lerp(120 + (d.sx * (w / 2)) / sc * 0.9, x - dy * j, k), py = lerp(40 + (d.sy * (h / 2)) / sc * 0.9, y + dx * j, k);
    px = 120 + (px - 120) * L.s + (L.z * 7) / sc; py = 40 + (py - 40) * L.s;
    const al = (0.25 + 0.75 * d.a) * k * (1 - solid * 0.85) * L.al;
    if (al < 0.02) continue;
    const tx = dx * 3.2 * (0.4 + 2 * f.p) * k, ty = dy * 3.2 * (0.4 + 2 * f.p) * k;
    g.strokeStyle = ink(al); g.lineWidth = (0.9 + d.a * 0.9) * L.s;
    g.beginPath(); g.moveTo(px, py); g.lineTo(px - tx, py - ty); g.stroke();
  }
  g.restore();
  word(g, w, h, f, cy, sc);
}
