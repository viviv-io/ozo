// Copied from the design-pass tool's halo-swarm pass (~/singularity/viviv/personal/design-pass/passes/halo-swarm/creatures.ts,
// 6 Dec 2026), unchanged below this header. Dependency-free. starfield's sky uses makeGuy and LOOKS[DEFAULT_LOOK] (pixel mana P)
// for the helper that rides along with each attention event. Update by copying the file again.

// The halo swarm's creatures, drawn by code. Every guy is a seed: the seed picks its hue along the holo spectrum,
// its size, its phase and its quirks, so no two in a swarm are alike. No image assets, no model: plain canvas 2D,
// offline. Each look draws one guy at (x, y) with size s (px across), at time t (s), in a mood.

export type Mood = 'rest' | 'fly' | 'carry' | 'plug' | 'celebrate';
export interface Guy { seed: number; hue: number; size: number; phase: number; quirk: number }
export type Draw = (g: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, guy: Guy, mood: Mood, dir: number) => void;

/** Seeded 0..1 (mulberry32), so a swarm is the same every time it is drawn. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function makeGuy(seed: number): Guy {
  const r = rng(seed * 7919 + 17);
  return { seed, hue: r(), size: 0.85 + r() * 0.3, phase: r() * Math.PI * 2, quirk: r() };
}

const STOPS = [[124, 243, 255], [169, 155, 255], [255, 143, 214]] as const;
/** A colour along ecto → violet → pink (u 0..1, wraps), with alpha. */
export function holo(u: number, a = 1): string {
  const v = ((u % 1) + 1) % 1 * 2;
  const i = Math.min(1, Math.floor(v)), f = v - i;
  const A = STOPS[i]!, B = STOPS[i + 1]!;
  const c = A.map((x, k) => Math.round(x + (B[k]! - x) * f));
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
}

const glow = (g: CanvasRenderingContext2D, color: string, blur: number) => { g.shadowColor = color; g.shadowBlur = blur; };
const eyes = (g: CanvasRenderingContext2D, x: number, y: number, gap: number, r: number, t: number, guy: Guy, mood: Mood) => {
  const blink = mood === 'rest' && Math.sin(t * 0.9 + guy.phase * 3) > 0.97;
  const happy = mood === 'celebrate' || mood === 'plug';
  g.shadowBlur = 0;
  g.fillStyle = '#f4fbff';
  g.strokeStyle = '#f4fbff';
  g.lineWidth = Math.max(1, r * 0.7);
  for (const sx of [-1, 1]) {
    const ex = x + sx * gap;
    if (blink) { g.beginPath(); g.moveTo(ex - r, y); g.lineTo(ex + r, y); g.stroke(); }
    else if (happy) { g.beginPath(); g.arc(ex, y + r * 0.4, r, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); }
    else { g.beginPath(); g.arc(ex, y, r, 0, Math.PI * 2); g.fill(); }
  }
};
/** How a mood moves the body: bob at rest, a hop when celebrating, a squash when plugging. */
export function pose(t: number, guy: Guy, mood: Mood, s: number): { dy: number; sx: number; sy: number; tilt: number } {
  const p = t + guy.phase;
  if (mood === 'celebrate') { const h = Math.abs(Math.sin(p * 5)); return { dy: -h * s * 0.6, sx: 1 - h * 0.08, sy: 1 + h * 0.12, tilt: Math.sin(p * 2.5) * 0.3 }; }
  if (mood === 'plug') { const q = Math.max(0, Math.sin(p * 8)); return { dy: q * s * 0.08, sx: 1 + q * 0.12, sy: 1 - q * 0.12, tilt: 0 }; }
  if (mood === 'carry' || mood === 'fly') return { dy: Math.sin(p * 6) * s * 0.06, sx: 1, sy: 1, tilt: 0.25 };
  return { dy: Math.sin(p * 1.8) * s * 0.08, sx: 1, sy: 1, tilt: Math.sin(p * 0.7) * 0.08 };
}
const halo = (g: CanvasRenderingContext2D, x: number, y: number, w: number, color: string, t: number, spin = 1) => {
  g.save();
  glow(g, color, w * 0.6);
  g.strokeStyle = color;
  g.lineWidth = Math.max(1, w * 0.09);
  g.beginPath();
  g.ellipse(x, y, w * 0.5, w * 0.14 * (0.8 + 0.2 * Math.sin(t * 2 * spin)), 0, 0, Math.PI * 2);
  g.stroke();
  g.restore();
};

