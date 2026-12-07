// Holo shard simulation, AssemblyScript -> WebAssembly (build: bun run wasm). New in Holo, not from iris.
// The same maths as ../shards.ts (the TypeScript twin, used when WASM is off). Keep the two in step.
//
// Memory: STATE floats per shard (simulation) and OUT floats per shard (what the GL instance buffer reads).
// Coordinates: x in -aspect..aspect, y in -1..1, centre 0,0.

const STATE: i32 = 16; // x y vx vy ang va hx hy rx ry rang tilt heat seed size spare
const OUT: i32 = 6;    // x y ang size heat tilt

let n: i32 = 0;
let state: usize = 0;
let out: usize = 0;
let aspect: f32 = 1.6;

@inline function sget(i: i32, k: i32): f32 { return load<f32>(state + (<usize>(i * STATE + k) << 2)); }
@inline function sset(i: i32, k: i32, v: f32): void { store<f32>(state + (<usize>(i * STATE + k) << 2), v); }
@inline function oset(i: i32, k: i32, v: f32): void { store<f32>(out + (<usize>(i * OUT + k) << 2), v); }

let rng: u32 = 1;
function rand(): f32 { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return <f32>(rng & 0xffffff) / <f32>16777216.0; }

/** Lay out `count` shards: a scattered home over the whole field and a place in the rosette. Returns the OUT pointer. */
export function init(count: i32, seed: u32, asp: f32): usize {
  n = count; aspect = asp; rng = seed | 1;
  state = heap.alloc(<usize>(n * STATE) << 2);
  out = heap.alloc(<usize>(n * OUT) << 2);
  // rosette: rings that grow outward, each turned a little (a spiral), empty centre
  let placed = 0; let ring = 0;
  const r0: f32 = 0.22;
  while (placed < n) {
    const r: f32 = r0 + <f32>ring * 0.055;
    let count2 = <i32>(Mathf.floor(<f32>(2.0 * Mathf.PI) * r / 0.05));
    if (count2 < 8) count2 = 8;
    for (let j = 0; j < count2 && placed < n; j++) {
      const th: f32 = <f32>j / <f32>count2 * <f32>(2.0 * Mathf.PI) + <f32>ring * 0.21;
      const i = placed++;
      sset(i, 8, Mathf.cos(th) * r);
      sset(i, 9, Mathf.sin(th) * r);
      sset(i, 10, th + <f32>0.785);
      sset(i, 14, <f32>0.75 + r * 0.9);
    }
    ring++;
  }
  for (let i = 0; i < n; i++) {
    const hx: f32 = (rand() * 2.0 - 1.0) * aspect * 1.05;
    const hy: f32 = (rand() * 2.0 - 1.0) * 1.05;
    sset(i, 0, sget(i, 8) * 0.2); sset(i, 1, sget(i, 9) * 0.2); // start gathered at the centre: the greeting blooms out
    sset(i, 2, 0); sset(i, 3, 0);
    sset(i, 4, rand() * 6.283); sset(i, 5, 0);
    sset(i, 6, hx); sset(i, 7, hy);
    sset(i, 11, rand());
    sset(i, 12, 0);
    sset(i, 13, rand() * 100.0);
  }
  return out;
}

export function count(): i32 { return n; }

/**
 * One step. order 0..1 (scatter..rosette), energy and onset 0..1, pointer in field units, lean 0..1 (0 = no pointer),
 * ripple at (rx, ry) with age in seconds (negative = none), reaction 0..2, drift 0..2, t = time in seconds.
 */
