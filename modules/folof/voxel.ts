// folof's chrome voxel shader and its caption layer.
//
// Chrome voxel garden (`voxel`, a look): an isometric field of chrome blocks seen through an orthographic camera that drifts
// slowly across it. The blocks are a height field on a square grid (a seeded value-noise "city" thinned by a hash);
// each pixel walks the grid cell by cell (a 2D DDA) and tests one box per cell, so the cost stays flat however big the
// field. The chrome reflects a violet sky with two soft light bands; a glowing grid runs over the ground and the block
// edges; vines climb the block sides, creep over the tops and trail across the ground.
//   Audio: beats send a ring of light out along the grid and kicks brighten it (both flash-guarded upstream); the level
//   grows the vines (a preset mapping); the low end can lift the blocks; notes open blooms at the vine tips in the
//   note's colour; the motion lane speeds the camera drift. A seed picks a new field.
//   Comfort: under Reduce Motion the camera, the vines and the ring stand still (one still frame, fully grown).
//   See-through: Ground = See-through drops the ground, so only the blocks, vines, grid and soft shadows draw (alpha),
//   for a stream overlay.
//
// Caption (`caption`, an effect): lays a words feed (a text node with font 'caption': title, big line, sub line) over a
// picture in one ink colour with a soft glow, and draws a thin progress bar under it (loop, bar, or a set value).
//
// Written for folof from a description of a prototype the owner pasted (an isometric chrome voxel field with vines and a
// grid). No code from it is used. The maths: grid traversal after Amanatides and Woo, "A Fast Voxel Traversal
// Algorithm for Ray Tracing" (1987); the ray-box slab test after Kay and Kajiya (1986); Schlick's Fresnel
// approximation (1994). The rest (field, vines, grid, light) is folof's own.
import { registerNodes, type NodeDef, type ParamDef } from './nodes';

const P = (id: string, label: string, min: number, max: number, value: number, extra: Partial<ParamDef> = {}): ParamDef => ({ id, label, min, max, value, ...extra });
const MODE = (id: string, label: string, options: string[], value = 0): ParamDef => ({ id, label, min: 0, max: options.length - 1, value, int: true, options });

export const VOXEL_PALETTES = ['Violet chrome', 'Ecto night', 'Rose dusk', 'Mono steel'];
export const VOXEL_SHAPES = ['Blocks', 'Hex columns', 'Pillars', 'Spheres'];
export const VOXEL_FINISHES = ['Mirror', 'Satin', 'Holo'];
export const VOXEL_QUALITY = ['Low', 'Default', 'High'];
/** Grid steps a pixel may take at each quality (the loop's cap is the last). */
export const VOXEL_STEPS = [24, 40, 64];
export const CAPTION_INKS = ['Salmon', 'Ecto', 'Violet', 'Ivory'];