// ---------------------------------------------------------------- A tesseract sprite
const V4 = Array.from({ length: 16 }, (_, i) => [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1]);
const E4: [number, number][] = [];
for (let i = 0; i < 16; i++) for (let b = 0; b < 4; b++) { const j = i ^ (1 << b); if (i < j) E4.push([i, j]); }
export const tesseract: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy, sx, sy, tilt } = pose(t, guy, mood, s);
  const spin = mood === 'celebrate' ? 2.4 : mood === 'rest' ? 0.5 : 1.2;
  const a = t * spin + guy.phase, b = t * spin * 0.7 + guy.quirk * 3;
  const pts = V4.map(([X, Y, Z, W]) => {
    const x1 = X! * Math.cos(a) - W! * Math.sin(a), w1 = X! * Math.sin(a) + W! * Math.cos(a);
    const y1 = Y! * Math.cos(b) - Z! * Math.sin(b), z1 = Y! * Math.sin(b) + Z! * Math.cos(b);
    const k = 1 / (2.6 - w1), k2 = 1 / (3 - z1 * k);
    return [x1 * k * k2, y1 * k * k2] as const;
  });
  const r = s * 0.95;
  g.save();
  g.translate(x, y + dy); g.rotate(tilt * dir); g.scale(sx, sy);
  halo(g, 0, -s * 0.62, s * 0.7, holo(guy.hue + 0.5, 0.95), t);
  glow(g, holo(guy.hue, 0.9), s * 0.35);
  g.lineWidth = Math.max(0.8, s * 0.045);
  E4.forEach(([i, j], n) => {
    g.strokeStyle = holo(guy.hue + n / 64, 0.85);
    g.beginPath(); g.moveTo(pts[i]![0] * r, pts[i]![1] * r); g.lineTo(pts[j]![0] * r, pts[j]![1] * r); g.stroke();
  });
  eyes(g, 0, s * 0.02, s * 0.12, s * 0.055, t, guy, mood);
  g.restore();
};