export function step(dt: f32, t: f32, order: f32, energy: f32, onset: f32, px: f32, py: f32, lean: f32,
                     rx: f32, ry: f32, rage: f32, reaction: f32, drift: f32, bass: f32): void {
  const k: f32 = 5.5;           // spring to target
  const damp: f32 = Mathf.exp(-dt * 3.2);
  const ringR: f32 = rage * 1.4;
  const breathe: f32 = 1.0 + bass * 0.08 * reaction;
  for (let i = 0; i < n; i++) {
    const seed = sget(i, 13);
    let x = sget(i, 0), y = sget(i, 1), vx = sget(i, 2), vy = sget(i, 3);
    let ang = sget(i, 4), va = sget(i, 5);
    // where it wants to be: its scattered home drifting slowly, or its place in the rosette, which turns
    const wob: f32 = t * 0.07 * drift;
    const hx = sget(i, 6) + Mathf.sin(wob + seed) * 0.08 * drift;
    const hy = sget(i, 7) + Mathf.cos(wob * 1.3 + seed * 1.7) * 0.06 * drift;
    const spin: f32 = t * 0.03 * drift;
    const cs = Mathf.cos(spin), sn = Mathf.sin(spin);
    const qx = sget(i, 8), qy = sget(i, 9);
    const rosx = (qx * cs - qy * sn) * breathe, rosy = (qx * sn + qy * cs) * breathe;
    const tx = hx + (rosx - hx) * order, ty = hy + (rosy - hy) * order;
    const tang = ang + 0; // angle target below
    vx += (tx - x) * k * dt; vy += (ty - y) * k * dt;
    // lean toward the pointer (gently, within reach)
    if (lean > 0.0) {
      const dx = px - x, dy = py - y; const d2 = dx * dx + dy * dy;
      const pull = lean * 0.9 * Mathf.exp(-d2 * 6.0);
      vx += dx * pull * dt * 6.0; vy += dy * pull * dt * 6.0;
      va += (dx * 0.6 - dy * 0.4) * pull * dt * 4.0;
    }
    // a hit: shards fly outward from the centre, harder for bigger hits, and heat up (brighter, more spectral)
    if (onset > 0.02) {
      const len = Mathf.sqrt(x * x + y * y) + 0.05;
      const kick = onset * reaction * (0.35 + rand() * 0.9);
      vx += x / len * kick; vy += y / len * kick;
      va += (rand() - 0.5) * 14.0 * onset * reaction;
      sset(i, 12, Mathf.min(1.5, sget(i, 12) + onset * (0.4 + rand() * 0.8)));
    }
    // a click: a ring travelling outward pushes what it passes
    if (rage >= 0.0 && rage < 1.6) {
      const dx = x - rx, dy = y - ry; const d = Mathf.sqrt(dx * dx + dy * dy) + 1e-4;
      const band = Mathf.exp(-(d - ringR) * (d - ringR) * 90.0) * (1.0 - rage / 1.6);
      vx += dx / d * band * 3.0 * dt * 10.0; vy += dy / d * band * 3.0 * dt * 10.0;
      va += band * 6.0 * dt;
    }
    vx *= damp; vy *= damp;
    x += vx * dt; y += vy * dt;
    // angle: toward its rosette angle when ordered, slow tumble when free
    const want: f32 = sget(i, 10) + spin;
    let da: f32 = want - ang;
    da = da - Mathf.round(da / <f32>(2.0 * Mathf.PI)) * <f32>(2.0 * Mathf.PI);
    va += da * order * 6.0 * dt + Mathf.sin(t * 0.21 + seed) * 0.15 * drift * dt;
    va *= Mathf.exp(-dt * 2.2);
    ang += va * dt + 0 * tang;
    const heat = sget(i, 12) * Mathf.exp(-dt * 1.6);
    sset(i, 0, x); sset(i, 1, y); sset(i, 2, vx); sset(i, 3, vy); sset(i, 4, ang); sset(i, 5, va); sset(i, 12, heat);
    oset(i, 0, x); oset(i, 1, y); oset(i, 2, ang);
    oset(i, 3, sget(i, 14) * (0.55 + 0.45 * order) + (1.0 - order) * (0.6 + 0.5 * Mathf.sin(seed)));
    oset(i, 4, heat + energy * 0.3);
    oset(i, 5, sget(i, 11) + t * 0.0 + Mathf.sqrt(vx * vx + vy * vy) * 0.3);
  }
}