export const voxelNode: NodeDef = {
  kind: 'voxel', name: 'Chrome voxel garden', family: 'look', inputs: [], sharp: true,
  line: 'An isometric field of chrome blocks under a violet sky: a glowing grid pulses with the beat, vines grow with the level and climb the blocks, notes open blooms, the camera drifts.',
  noise: ['value'],
  params: [
    MODE('shape', 'Shape', VOXEL_SHAPES, 0), MODE('palette', 'Palette', VOXEL_PALETTES, 0), MODE('finish', 'Finish', VOXEL_FINISHES, 0), P('hue', 'Hue', 0, 1, 0),
    P('height', 'Block height', 1, 8, 4, { int: true }), P('density', 'Density', 0.05, 1, 0.34), P('scale', 'City size', 0.04, 0.6, 0.18), P('gap', 'Gap', 0, 0.3, 0.06),
    P('lift', 'Low-end lift', 0, 1, 0),
    P('bounce', 'Sphere bounce', 0, 1, 0.5),
    P('pump', 'Column pump', 0, 1, 0.55), MODE('pumpBy', 'Pump with', ['Spectrum', 'Beat wave', 'Kick'], 0), P('pumpHeight', 'Pump height', 0.5, 4, 1.6),
    P('vine', 'Vines', 0, 1, 0.7), P('growth', 'Vine growth', 0, 2, 0.6), P('bloom', 'Blooms', 0, 1, 0.6),
    P('vineWidth', 'Vine thickness', 0.4, 2.5, 1), P('leaves', 'Leaves', 0, 1, 0.7), P('sway', 'Vine sway', 0, 2, 0.6), P('vineHue', 'Vine hue', 0, 1, 0),
    MODE('vineWhere', 'Vines on', ['Everywhere', 'Blocks only', 'Ground only'], 0),
    P('grid', 'Grid', 0, 1, 0.6), P('glow', 'Grid glow', 0, 2, 0.9), P('pulse', 'Beat pulse', 0, 1, 0.6),
    P('gridLines', 'Grid lines', 1, 4, 1, { int: true }), P('spread', 'Grid spread', 0, 1, 0.5), P('reach', 'Beat reach', 4, 40, 16),
    P('reflect', 'Reflection', 0, 1.5, 1), P('haze', 'Haze', 0, 1, 0.35),
    P('angle', 'Camera angle', 0, 6.283, 0.785), P('tilt', 'Camera tilt', 0.35, 1.2, 0.6155), P('zoom', 'Zoom', 3, 30, 7), P('drift', 'Drift', 0, 1, 0.3),
    P('seed', 'Seed', 0, 999, 7, { int: true }), P('rave', 'Rave', 0, 1, 0),
    MODE('ground', 'Ground', ['Floor', 'See-through'], 0), MODE('quality', 'Quality', VOXEL_QUALITY, 1),
  ],
  xy: [['pump', 'spread'], ['vine', 'grid'], ['angle', 'tilt']],
  glsl: /* glsl */ `
struct VxPal { vec3 top; vec3 horizon; vec3 ground; vec3 tint; vec3 vine; vec3 grid; };
vec3 vxHue(vec3 c, float a) { const vec3 k = vec3(0.57735); float ca = cos(a); return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca); }
VxPal vxPalette() {
  int m = int(p_palette + 0.5);
  VxPal P;
  if (m == 1) P = VxPal(vec3(0.01, 0.04, 0.06), vec3(0.22, 0.85, 0.95), vec3(0.006, 0.018, 0.026), vec3(0.75, 0.95, 1.0), vec3(0.55, 1.0, 0.45), vec3(0.45, 0.95, 1.0));
  else if (m == 2) P = VxPal(vec3(0.06, 0.02, 0.06), vec3(1.0, 0.5, 0.55), vec3(0.028, 0.01, 0.022), vec3(1.0, 0.84, 0.8), vec3(0.35, 0.85, 0.55), vec3(1.0, 0.55, 0.78));
  else if (m == 3) P = VxPal(vec3(0.025, 0.028, 0.035), vec3(0.55, 0.58, 0.66), vec3(0.012, 0.013, 0.018), vec3(0.9, 0.92, 0.96), vec3(0.5, 0.72, 0.58), vec3(0.75, 0.82, 1.0));
  else P = VxPal(vec3(0.05, 0.025, 0.12), vec3(0.55, 0.36, 0.98), vec3(0.018, 0.01, 0.04), vec3(0.86, 0.82, 1.0), vec3(0.3, 0.88, 0.58), vec3(0.66, 0.58, 1.0));
  P.vine = vxHue(P.vine, p_vineHue * TAU);
  float a = (p_hue + (uReduce > 0.5 ? 0.0 : p_rave * (0.5 + 0.5 * sin(uTime * 0.6)) * 0.8)) * TAU; // rave: a slow sweep, never a jump
  if (a > 0.001) { P.top = vxHue(P.top, a); P.horizon = vxHue(P.horizon, a); P.ground = vxHue(P.ground, a); P.tint = vxHue(P.tint, a); P.vine = vxHue(P.vine, a); P.grid = vxHue(P.grid, a); }
  return P;
}

// What the chrome sees: a bright sky over a dark ground with a hard, glowing horizon between them. Satin blurs the
// horizon; Mirror keeps it knife-sharp.
vec3 vxSky(vec3 d, VxPal P, float gridLit);
vec3 vxChromeEnv(vec3 d, VxPal P, float gridLit, float soft) {
  float h = d.y;
  float sky = smoothstep(-soft, soft, h);
  vec3 up = vxSky(vec3(d.x, max(h, 0.02), d.z), P, gridLit) * 1.35;
  vec3 down = P.ground * 0.6 + P.grid * gridLit * 0.08;
  vec3 c = mix(down, up, sky);
  c += mix(P.horizon, vec3(1.0), 0.6) * exp(-abs(h) / (0.012 + soft * 0.6)) * 0.9;   // the horizon line
  return c;
}

// The sky the chrome reflects: violet from the horizon up, two soft light bands for the chrome to catch, a small sun.
vec3 vxSky(vec3 d, VxPal P, float gridLit) {
  if (d.y < 0.0) return P.ground + P.grid * gridLit * 0.05 * smoothstep(0.0, -0.4, d.y);
  float h = d.y;
  vec3 c = mix(P.horizon * 1.15, P.top, smoothstep(0.0, 1.0, h));
  float az = atan(d.z, d.x);
  float band = smoothstep(0.82, 1.0, cos(az * 2.0 + 0.7)) * smoothstep(0.04, 0.25, h) * (1.0 - smoothstep(0.6, 0.95, h));
  c += mix(P.horizon, vec3(1.0), 0.5) * band * 0.9;
  float streak = smoothstep(0.55, 1.0, sin(az * 7.0 + h * 9.0) * 0.5 + 0.5) * smoothstep(0.02, 0.2, h) * (1.0 - smoothstep(0.5, 0.9, h));
  c += P.horizon * streak * 0.55;
  c *= 0.75 + 0.5 * smoothstep(-0.2, 0.9, cos(az - 0.6));
  c += vec3(1.0, 0.96, 1.0) * pow(max(dot(d, normalize(vec3(-0.4, 0.55, 0.7))), 0.0), 48.0) * 1.2;
  return c;
}

// Set once a frame in node(): the camera's centre (the beat wave starts there) and whether the picture stands still.
vec3 gTarget = vec3(0.0);
bool gStill = false;

float vxSeedOff() { return floor(p_seed) * 37.0; }

// The block height in a cell: 0 is empty ground, else whole blocks (plus the low-end lift).
float vxHeight(vec2 c) {
  vec2 s = c + vec2(vxSeedOff(), -vxSeedOff() * 0.61);
  float n = valueNoise(s * p_scale) * 0.5 + 0.5;
  if (fl_hash21(s + 0.5) > p_density * (0.35 + 1.3 * n)) return 0.0;
  float r = fl_hash21(s * 1.7 + 11.0);
  float h = min(p_height, 1.0 + floor(n * n * p_height * 1.5 + r * 1.6));
  h += p_lift * uLow * uStrength * fl_hash21(s + 3.0) * 0.8;
  // pump: each column rides the music (its own spectrum band, a wave that leaves the centre on each beat, or the kick)
  float pumpAmt = max(p_pump, p_rave);
  if (pumpAmt > 0.0 && !gStill) {
    int by = int(p_pumpBy + 0.5);
    float k = fl_hash21(s * 2.3 + 17.0);
    float e = by == 0 ? specAt(k * 0.85 + 0.05) : by == 1 ? exp(-abs(length(c + 0.5 - gTarget.xz) - uBeat * p_reach) * 0.9) * (1.0 - uBeat * 0.6) : uKick * (0.5 + 0.5 * k);
    h += pumpAmt * p_pumpHeight * (1.0 + p_rave) * e * uStrength * (by == 0 ? 1.4 : 1.0);
  }
  return h;
}

bool vxBox(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax, out float tn, out vec3 n) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bmin - ro) * inv, t1 = (bmax - ro) * inv;
  vec3 lo = min(t0, t1), hi = max(t0, t1);
  tn = max(max(lo.x, lo.y), lo.z);
  float tf = min(min(hi.x, hi.y), hi.z);
  if (tn > tf || tf < 0.0) return false;
  n = tn == lo.x ? vec3(-sign(rd.x), 0.0, 0.0) : tn == lo.y ? vec3(0.0, -sign(rd.y), 0.0) : vec3(0.0, 0.0, -sign(rd.z));
  return true;
}

// A hex column (flat sides facing ±x): the intersection of three slab pairs and the height slab.
bool vxHex(vec3 ro, vec3 rd, vec2 c, float a, float h, out float tn, out vec3 n) {
  vec3 o = ro - vec3(c.x, 0.0, c.y);
  float tN = -1e9, tF = 1e9; n = vec3(0.0, 1.0, 0.0);
  for (int k = 0; k < 4; k++) {
    vec3 N = k == 0 ? vec3(1.0, 0.0, 0.0) : k == 1 ? vec3(0.5, 0.0, 0.8660254) : k == 2 ? vec3(-0.5, 0.0, 0.8660254) : vec3(0.0, 1.0, 0.0);
    float lo_ = k == 3 ? 0.0 : -a, hi_ = k == 3 ? h : a;
    float dn = dot(rd, N), on = dot(o, N);
    if (abs(dn) < 1e-6) { if (on < lo_ || on > hi_) return false; continue; }
    float t1 = (lo_ - on) / dn, t2 = (hi_ - on) / dn;
    float lo = min(t1, t2), hi = max(t1, t2);
    if (lo > tN) { tN = lo; n = -N * sign(dn); }
    tF = min(tF, hi);
  }
  if (tN > tF || tF < 0.0) return false;
  tn = tN; return true;
}
// A round pillar with a flat top.
bool vxCyl(vec3 ro, vec3 rd, vec2 c, float r, float h, out float tn, out vec3 n) {
  vec2 o = ro.xz - c, d = rd.xz;
  float A = dot(d, d), B = dot(o, d), C = dot(o, o) - r * r, disc = B * B - A * C;
  if (disc < 0.0) return false;
  float sq = sqrt(disc), t1 = (-B - sq) / A, t2 = (-B + sq) / A;
  float y1 = (h - ro.y) / rd.y, y2 = -ro.y / rd.y;
  float tN = max(t1, min(y1, y2)), tF = min(t2, max(y1, y2));
  if (tN > tF || tF < 0.0) return false;
  tn = tN;
  n = t1 >= min(y1, y2) ? vec3((o + d * t1) / r, 0.0).xzy : vec3(0.0, 1.0, 0.0);
  return true;
}
bool vxBall(vec3 ro, vec3 rd, vec3 c, float r, out float tn, out vec3 n) {
  vec3 o = ro - c; float b = dot(o, rd), cc = dot(o, o) - r * r, disc = b * b - cc;
  if (disc < 0.0) return false;
  tn = -b - sqrt(disc); if (tn < 0.0) return false;
  n = normalize(o + rd * tn); return true;
}
// Where a cell's sphere sits: resting on its height, bouncing with the beat.
vec3 vxBallAt(vec2 cell, float h, float r) {
  float k = fl_hash21(cell + vec2(vxSeedOff() + 71.0, 3.0));
  float hop = gStill ? 0.0 : abs(sin(PI * (uBeat + k))) * p_bounce * 1.2 * uStrength;
  return vec3(cell.x + 0.5, r + (h - 1.0) * 0.55 + hop, cell.y + 0.5);
}
// One cell's shape: its hit, normal and the top of what was hit (for the vines).
bool vxShape(vec3 ro, vec3 rd, vec2 cell, float h, float g, out float tb, out vec3 nb, out float top, out vec2 owner) {
  int sh = int(p_shape + 0.5);
  owner = cell; top = h;
  if (sh == 0) return vxBox(ro, rd, vec3(cell.x + g, 0.0, cell.y + g), vec3(cell.x + 1.0 - g, h, cell.y + 1.0 - g), tb, nb);
  if (sh == 2) return vxCyl(ro, rd, cell + 0.5, 0.5 - g, h, tb, nb);
  if (sh == 3) { float r = 0.42 - g * 0.5; vec3 c = vxBallAt(cell, h, r); top = c.y + r; return vxBall(ro, rd, c, r, tb, nb); }
  // hex columns on offset rows: this cell's own column and, on odd rows, the one reaching in from the left
  float odd = mod(cell.y, 2.0);
  float t1, t2; vec3 n1, n2; bool a1 = vxHex(ro, rd, vec2(cell.x + 0.5 + 0.5 * odd, cell.y + 0.5), 0.5 - g, h, t1, n1);
  bool a2 = false;
  if (odd > 0.5) { float hl = vxHeight(cell - vec2(1.0, 0.0)); if (hl > 0.0) a2 = vxHex(ro, rd, vec2(cell.x, cell.y + 0.5), 0.5 - g, hl, t2, n2); if (a2 && (!a1 || t2 < t1)) { tb = t2; nb = n2; top = hl; owner = cell - vec2(1.0, 0.0); return true; } }
  tb = t1; nb = n1; return a1;
}

float vxBox2(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

// A vine stem with leaves on a block side: u runs across the face, v up it; climb is how high it reaches.
float vxStem(float u, float v, float climb, float seed, float t) {
  float wd = p_vineWidth;
  float best = 0.0;
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float sk = fl_hash11(seed * 1000.0 + fk * 7.0);
    float at = 0.25 + 0.5 * fk + (sk - 0.5) * 0.2;
    float x = fract(u) - at - 0.07 * sin(v * 4.5 + sk * 20.0 + t * 0.35 * p_sway) * (0.4 + 0.6 * p_sway);
    float reach = climb * (0.75 + 0.25 * sk);
    float on = step(v, reach);
    float stem = (1.0 - smoothstep(0.025 * wd, 0.05 * wd, abs(x))) * on;
    float lf = fract(v * 2.6 + sk);
    float side = fract(v * 1.3 + sk) > 0.5 ? 1.0 : -1.0;
    vec2 lp = vec2(x - side * 0.09, (lf - 0.5) * 0.38);
    float leaf = (1.0 - smoothstep(0.06, 0.08, length(lp * vec2(1.0, 1.6)))) * step(v, reach - 0.04) * step(1.0 - p_leaves, fl_hash11(floor(v * 2.6 + sk) + seed * 997.0 + fk * 13.0));
    best = max(best, max(stem, leaf));
  }
  return best;
}
// Tendrils over flat ground or block tops: thin wandering lines of value noise.
float vxTendril(vec2 q, float seed) {
  float n = valueNoise(q * 2.2 + seed);
  float w = valueNoise(q * 5.0 - seed * 0.7);
  return 1.0 - smoothstep(0.05 * p_vineWidth, 0.1 * p_vineWidth, abs(n + w * 0.25));
}

vec4 node(vec2 uv, vec2 p) {
  VxPal P = vxPalette();
  bool still = uReduce > 0.5;
  gStill = still;
  float t = still ? 0.0 : uTime;
  bool clear = p_ground > 0.5;

  // camera: orthographic, looking down at the tilt; it drifts across the field and turns a little
  float drift = p_drift * (1.0 + uMotion * uStrength) * (1.0 + p_rave * 2.0);
  float yaw = p_angle + sin(t * 0.021) * 0.18 * drift + sin(t * 0.45) * 0.55 * p_rave;
  float pitch = p_tilt;
  vec3 fwd = vec3(cos(pitch) * sin(yaw), -sin(pitch), cos(pitch) * cos(yaw));
  vec3 right = vec3(cos(yaw), 0.0, -sin(yaw));
  vec3 up = cross(fwd, right);
  vec3 target = vec3(t * drift * 0.32 + 0.5, 0.0, t * drift * 0.19 + 0.5);
  gTarget = target;
  vec3 rd = fwd;
  rd.xz += vec2(rd.x >= 0.0 ? 1e-4 : -1e-4, rd.z >= 0.0 ? 1e-4 : -1e-4);
  vec3 ro = target + (right * p.x + up * p.y) * p_zoom - fwd * 80.0;

  // enter the slab of blocks at its top, then walk the grid
  float hMax = p_height + p_lift + max(p_pump, p_rave) * p_pumpHeight * 2.8 + 0.5 + p_bounce * 1.3;
  float t0 = (hMax - ro.y) / rd.y, tFloor = -ro.y / rd.y;
  vec3 pos = ro + rd * t0;
  vec2 cell = floor(pos.xz);
  vec2 stp = sign(rd.xz), inv = 1.0 / rd.xz;
  vec2 tMax = (cell + max(stp, 0.0) - ro.xz) * inv, tDelta = abs(inv);
  float g = p_gap * 0.5;
  int steps = int(p_quality + 0.5) == 0 ? ${VOXEL_STEPS[0]} : int(p_quality + 0.5) == 1 ? ${VOXEL_STEPS[1]} : ${VOXEL_STEPS[2]};
  float tHit = tFloor; vec3 n = vec3(0.0, 1.0, 0.0); float hHit = 0.0; bool block = false; vec2 hitCell = floor((ro + rd * tFloor).xz);
  for (int i = 0; i < ${VOXEL_STEPS[2]}; i++) {
    if (i >= steps) break;
    float h = vxHeight(cell);
    float tExit = min(tMax.x, tMax.y);
    if (h > 0.0 || (int(p_shape + 0.5) == 1 && mod(cell.y, 2.0) > 0.5)) {
      float tb, top; vec3 nb; vec2 owner;
      if (vxShape(ro, rd, cell, h, g, tb, nb, top, owner) && tb <= tExit + 1e-4) {
        tHit = tb; n = nb; hHit = top; block = true; hitCell = owner; break;
      }
    }
    if (tFloor <= tExit) { hitCell = cell; break; }
    if (tMax.x < tMax.y) { tMax.x += tDelta.x; cell.x += stp.x; } else { tMax.y += tDelta.y; cell.y += stp.y; }
  }
  vec3 q = ro + rd * tHit;

  // light shared by every surface
  float ring = 0.0;
  if (!still) { float r = length(q.xz - target.xz); float front = uBeat * p_reach; ring = exp(-abs(r - front) * 1.6) * (1.0 - uBeat); }
  float gridLit = max(p_grid, p_rave) * p_glow * (0.55 + (uKick * 0.9 + ring * 0.8) * max(p_pulse, p_rave) * uStrength) * (1.0 + p_rave * 1.2);
  float grow = p_vine * (still ? 1.0 : clamp(0.45 + t * p_growth * 0.15, 0.0, 1.0));
  float cs = fl_hash21(hitCell + vec2(vxSeedOff() + 31.0, 5.0));
  float climbFrac = clamp(grow * 1.5 - cs * 0.85, 0.0, 1.2);
  vec3 bloomCol = vivivPal(uPitch * 0.9 + p_hue);
  float bloomAmt = (p_bloom * uNote + p_rave * 0.5 * (0.5 + 0.5 * sin(t * 1.3))) * uStrength;
  vec3 L = normalize(vec3(-0.4, 0.8, 0.45));

  vec3 col; float alpha = 1.0;
  if (block) {
    vec3 cen = vec3(hitCell.x + 0.5, hHit * 0.5, hitCell.y + 0.5);
    vec3 lp = q - cen, half_ = vec3(0.5 - g, hHit * 0.5, 0.5 - g);
    vec3 dd = half_ - abs(lp) + abs(n) * 10.0;
    int shp = int(p_shape + 0.5);
    float edge = shp == 0 ? min(dd.x, min(dd.y, dd.z)) : shp == 1 ? max(hHit - q.y, 0.0) + (n.y > 0.5 ? 1.0 : 0.0) : 1.0;
    // chrome: the reflected sky, tinted, with Schlick's Fresnel pulling it toward white at grazing angles
    vec3 R = reflect(rd, n);
    // the sky is a near dome over the field, not at infinity: blocks in different places catch different light
    R = normalize(R * 9.0 + vec3(q.x - target.x, 0.0, q.z - target.z) * 0.9 + vec3(0.0, q.y * 0.6, 0.0));
    float cosI = max(dot(-rd, n), 0.0), fres = 0.04 + 0.96 * pow(1.0 - cosI, 5.0);
    int fin = int(p_finish + 0.5);
    float soft = fin == 1 ? 0.22 : 0.025;
    // the sides see the horizon cross them part way up (as a chrome column would), the tops see the sky
    if (n.y < 0.5) R = normalize(vec3(R.x, R.y * 0.3 + (q.y / max(hHit, 1.0)) * 0.75 - 0.3 + sin(dot(q.xz, vec2(1.3, 0.7))) * 0.05, R.z));
    vec3 env = vxChromeEnv(R, P, gridLit, soft);
    float lit = n.y > 0.5 ? 1.0 : 0.6 + 0.4 * max(dot(n, L), 0.0);
    vec3 film = fin == 2 ? spectral(cosI * 1.3 + dot(q.xz, vec2(0.05, 0.03)) + q.y * 0.08 + t * 0.01) : vec3(1.0);
    vec3 tintC = fin == 2 ? mix(P.tint, film, 0.7) : P.tint;
    if (p_rave > 0.0) tintC = mix(tintC, vivivPal(cs + t * 0.08), p_rave * 0.75);
    col = P.tint * 0.015 + env * mix(tintC, vec3(1.0), fres) * p_reflect * (fin == 1 ? 0.75 : 0.95) * lit;
    float ao = n.y > 0.5 ? 1.0 : mix(0.4, 1.0, smoothstep(0.0, 1.3, q.y));
    col *= ao;
    col += mix(P.horizon, vec3(1.0), 0.35) * exp(-edge * 55.0) * 0.45 * p_reflect;      // the bevel catches the light
    col += P.grid * exp(-edge * 70.0) * gridLit * 0.6;                                  // the grid runs along the edges
    // vines: up the sides, over the top once they reach it
    float climb = climbFrac * hHit;
    float v = 0.0, tip = 0.0;
    if (n.y < 0.5) {
      float u = shp == 0 ? (abs(n.x) > 0.5 ? q.z : q.x) : atan(q.z - hitCell.y - 0.5, q.x - hitCell.x - 0.5) / TAU * 4.0;
      v = vxStem(u, q.y, climb, cs + (abs(n.x) > 0.5 ? 0.0 : 3.0), t);
      tip = v * exp(-abs(q.y - climb * 0.85) * 3.0);
    } else {
      float over = clamp((climbFrac - 1.0) * 5.0, 0.0, 1.0);
      vec2 f = fract(q.xz);
      float fromEdge = 0.5 - max(abs(f.x - 0.5), abs(f.y - 0.5));
      v = vxTendril(q.xz, cs * 40.0) * step(fromEdge, over * 0.5);
      tip = v * smoothstep(over * 0.5 - 0.08, over * 0.5, fromEdge);
    }
    if (int(p_vineWhere + 0.5) == 2 || shp == 3) { v = 0.0; tip = 0.0; }
    vec3 vc = P.vine * (0.25 + 0.6 * max(dot(n, L), 0.0));
    col = mix(col, vc, v * 0.92);
    col += P.vine * tip * 0.25 + bloomCol * tip * bloomAmt * 0.9;
  } else {
    // ground: dark and a little polished, the grid, soft shadows at the block feet, vines trailing out
    vec2 f = fract(q.xz * floor(p_gridLines + 0.5));
    float e = (0.5 - max(abs(f.x - 0.5), abs(f.y - 0.5))) / floor(p_gridLines + 0.5);
    float px = max(fwidth(q.x), fwidth(q.z));
    float line = 1.0 - smoothstep(0.0, px * 1.6 + 0.004, e);
    float halo = exp(-e * mix(9.0, 2.5, p_spread * clamp(uRms * 2.0 * uStrength + 0.2, 0.0, 1.0))) * (0.18 + p_spread * 0.25 * uRms * uStrength);
    float occ = 0.0, near = 9.0;
    for (int k = 0; k < 5; k++) {
      vec2 o = k == 0 ? vec2(0.0) : k == 1 ? vec2(1.0, 0.0) : k == 2 ? vec2(-1.0, 0.0) : k == 3 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
      float h = vxHeight(hitCell + o);
      if (h <= 0.0) continue;
      vec2 rel = q.xz - (hitCell + o + 0.5);
      float d = max(int(p_shape + 0.5) >= 2 ? length(rel) - (0.5 - g) : vxBox2(rel, vec2(0.5 - g)), 0.0);
      near = min(near, d);
      occ += exp(-d * 5.0) * min(h, 2.0) * 0.5;
    }
    float ao = 1.0 - 0.6 * clamp(occ, 0.0, 1.0);
    vec3 env = vxSky(reflect(rd, vec3(0.0, 1.0, 0.0)), P, gridLit);
    vec3 glow = P.grid * (line + halo) * gridLit;
    float trail = vxTendril(q.xz * 0.8, vxSeedOff() * 0.1) * (1.0 - smoothstep(0.0, 0.25 + grow * 0.9, near)) * step(0.05, grow) * (int(p_vineWhere + 0.5) == 1 ? 0.0 : 1.0);
    vec3 vc = P.vine * 0.35;
    if (clear) {
      col = glow + vc * trail;
      alpha = clamp(max(max(luma(glow) * 1.6, trail * 0.9), (1.0 - ao) * 0.7), 0.0, 1.0);
    } else {
      col = (P.ground + env * 0.05 * p_reflect) * ao + glow * ao;
      col = mix(col, vc * ao, trail * 0.85);
    }
  }

  // haze toward the far side (the top of the frame)
  if (!clear) col = mix(col, P.horizon * 0.16 + P.top, smoothstep(0.2, 1.4, p.y) * p_haze * 0.6);
  return vec4(rolloff(col, 0.35), alpha);
}`,
};