// ---------------------------------------------------------------- B prism moth
export const moth: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy, tilt } = pose(t, guy, mood, s);
  const flapRate = mood === 'rest' ? 2 : mood === 'plug' ? 4 : 14;
  const f = Math.sin(t * flapRate + guy.phase);
  g.save();
  g.translate(x, y + dy); g.rotate(tilt * dir * 0.6);
  for (const side of [-1, 1]) for (const [k, w, h, off] of [[0, 0.55, 0.36, -0.05], [1, 0.4, 0.26, 0.22]] as const) {
    g.save();
    g.scale(side, 1);
    g.rotate((-0.35 - k * -0.6) + f * 0.45);
    const grad = g.createLinearGradient(0, 0, s * w, 0);
    grad.addColorStop(0, holo(guy.hue + k * 0.2, 0.75)); grad.addColorStop(1, holo(guy.hue + 0.35 + k * 0.2, 0.12));
    g.fillStyle = grad;
    glow(g, holo(guy.hue + k * 0.2, 0.7), s * 0.25);
    g.beginPath(); g.ellipse(s * w * 0.55, s * off, s * w * 0.55, s * h * 0.5 * (0.6 + 0.4 * Math.abs(f)), 0, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  glow(g, holo(guy.hue + 0.5, 1), s * 0.3);
  g.fillStyle = '#0b0b14'; g.strokeStyle = holo(guy.hue + 0.5, 1); g.lineWidth = Math.max(1, s * 0.05);
  g.beginPath(); g.moveTo(0, -s * 0.28); g.lineTo(s * 0.12, s * 0.3); g.lineTo(-s * 0.12, s * 0.3); g.closePath(); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(-s * 0.04, -s * 0.28); g.quadraticCurveTo(-s * 0.15, -s * 0.5, -s * 0.22, -s * 0.48); g.moveTo(s * 0.04, -s * 0.28); g.quadraticCurveTo(s * 0.15, -s * 0.5, s * 0.22, -s * 0.48); g.stroke();
  halo(g, 0, -s * 0.55, s * 0.32, holo(guy.hue, 0.9), t);
  eyes(g, 0, -s * 0.12, s * 0.045, s * 0.03, t, guy, mood);
  g.restore();
};

// ---------------------------------------------------------------- C light-knot wisp
export const wisp: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy } = pose(t, guy, mood, s);
  const spin = mood === 'celebrate' ? 3 : 1;
  const r = s * 0.13;
  const pq = 2 + Math.round(guy.quirk * 2); // trefoil, cinquefoil...
  g.save();
  g.translate(x, y + dy);
  // tail of fading sparks behind the direction of travel
  for (let i = 1; i < 9; i++) {
    g.fillStyle = holo(guy.hue + i * 0.04, 0.5 * (1 - i / 9));
    g.beginPath(); g.arc(-dir * i * s * 0.11, Math.sin(t * 6 + i) * s * 0.05 + s * 0.1, s * 0.05 * (1 - i / 10), 0, Math.PI * 2); g.fill();
  }
  glow(g, holo(guy.hue, 1), s * 0.4);
  g.lineWidth = Math.max(1, s * 0.06);
  g.lineCap = 'round';
  const N = 90;
  for (let i = 0; i < N; i++) {
    const u0 = (i / N) * Math.PI * 2, u1 = ((i + 1) / N) * Math.PI * 2;
    const P = (u: number) => {
      const q = (pq + 1) / pq;
      const R = Math.cos(q * u + t * spin * 0.6) + 2;
      return [R * Math.cos(u + t * spin * 0.4) * r, R * Math.sin(u + t * spin * 0.4) * r * 0.9] as const;
    };
    const [x0, y0] = P(u0), [x1, y1] = P(u1);
    g.strokeStyle = holo(guy.hue + i / N, 0.9);
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  }
  eyes(g, 0, 0, s * 0.08, s * 0.045, t, guy, mood);
  g.restore();
};

// ---------------------------------------------------------------- D halo ring with an eye
export const ringEye: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy, tilt } = pose(t, guy, mood, s);
  const turn = mood === 'celebrate' ? t * 6 : t * (mood === 'rest' ? 0.8 : 2) + guy.phase;
  g.save();
  g.translate(x, y + dy); g.rotate(tilt * dir);
  const open = Math.abs(Math.cos(turn * 0.5)) * 0.6 + 0.4;
  glow(g, holo(guy.hue, 1), s * 0.45);
  for (let k = 0; k < 2; k++) {
    g.strokeStyle = holo(guy.hue + k * 0.3, 0.95 - k * 0.4);
    g.lineWidth = Math.max(1.2, s * (0.11 - k * 0.05));
    g.beginPath(); g.ellipse(0, 0, s * (0.46 + k * 0.1), s * (0.46 + k * 0.1) * open, Math.sin(turn) * 0.4, 0, Math.PI * 2); g.stroke();
  }
  const blink = mood === 'rest' && Math.sin(t * 0.9 + guy.phase * 3) > 0.96;
  g.shadowBlur = 0;
  g.fillStyle = '#f4fbff';
  g.beginPath(); g.ellipse(0, 0, s * 0.17, blink ? s * 0.02 : s * 0.14, 0, 0, Math.PI * 2); g.fill();
  if (!blink) { g.fillStyle = '#0a0a12'; g.beginPath(); g.arc(dir * s * 0.04, 0, s * 0.07, 0, Math.PI * 2); g.fill(); }
  for (let i = 0; i < 5; i++) {
    const a = turn * 1.3 + (i / 5) * Math.PI * 2;
    g.fillStyle = holo(guy.hue + i / 5, 0.9);
    g.beginPath(); g.arc(Math.cos(a) * s * 0.66, Math.sin(a) * s * 0.66 * open, s * 0.035, 0, Math.PI * 2); g.fill();
  }
  g.restore();
};

