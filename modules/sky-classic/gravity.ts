// starfield sky: the gravity sim, ported from the native shell's GravitySim (viviv-io/starfield app/CommandStation/Look.swift).
// A few iris bodies orbit, drag makes them spiral in, they meld with a flare, quasars come and go, and after a merge a
// new pair forms, so the cycle never ends. Space: the view's shorter side is 1, centre at 0. Pure (random is injected).

export interface GravityLook { bodies: number; gravity: number; mergeRate: number; quasars: number }
interface Body { px: number; py: number; vx: number; vy: number; m: number; alpha: number; fading: boolean; qt: number; qa: number }

export const MAX_BODIES = 4;
/** Packed for the shader: [count, flare x, flare y, flare amount, then per body x, y, radius, alpha, quasar, jet angle]. */
export const PACK_SIZE = 4 + 6 * MAX_BODIES;
const radius = (m: number) => 0.05 * Math.sqrt(m);

export class GravitySim {
  private bodies: Body[] = [];
  private flare = { x: 0, y: 0, a: 0 };
  private last: number | null = null;
  private nextPair = 0;
  private clock = 0;
  readonly out = new Float32Array(PACK_SIZE);
  constructor(private rand: () => number = Math.random) {}

  /** Advance to time t (seconds on the sky's own clock) and return the packed state. */
  step(t: number, look: GravityLook): Float32Array {
    const dt = Math.min(0.1, Math.max(0, t - (this.last ?? t)));
    this.last = t;
    const n = Math.max(1, Math.ceil(dt / 0.02));
    for (let i = 0; i < n; i++) this.advance(dt / n, look);
    return this.pack();
  }
  /** Live bodies (not fading). */
  get alive(): number { return this.bodies.filter((b) => !b.fading).length; }

  private spawn(look: GravityLook) {
    const r = this.rand;
    const k = Math.min(3, Math.max(1, Math.round(look.bodies)));
    const g = 0.02 * look.gravity;
    const cx = (r() - 0.5) * 0.24, cy = (r() - 0.5) * 0.16;
    const a = r() * Math.PI * 2;
    const ex = Math.cos(a), ey = Math.sin(a), qx = -Math.sin(a), qy = Math.cos(a);
    const mk = (px: number, py: number, vx: number, vy: number, m: number): Body => ({ px, py, vx, vy, m, alpha: 0, fading: false, qt: 0, qa: 0 });
    if (k === 1) { this.bodies.push(mk(cx, cy, 0, 0, 1.4)); return; }
    const d = 0.22, v = Math.sqrt(g * d) / (2 * d);
    this.bodies.push(mk(cx + ex * d, cy + ey * d, qx * v, qy * v, 1));
    this.bodies.push(mk(cx - ex * d, cy - ey * d, -qx * v, -qy * v, 1));
    if (k === 3) {
      const R = 0.46, w = Math.sqrt(g * 2.6 / R) * 0.9;
      this.bodies.push(mk(cx + qx * R, cy + qy * R, -ex * w, -ey * w, 0.6));
    }
  }

  private advance(dt: number, look: GravityLook) {
    this.clock += dt;
    const alive = this.alive;
    if (alive === 0 || (alive === 1 && look.bodies >= 1.5 && this.clock >= this.nextPair)) {
      for (const b of this.bodies) b.fading = true;
      this.spawn(look);
    }
    const g = 0.02 * look.gravity, B = this.bodies;
    const ax = new Array<number>(B.length).fill(0), ay = new Array<number>(B.length).fill(0);
    for (let i = 0; i < B.length; i++) {
      ax[i] -= B[i]!.px * 0.015; ay[i] -= B[i]!.py * 0.015; // a soft pull to the middle keeps them on screen
      for (let j = 0; j < B.length; j++) {
        if (j === i) continue;
        const dx = B[j]!.px - B[i]!.px, dy = B[j]!.py - B[i]!.py;
        const r2 = dx * dx + dy * dy + 0.002, f = g * B[j]!.m / (r2 * Math.sqrt(r2));
        ax[i] += dx * f; ay[i] += dy * f;
      }
    }
    const drag = 1 - Math.min(0.5, look.mergeRate * 0.05 * dt);
    B.forEach((b, i) => {
      b.vx = (b.vx + ax[i]! * dt) * drag; b.vy = (b.vy + ay[i]! * dt) * drag;
      b.px += b.vx * dt; b.py += b.vy * dt;
      b.alpha = b.fading ? b.alpha - dt * 0.15 : Math.min(1, b.alpha + dt * 0.25);
      if (b.qt > 0) b.qt -= dt;
      else if (this.rand() < look.quasars * 0.04 * dt) { b.qt = 6; b.qa = this.rand() * Math.PI; }
    });
    this.bodies = B.filter((b) => !(b.fading && b.alpha <= 0));
    // Meld: two bodies that touch become one, momentum kept, with a soft flare where they met.
    const L = this.bodies;
    for (let i = 0; i < L.length; i++) {
      for (let j = i + 1; j < L.length;) {
        const a = L[i]!, b = L[j]!;
        const d = Math.hypot(a.px - b.px, a.py - b.py);
        if (!a.fading && !b.fading && d < 0.55 * (radius(a.m) + radius(b.m))) {
          const m = a.m + b.m;
          L[i] = { px: (a.px * a.m + b.px * b.m) / m, py: (a.py * a.m + b.py * b.m) / m, vx: (a.vx * a.m + b.vx * b.m) / m, vy: (a.vy * a.m + b.vy * b.m) / m, m, alpha: Math.max(a.alpha, b.alpha), fading: false, qt: Math.max(a.qt, b.qt), qa: a.qa };
          L.splice(j, 1);
          this.flare = { x: L[i]!.px, y: L[i]!.py, a: 1 };
          if (this.alive === 1) this.nextPair = this.clock + 14 / Math.max(0.25, look.mergeRate);
        } else j++;
      }
    }
    this.flare.a *= Math.exp(-dt * 0.7);
  }

  private pack(): Float32Array {
    const o = this.out; o.fill(0);
    const B = this.bodies.slice(0, MAX_BODIES);
    o[0] = B.length; o[1] = this.flare.x; o[2] = this.flare.y; o[3] = this.flare.a;
    B.forEach((b, i) => {
      const k = 4 + i * 6;
      o[k] = b.px; o[k + 1] = b.py; o[k + 2] = radius(b.m); o[k + 3] = b.alpha;
      o[k + 4] = b.qt > 0 ? Math.sin(Math.PI * (1 - b.qt / 6)) : 0; o[k + 5] = b.qa;
    });
    return o;
  }
}