export const captionNode: NodeDef = {
  kind: 'caption', name: 'Caption', family: 'effect', inputs: ['Picture', 'Words'],
  line: 'Words over a picture: a small title, a big line and a sub line (a caption text feed) in one ink with a soft glow, and a thin progress bar under them.',
  params: [
    MODE('ink', 'Ink', CAPTION_INKS, 0), P('hue', 'Hue', 0, 1, 0), P('opacity', 'Opacity', 0, 1, 0.92), P('glow', 'Glow', 0, 1, 0.3),
    MODE('place', 'Place', ['Bottom', 'Middle', 'Top'], 0), P('size', 'Size', 0.6, 1.6, 1),
    MODE('progress', 'Progress', ['Off', 'Loop', 'Bar', 'Set'], 1), P('at', 'Progress at', 0, 1, 0.35), P('backing', 'Backing', 0, 1, 0),
  ],
  xy: [['opacity', 'glow']],
  glsl: /* glsl */ `
vec3 capInk() {
  int m = int(p_ink + 0.5);
  vec3 c = m == 1 ? vec3(0.49, 0.95, 1.0) : m == 2 ? vec3(0.68, 0.62, 1.0) : m == 3 ? vec3(0.93, 0.9, 0.84) : vec3(0.93, 0.64, 0.6);
  if (p_hue > 0.001) { const vec3 k = vec3(0.57735); float a = p_hue * TAU, ca = cos(a); c = c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca); }
  return c;
}
float capWords(vec2 w) { return (w.x < 0.0 || w.y < 0.0 || w.x > 1.0 || w.y > 1.0) ? 0.0 : luma(texture(uIn1, w).rgb); }
vec4 node(vec2 uv, vec2 p) {
  vec4 base = texture(uIn0, uv);
  int place = int(p_place + 0.5);
  float centre = place == 0 ? 0.17 : place == 1 ? 0.5 : 0.83;
  vec2 w = (uv - vec2(0.5, centre)) / p_size + 0.5;
  float m = capWords(w);
  vec2 px = 2.5 / uRes;
  float soft = (capWords(w + vec2(px.x, 0.0)) + capWords(w - vec2(px.x, 0.0)) + capWords(w + vec2(0.0, px.y)) + capWords(w - vec2(0.0, px.y))) * 0.25;
  vec3 ink = capInk();
  // backing: a soft dark shade around the words so they read over bright chrome
  if (p_backing > 0.0) {
    float sh = 0.0;
    for (int i = 0; i < 8; i++) { float an = float(i) * 0.785; vec2 o = vec2(cos(an), sin(an)); sh = max(sh, max(capWords(w + o * px * 4.0), capWords(w + o * px * 9.0))); }
    base.rgb *= 1.0 - p_backing * 0.85 * sh;
    base.a = max(base.a, p_backing * sh * 0.85);
  }
  float a = m * p_opacity;
  vec3 c = mix(base.rgb, ink, a) + ink * soft * p_glow * 0.35;
  float outA = max(base.a, max(a, soft * p_glow * 0.35));
  int pm = int(p_progress + 0.5);
  if (pm > 0) {
    float at = pm == 1 ? fract(uLoop) : pm == 2 ? uBar : p_at;
    float barY = centre - 0.12 * p_size;
    float th = max(1.5, uRes.y * 0.0016) / uRes.y;
    float x0 = 0.06, x1 = 0.94;
    float inBar = step(abs(uv.y - barY), th) * step(x0, uv.x) * step(uv.x, x1);
    float fill = step(uv.x, mix(x0, x1, clamp(at, 0.0, 1.0)));
    vec3 track = vec3(1.0) * 0.12;
    vec3 bar = fill > 0.5 ? mix(ink, vec3(1.0), 0.6) : track;
    float ba = inBar * (fill > 0.5 ? p_opacity : 0.35 * p_opacity);
    c = mix(c, bar, ba);
    outA = max(outA, ba);
  }
  return vec4(c, outA);
}`,
};