// ---------------------------------------------------------------- E glitch imp
function impShape(seed: number): boolean[][] {
  const r = rng(seed * 131 + 7);
  const rows = Array.from({ length: 7 }, (_, y) => {
    const half = Array.from({ length: 4 }, (_, x) => (y === 0 || y === 6 ? x > 1 && r() > 0.4 : r() > 0.35 || x === 3));
    return [...half, ...half.slice(0, 3).reverse()];
  });
  rows[3]![2] = false; rows[3]![4] = false; // eye holes
  return rows;
}
const impCache = new Map<number, boolean[][]>();
export const imp: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy } = pose(t, guy, mood, s);
  const shape = impCache.get(guy.seed) ?? impShape(guy.seed);
  impCache.set(guy.seed, shape);
  const px = s / 7;
  const glitch = (mood === 'celebrate' || Math.sin(t * 3 + guy.phase * 5) > 0.9) ? Math.round(Math.sin(t * 40) * 2) : 0;
  g.save();
  g.translate(x - s / 2, y - s / 2 + dy);
  g.globalCompositeOperation = 'lighter';
  const layers: [string, number][] = [['rgba(124,243,255,0.5)', -1 - glitch], ['rgba(255,143,214,0.5)', 1 + glitch], [holo(guy.hue, 0.35), 0]];
  for (const [c, off] of layers) {
    g.fillStyle = c;
    shape.forEach((row, yy) => row.forEach((on, xx) => {
      if (!on) return;
      const shear = yy === Math.floor((t * 7) % 7) ? glitch * 2 : 0;
      g.fillRect(xx * px + off + shear, yy * px, px - 0.4, px - 0.4);
    }));
  }
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = 'rgba(0,0,0,0.35)';
  for (let yy = 0; yy < s; yy += 2) g.fillRect(0, yy, s, 0.8);
  // eyes in the holes
  g.fillStyle = mood === 'celebrate' ? '#ff8fd6' : '#f4fbff';
  g.fillRect(2 * px + px * 0.25, 3 * px + px * 0.25, px * 0.5, px * 0.5);
  g.fillRect(4 * px + px * 0.25, 3 * px + px * 0.25, px * 0.5, px * 0.5);
  // pixel halo
  g.fillStyle = holo(guy.hue + 0.5, 0.9);
  for (let i = 0; i < 5; i++) g.fillRect(s / 2 + (i - 2) * px * 0.8 - px * 0.3, -px * 1.4 + (i === 0 || i === 4 ? px * 0.4 : 0) + dir * 0, px * 0.6, px * 0.4);
  g.restore();
};

// ---------------------------------------------------------------- F particle choir
export const choir: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy } = pose(t, guy, mood, s);
  const n = 16 + Math.round(guy.quirk * 8);
  const sing = mood === 'celebrate' ? Math.abs(Math.sin(t * 7)) : mood === 'plug' ? 0.6 : 0.15 + 0.15 * Math.sin(t * 2 + guy.phase);
  g.save();
  g.translate(x, y + dy);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + t * (0.6 + (i % 3) * 0.2) * (i % 2 ? 1 : -1);
    const rr = s * (0.34 + 0.1 * Math.sin(t * 2 + i));
    glow(g, holo(guy.hue + i / n, 1), s * 0.15);
    g.fillStyle = holo(guy.hue + i / n, 0.9);
    g.beginPath(); g.arc(Math.cos(a) * rr, Math.sin(a) * rr * 0.92, s * 0.04, 0, Math.PI * 2); g.fill();
  }
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(169,155,255,0.12)';
  g.beginPath(); g.arc(0, 0, s * 0.3, 0, Math.PI * 2); g.fill();
  eyes(g, dir * s * 0.03, -s * 0.07, s * 0.09, s * 0.045, t, guy, mood);
  g.fillStyle = '#f4fbff';
  g.beginPath(); g.ellipse(dir * s * 0.03, s * 0.1, s * 0.06, s * 0.015 + sing * s * 0.07, 0, 0, Math.PI * 2); g.fill();
  halo(g, 0, -s * 0.52, s * 0.42, holo(guy.hue + 0.3, 0.9), t);
  g.restore();
};

