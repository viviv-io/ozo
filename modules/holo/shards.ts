// Holo shards: the simulation behind the dichroic shards (new in Holo). Two engines with the same maths:
// WebAssembly (wasm/shards.ts, compiled by AssemblyScript to public/holo-shards.wasm) and this TypeScript twin.
// Both write OUT floats per shard (x, y, angle, size, heat, tilt) that the renderer uploads as instance data.

export const OUT = 6;
const STATE = 16;

export interface ShardSim {
  readonly kind: 'wasm' | 'js';
  readonly count: number;
  /** The instance data, OUT floats per shard. For WASM this is a view on its memory, read without a copy. */
  out(): Float32Array;
  step(dt: number, t: number, order: number, energy: number, onset: number, px: number, py: number, lean: number,
       rx: number, ry: number, rage: number, reaction: number, drift: number, bass: number): void;
}

export class JsShards implements ShardSim {
  readonly kind = 'js' as const;
  private s: Float32Array; private o: Float32Array; private rng: number;
  constructor(readonly count: number, seed: number, aspect: number) {
    this.s = new Float32Array(count * STATE); this.o = new Float32Array(count * OUT); this.rng = seed | 1;
    const s = this.s;
    let placed = 0, ring = 0;
    while (placed < count) {
      const r = 0.22 + ring * 0.055;
      const c2 = Math.max(8, Math.floor((2 * Math.PI * r) / 0.05));
      for (let j = 0; j < c2 && placed < count; j++) {
        const th = (j / c2) * 2 * Math.PI + ring * 0.21, i = placed++;
        s[i * STATE + 8] = Math.cos(th) * r; s[i * STATE + 9] = Math.sin(th) * r; s[i * STATE + 10] = th + 0.785; s[i * STATE + 14] = 0.75 + r * 0.9;
      }
      ring++;
    }
    for (let i = 0; i < count; i++) {
      const b = i * STATE;
      s[b + 6] = (this.rand() * 2 - 1) * aspect * 1.05; s[b + 7] = (this.rand() * 2 - 1) * 1.05;
      s[b] = s[b + 8] * 0.2; s[b + 1] = s[b + 9] * 0.2; s[b + 4] = this.rand() * 6.283; s[b + 11] = this.rand(); s[b + 13] = this.rand() * 100;
    }
  }
  private rand() { let r = this.rng; r ^= r << 13; r >>>= 0; r ^= r >>> 17; r ^= r << 5; r >>>= 0; this.rng = r; return (r & 0xffffff) / 16777216; }
  out() { return this.o; }
  step(dt: number, t: number, order: number, energy: number, onset: number, px: number, py: number, lean: number,
       rx: number, ry: number, rage: number, reaction: number, drift: number, bass: number) {
    const s = this.s, o = this.o, k = 5.5, damp = Math.exp(-dt * 3.2), ringR = rage * 1.4, breathe = 1 + bass * 0.08 * reaction;
    const spin = t * 0.03 * drift, cs = Math.cos(spin), sn = Math.sin(spin), wob = t * 0.07 * drift;
    for (let i = 0; i < this.count; i++) {
      const b = i * STATE, seed = s[b + 13];
      let x = s[b], y = s[b + 1], vx = s[b + 2], vy = s[b + 3], ang = s[b + 4], va = s[b + 5];
      const hx = s[b + 6] + Math.sin(wob + seed) * 0.08 * drift, hy = s[b + 7] + Math.cos(wob * 1.3 + seed * 1.7) * 0.06 * drift;
      const qx = s[b + 8], qy = s[b + 9];
      const rosx = (qx * cs - qy * sn) * breathe, rosy = (qx * sn + qy * cs) * breathe;
      const tx = hx + (rosx - hx) * order, ty = hy + (rosy - hy) * order;
      vx += (tx - x) * k * dt; vy += (ty - y) * k * dt;
      if (lean > 0) {
        const dx = px - x, dy = py - y, pull = lean * 0.9 * Math.exp(-(dx * dx + dy * dy) * 6);
        vx += dx * pull * dt * 6; vy += dy * pull * dt * 6; va += (dx * 0.6 - dy * 0.4) * pull * dt * 4;
      }
      if (onset > 0.02) {
        const len = Math.sqrt(x * x + y * y) + 0.05, kick = onset * reaction * (0.35 + this.rand() * 0.9);
        vx += (x / len) * kick; vy += (y / len) * kick; va += (this.rand() - 0.5) * 14 * onset * reaction;
        s[b + 12] = Math.min(1.5, s[b + 12] + onset * (0.4 + this.rand() * 0.8));
      }
      if (rage >= 0 && rage < 1.6) {
        const dx = x - rx, dy = y - ry, d = Math.sqrt(dx * dx + dy * dy) + 1e-4;
        const band = Math.exp(-(d - ringR) * (d - ringR) * 90) * (1 - rage / 1.6);
        vx += (dx / d) * band * 30 * dt; vy += (dy / d) * band * 30 * dt; va += band * 6 * dt;
      }
      vx *= damp; vy *= damp; x += vx * dt; y += vy * dt;
      let da = s[b + 10] + spin - ang; da -= Math.round(da / (2 * Math.PI)) * 2 * Math.PI;
      va += da * order * 6 * dt + Math.sin(t * 0.21 + seed) * 0.15 * drift * dt;
      va *= Math.exp(-dt * 2.2); ang += va * dt;
      const heat = s[b + 12] * Math.exp(-dt * 1.6);
      s[b] = x; s[b + 1] = y; s[b + 2] = vx; s[b + 3] = vy; s[b + 4] = ang; s[b + 5] = va; s[b + 12] = heat;
      const ob = i * OUT;
      o[ob] = x; o[ob + 1] = y; o[ob + 2] = ang;
      o[ob + 3] = s[b + 14] * (0.55 + 0.45 * order) + (1 - order) * (0.6 + 0.5 * Math.sin(seed));
      o[ob + 4] = heat + energy * 0.3; o[ob + 5] = s[b + 11] + Math.sqrt(vx * vx + vy * vy) * 0.3;
    }
  }
}

interface WasmExports { memory: WebAssembly.Memory; init(n: number, seed: number, aspect: number): number; step(...a: number[]): void }
let module: Promise<WebAssembly.Module> | null = null;

export async function wasmShards(count: number, seed: number, aspect: number, url = '/holo-shards.wasm'): Promise<ShardSim> {
  module ??= fetch(url).then((r) => { if (!r.ok) throw new Error('holo-shards.wasm missing'); return r.arrayBuffer(); }).then((b) => WebAssembly.compile(b));
  const inst = await WebAssembly.instantiate(await module, { env: { abort: () => { throw new Error('holo wasm abort'); }, seed: () => seed } });
  const ex = inst.exports as unknown as WasmExports;
  const ptr = ex.init(count, seed, aspect);
  let view = new Float32Array(ex.memory.buffer, ptr, count * OUT);
  return {
    kind: 'wasm', count,
    out() { if (view.buffer !== ex.memory.buffer) view = new Float32Array(ex.memory.buffer, ptr, count * OUT); return view; },
    step: (...a: number[]) => ex.step(...a),
  };
}