/** Where a window sits by default (uv, from the bottom left) and its size; the terminal feed lays its lines out for
 *  this shape, so a window at any Size keeps the type's proportions. */
export const WINDOW_RECT = { x: 0.04, y: 0.05, w: 0.62, h: 0.42 };

export const windowNode: NodeDef = {
  kind: 'window', name: 'Window', family: 'mix', inputs: ['Back', 'Window'],
  line: 'A feed in a window over another: a rounded black window (a terminal, a scope, a camera) with a soft frame glow and a drop shadow.',
  params: [
    P('x', 'Left', 0, 0.9, WINDOW_RECT.x), P('y', 'Bottom', 0, 0.9, WINDOW_RECT.y), P('size', 'Size', 0.4, 1.5, 1),
    P('open', 'Open', 0, 1, 1), P('corner', 'Corners', 0, 40, 14), P('frame', 'Frame glow', 0, 1, 0.45), P('shadow', 'Shadow', 0, 1, 0.7), P('opacity', 'Opacity', 0.2, 1, 0.96), P('hue', 'Hue', 0, 1, 0.45),
  ],
  xy: [['x', 'y']],
  glsl: /* glsl */ `
float winBox(vec2 p, vec2 b, float r) { vec2 d = abs(p) - b + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
vec4 node(vec2 uv, vec2 p) {
  vec4 back = texture(uIn0, uv);
  vec2 sz = vec2(${WINDOW_RECT.w}, ${WINDOW_RECT.h}) * p_size;
  // folded: only the title bar shows (the top of the window stays put)
  float vw = uRes.x * sz.x, vh = uRes.y * sz.y, barFrac = clamp(1.9 * 0.052 * min(vw, vh) / max(vh, 1.0), 0.02, 1.0);
  float topY = p_y + sz.y, hv = sz.y * mix(barFrac, 1.0, clamp(p_open, 0.0, 1.0));
  vec2 lo = vec2(p_x, topY - hv), cen = lo + vec2(sz.x, hv) * 0.5;
  vec2 pxp = (uv - cen) * uRes, half_ = vec2(sz.x, hv) * 0.5 * uRes;
  float d = winBox(pxp, half_, p_corner);
  float inside = 1.0 - smoothstep(-1.0, 1.0, d);
  // drop shadow and the frame's glow, outside the window
  float sh = (1.0 - smoothstep(0.0, 40.0, winBox(pxp + vec2(-10.0, 14.0), half_, p_corner))) * p_shadow;
  vec3 c = back.rgb * (1.0 - sh * 0.75);
  float a = max(back.a, sh * 0.6);
  vec3 rim = vivivPal(p_hue);
  c += rim * exp(-abs(d) / 2.5) * p_frame * 0.8 + rim * exp(-max(d, 0.0) / 18.0) * p_frame * 0.12 * step(0.0, d);
  vec2 wuv = vec2((uv.x - lo.x) / sz.x, 1.0 - (topY - uv.y) / sz.y);
  vec3 w = texture(uIn1, clamp(wuv, 0.0, 1.0)).rgb;
  vec3 glass = vec3(0.008, 0.012, 0.014);
  c = mix(c, glass + w, inside * p_opacity);
  return vec4(c, max(a, max(inside * p_opacity, exp(-abs(d) / 2.5) * p_frame)));
}`,
};

export const VOXEL_NODES: NodeDef[] = [voxelNode, captionNode, windowNode];
registerNodes(VOXEL_NODES);

export { captionLines, fillCaption } from './caption';