// ---------------------------------------------------------------- G orbital atom
export const atom: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy, sx, sy } = pose(t, guy, mood, s);
  const speed = mood === 'celebrate' ? 6 : mood === 'rest' ? 1.2 : 3;
  g.save();
  g.translate(x, y + dy); g.scale(sx, sy);
  for (let k = 0; k < 3; k++) {
    const rot = (k / 3) * Math.PI + guy.quirk;
    g.save(); g.rotate(rot);
    glow(g, holo(guy.hue + k / 3, 1), s * 0.2);
    g.strokeStyle = holo(guy.hue + k / 3, 0.55); g.lineWidth = Math.max(0.7, s * 0.03);
    g.beginPath(); g.ellipse(0, 0, s * 0.48, s * 0.17, 0, 0, Math.PI * 2); g.stroke();
    const a = t * speed * (1 + k * 0.25) + guy.phase + k;
    g.fillStyle = holo(guy.hue + k / 3, 1);
    g.beginPath(); g.arc(Math.cos(a) * s * 0.48, Math.sin(a) * s * 0.17, s * 0.05, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, s * 0.2);
  grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.5, holo(guy.hue + 0.5, 1)); grad.addColorStop(1, holo(guy.hue + 0.5, 0));
  glow(g, holo(guy.hue + 0.5, 1), s * 0.5);
  g.fillStyle = grad;
  g.beginPath(); g.arc(0, 0, s * 0.2, 0, Math.PI * 2); g.fill();
  eyes(g, dir * s * 0.02, -s * 0.01, s * 0.06, s * 0.03, t, { ...guy }, mood);
  g.restore();
};

// ---------------------------------------------------------------- H halo jelly
export const jelly: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy, tilt } = pose(t, guy, mood, s);
  const pulse = Math.sin(t * (mood === 'rest' ? 2 : 5) + guy.phase);
  g.save();
  g.translate(x, y + dy); g.rotate(tilt * dir * 0.5);
  const w = s * (0.42 + pulse * 0.04), h = s * (0.32 - pulse * 0.03);
  g.lineWidth = Math.max(0.8, s * 0.03); g.lineCap = 'round';
  for (let i = 0; i < 5; i++) {
    const x0 = -w * 0.7 + (i / 4) * w * 1.4;
    g.strokeStyle = holo(guy.hue + i / 10, 0.7);
    g.beginPath(); g.moveTo(x0, 0);
    for (let k = 1; k <= 6; k++) g.lineTo(x0 + Math.sin(t * 4 + i + k * 0.9) * s * 0.05 - dir * k * s * 0.015, k * s * 0.07);
    g.stroke();
  }
  const grad = g.createLinearGradient(-w, -h, w, 0);
  grad.addColorStop(0, holo(guy.hue, 0.85)); grad.addColorStop(1, holo(guy.hue + 0.45, 0.6));
  glow(g, holo(guy.hue, 1), s * 0.35);
  g.fillStyle = grad;
  g.beginPath(); g.ellipse(0, 0, w, h, 0, Math.PI, 0); g.closePath(); g.fill();
  halo(g, 0, -h - s * 0.14, s * 0.5, holo(guy.hue + 0.6, 0.95), t);
  eyes(g, 0, -h * 0.42, s * 0.1, s * 0.04, t, guy, mood);
  g.restore();
};


// ---------------------------------------------------------------- I little glowing discs
export const disc: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy, sx, sy } = pose(t, guy, mood, s);
  const lean = mood === 'carry' || mood === 'fly' ? dir * s * 0.08 : 0;
  const blink = mood === 'carry' ? (Math.sin(t * 9 + guy.phase) > 0.6 ? 1 : 0.55) : 1;
  g.save();
  g.translate(x + lean, y + dy); g.scale(sx, sy);
  const r = s * 0.24;
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, r * 2.2);
  grad.addColorStop(0, holo(guy.hue, 0.95 * blink)); grad.addColorStop(0.45, holo(guy.hue, 0.5 * blink)); grad.addColorStop(1, holo(guy.hue, 0));
  g.fillStyle = grad;
  g.beginPath(); g.arc(0, 0, r * 2.2, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#f4fbff';
  g.beginPath(); g.arc(0, 0, r * 0.55, 0, Math.PI * 2); g.fill();
  g.strokeStyle = holo(guy.hue + 0.4, mood === 'celebrate' ? 1 : 0.75);
  g.lineWidth = Math.max(0.8, s * 0.035);
  g.beginPath(); g.ellipse(-lean * 0.5, -r * 1.7, r * 1.1, r * 0.32, 0, 0, Math.PI * 2); g.stroke();
  g.restore();
};

// ---------------------------------------------------------------- J plain dots
export const dot: Draw = (g, x, y, s, t, guy, mood) => {
  const { dy } = pose(t, guy, mood, s);
  const rate = mood === 'celebrate' ? 8 : mood === 'rest' ? 1.6 : 4;
  const p = 0.75 + 0.25 * Math.sin(t * rate + guy.phase);
  g.save();
  g.fillStyle = holo(guy.hue, 1);
  g.shadowColor = holo(guy.hue, 1); g.shadowBlur = s * 0.25 * p;
  g.beginPath(); g.arc(x, y + dy, s * 0.2 * p, 0, Math.PI * 2); g.fill();
  g.restore();
};

// ---------------------------------------------------------------- K light points, fireflies
export const firefly: Draw = (g, x, y, s, t, guy, mood, dir) => {
  const { dy } = pose(t, guy, mood, s);
  const flicker = 0.6 + 0.4 * Math.abs(Math.sin(t * (mood === 'celebrate' ? 11 : 3) + guy.phase * 4));
  const moving = mood === 'carry' || mood === 'fly';
  const n = moving ? 7 : 3;
  g.save();
  for (let i = n; i >= 0; i--) {
    const a = 1 - i / (n + 1);
    const tx = x - dir * i * s * 0.09, ty = y + dy + Math.sin(t * 5 + i * 0.8) * s * 0.03 * i;
    g.fillStyle = holo(guy.hue + i * 0.03, a * flicker);
    const px = Math.max(1, s * 0.07 * (i === 0 ? 1.6 : 1));
    g.fillRect(tx - px / 2, ty - px / 2, px, px);
  }
  g.fillStyle = '#ffffff';
  g.shadowColor = holo(guy.hue, 1); g.shadowBlur = s * 0.3 * flicker;
  g.fillRect(x - 1, y + dy - 1, 2, 2);
  g.restore();
};

// ---------------------------------------------------------------- the "thinking" family (L to O)
// Small indicators that breathe while idle and quicken while working, each guy out of phase so a swarm ripples.
// Original shapes and motion in the viviv spectrum.
const tempo = (mood: Mood) => (mood === 'celebrate' ? 3.2 : mood === 'rest' ? 0.55 : 1.8);
const breath = (t: number, guy: Guy, mood: Mood) => 0.5 + 0.5 * Math.sin(t * tempo(mood) * Math.PI * 2 + guy.phase);
function star(g: CanvasRenderingContext2D, r: number, inner: number, points = 4) {
  g.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 ? inner : r;
    if (i) g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  g.closePath();
}

/** L: dot → ring → soft sparkle → dot, one slow cycle at rest, quick while working. */
export const morph: Draw = (g, x, y, s, t, guy, mood) => {
  const { dy } = pose(t, guy, mood, s);
  const cyc = ((t * tempo(mood) * 0.5 + guy.phase / (Math.PI * 2)) % 1 + 1) % 1; // 0..1 through the three shapes
  const seg = cyc * 3, k = seg % 1, w = k * k * (3 - 2 * k);
  const r = s * 0.2;
  const col = holo(guy.hue + cyc * 0.3, 1);
  g.save(); g.translate(x, y + dy);
  g.shadowColor = col; g.shadowBlur = s * 0.3;
  const dotA = seg < 1 ? 1 - w : seg >= 2 ? w : 0;
  const ringA = seg < 1 ? w : seg < 2 ? 1 - w : 0;
  const starA = seg >= 1 && seg < 2 ? w : seg >= 2 ? 1 - w : 0;
  if (dotA > 0.01) { g.globalAlpha = dotA; g.fillStyle = col; g.beginPath(); g.arc(0, 0, r * (0.7 + 0.3 * dotA), 0, Math.PI * 2); g.fill(); }
  if (ringA > 0.01) { g.globalAlpha = ringA; g.strokeStyle = col; g.lineWidth = Math.max(1, s * 0.06); g.beginPath(); g.arc(0, 0, r * (0.9 + 0.4 * ringA), 0, Math.PI * 2); g.stroke(); }
  if (starA > 0.01) { g.globalAlpha = starA; g.fillStyle = col; g.save(); g.rotate(cyc * Math.PI); star(g, r * 1.5, r * 0.35); g.fill(); g.restore(); }
  g.restore();
};

/** M: a soft disc with a band of light sweeping across it, faster while working. */
export const shimmer: Draw = (g, x, y, s, t, guy, mood) => {
  const { dy } = pose(t, guy, mood, s);
  const b = breath(t, guy, mood);
  const r = s * (0.19 + 0.03 * b);
  g.save(); g.translate(x, y + dy);
  g.shadowColor = holo(guy.hue, 1); g.shadowBlur = s * (0.15 + 0.2 * b);
  g.fillStyle = holo(guy.hue, 0.85);
  g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
  g.shadowBlur = 0;
  g.save(); g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.clip();
  const sweep = ((t * tempo(mood) * 0.8 + guy.phase / 6) % 1) * 4 - 2; // -2..2 radii
  const lg = g.createLinearGradient((sweep - 0.6) * r, -r, (sweep + 0.6) * r, r);
  lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.5, 'rgba(255,255,255,0.85)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = lg; g.fillRect(-r, -r, r * 2, r * 2);
  g.restore();
  g.strokeStyle = holo(guy.hue + 0.45, 0.5 + 0.4 * b); g.lineWidth = Math.max(0.7, s * 0.025);
  g.beginPath(); g.arc(0, 0, r * (1.45 + 0.25 * b), 0, Math.PI * 2); g.stroke();
  g.restore();
};

/** N: two motes circling each other that draw together into one and part again, like a held breath. */
export const twin: Draw = (g, x, y, s, t, guy, mood) => {
  const { dy } = pose(t, guy, mood, s);
  const b = breath(t, guy, mood);
  const a = t * tempo(mood) * Math.PI * 2 * 0.7 + guy.phase;
  const d = s * 0.2 * (0.15 + 0.85 * b);
  g.save(); g.translate(x, y + dy);
  for (const [k, u] of [[0, 0], [1, 0.5]] as const) {
    const ax = Math.cos(a + k * Math.PI) * d, ay = Math.sin(a + k * Math.PI) * d * 0.7;
    const c = holo(guy.hue + u, 1);
    g.shadowColor = c; g.shadowBlur = s * 0.25; g.fillStyle = c;
    g.beginPath(); g.arc(ax, ay, s * (0.08 + 0.05 * (1 - b)), 0, Math.PI * 2); g.fill();
  }
  g.restore();
};

/** O: three soft petals that open into a bloom and fold back to a seed, turning slowly. */
export const bloom: Draw = (g, x, y, s, t, guy, mood) => {
  const { dy } = pose(t, guy, mood, s);
  const b = breath(t, guy, mood);
  g.save(); g.translate(x, y + dy); g.rotate(t * tempo(mood) * 0.6 + guy.phase);
  for (let i = 0; i < 3; i++) {
    g.save(); g.rotate((i / 3) * Math.PI * 2);
    const c = holo(guy.hue + i / 3, 0.75);
    g.shadowColor = c; g.shadowBlur = s * 0.2; g.fillStyle = c;
    g.beginPath(); g.ellipse(0, -s * 0.14 * b, s * 0.07, s * (0.07 + 0.11 * b), 0, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  g.fillStyle = '#f4fbff'; g.shadowBlur = 0;
  g.beginPath(); g.arc(0, 0, s * 0.05, 0, Math.PI * 2); g.fill();
  g.restore();
};

// ---------------------------------------------------------------- pixel mana (P to S, P is the default)
// A guy is a small cluster of glowing square pixels that breathe and orbit at rest; while working they meld into one
// block, stretch toward where the cable goes, then pop back into dots. Snapped to the pixel grid so they stay crisp
// at 20 px, with a soft bloom. Colours run along the holo spectrum and shift as they meld.
function pixelMana(count: number, snap: boolean, speed: number): Draw {
  return (g, x, y, s, t, guy, mood, dir) => {
    const { dy } = pose(t, guy, mood, s);
    const px = Math.max(2, Math.round(s * 0.14));
    const sn = (v: number) => (snap ? Math.round(v) : v);
    const tp = (mood === 'rest' ? 0.35 : mood === 'celebrate' ? 1.6 : 1) * speed;
    const ph = t * tp + guy.phase / (Math.PI * 2);
    // meld 0 (apart) .. 1 (one block); working: a cycle that melds, holds stretched, then pops
    let meld: number, stretch = 0;
    if (mood === 'rest') meld = 0.15 + 0.15 * (0.5 + 0.5 * Math.sin(ph * Math.PI * 2));
    else if (mood === 'celebrate') meld = 0;
    else {
      const c = ((ph % 1) + 1) % 1;
      meld = c < 0.45 ? c / 0.45 : c < 0.8 ? 1 : 1 - (c - 0.8) / 0.2;
      stretch = c > 0.45 && c < 0.8 ? Math.sin(((c - 0.45) / 0.35) * Math.PI) : 0;
    }
    const spread = mood === 'celebrate' ? s * (0.35 + 0.15 * Math.abs(Math.sin(ph * 6))) : s * 0.26 * (1 - meld);
    const spin = ph * Math.PI * 2 * (mood === 'celebrate' ? 1.5 : 0.5);
    const side = Math.ceil(Math.sqrt(count));
    g.save();
    g.translate(sn(x), sn(y + dy));
    for (let i = 0; i < count; i++) {
      const a = spin + (i / count) * Math.PI * 2;
      // apart: around a ring; melded: packed into a block (grid cell), stretched along dir
      const gx = ((i % side) - (side - 1) / 2) * px, gy = (Math.floor(i / side) - (Math.ceil(count / side) - 1) / 2) * px;
      const ox = Math.cos(a) * spread * (count === 1 ? 0 : 1), oy = Math.sin(a) * spread * 0.85;
      const bx = gx * (1 + stretch * 1.2) + dir * stretch * s * 0.18;
      const X = ox * (1 - meld) + bx * meld, Y = oy * (1 - meld) + gy * meld;
      const grow = 1 + meld * 0.25 + (mood === 'plug' ? 0.2 * Math.abs(Math.sin(ph * 12)) : 0);
      const size = Math.max(2, sn(px * grow));
      const c = holo(guy.hue + (i / count) * 0.45 * (1 - meld) + meld * 0.25 + t * 0.03, 1);
      g.shadowColor = c; g.shadowBlur = px * (1.2 + meld * 1.5);
      g.fillStyle = c;
      g.fillRect(sn(X - size / 2), sn(Y - size / 2), size, size);
    }
    // a bright core pixel once melded
    if (meld > 0.7) { g.shadowBlur = 0; g.fillStyle = `rgba(255,255,255,${(meld - 0.7) * 2.5})`; const q = Math.max(1, sn(px * 0.5)); g.fillRect(sn(dir * stretch * s * 0.18 - q / 2), -q / 2, q, q); }
    g.restore();
  };
}
export const manaP = pixelMana(4, true, 1);
export const manaQ = pixelMana(2, true, 0.7);
export const manaR = pixelMana(6, true, 1.6);
export const manaS = pixelMana(4, false, 1);

export const LOOKS: Record<string, Draw> = { A: tesseract, B: moth, C: wisp, D: ringEye, E: imp, F: choir, G: atom, H: jelly, I: disc, J: dot, K: firefly, L: morph, M: shimmer, N: twin, O: bloom, P: manaP, Q: manaQ, R: manaR, S: manaS };

/** The looks the Playground ships (the owner's pick, 6 Dec 2026: "honestly just go with p r k"): pixel mana P by
 *  default, then R (six squares, quicker) and K (firefly). The rest stay in this pass as the record. */
export const SHIPPED = ['P', 'R', 'K'] as const;
export const DEFAULT_LOOK = 'P';
