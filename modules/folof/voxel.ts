// folof's chrome voxel shader and its caption layer.
//
// Chrome voxels (`voxel`, a look): an isometric field of chrome blocks seen through an orthographic camera that drifts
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
export const VOXEL_QUALITY = ['Low', 'Default', 'High'];
/** Grid steps a pixel may take at each quality (the loop's cap is the last). */
export const VOXEL_STEPS = [24, 40, 64];
export const CAPTION_INKS = ['Salmon', 'Ecto', 'Violet', 'Ivory'];

export const voxelNode: NodeDef = {
  kind: 'voxel', name: 'Chrome voxels', family: 'look', inputs: [],
  line: 'An isometric field of chrome blocks under a violet sky: a glowing grid pulses with the beat, vines grow with the level and climb the blocks, notes open blooms, the camera drifts.',
  noise: ['value'],
  params: [
    MODE('palette', 'Palette', VOXEL_PALETTES, 0), P('hue', 'Hue', 0, 1, 0),
    P('height', 'Block height', 1, 8, 4, { int: true }), P('density', 'Density', 0.05, 1, 0.34), P('scale', 'City size', 0.04, 0.6, 0.18), P('gap', 'Gap', 0, 0.3, 0.06),
    P('lift', 'Low-end lift', 0, 1, 0),
    P('vine', 'Vines', 0, 1, 0.7), P('growth', 'Vine growth', 0, 2, 0.6), P('bloom', 'Blooms', 0, 1, 0.6),
    P('grid', 'Grid', 0, 1, 0.6), P('glow', 'Grid glow', 0, 2, 0.9), P('pulse', 'Beat pulse', 0, 1, 0.6),
    P('reflect', 'Reflection', 0, 1.5, 1), P('haze', 'Haze', 0, 1, 0.35),
    P('angle', 'Camera angle', 0, 6.283, 0.785), P('tilt', 'Camera tilt', 0.35, 1.2, 0.6155), P('zoom', 'Zoom', 3, 30, 7), P('drift', 'Drift', 0, 1, 0.3),
    P('seed', 'Seed', 0, 999, 7, { int: true }),
    MODE('ground', 'Ground', ['Floor', 'See-through'], 0), MODE('quality', 'Quality', VOXEL_QUALITY, 1),
  ],
  xy: [['vine', 'grid'], ['angle', 'tilt']],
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
  float a = p_hue * TAU;
  if (a > 0.001) { P.top = vxHue(P.top, a); P.horizon = vxHue(P.horizon, a); P.ground = vxHue(P.ground, a); P.tint = vxHue(P.tint, a); P.vine = vxHue(P.vine, a); P.grid = vxHue(P.grid, a); }
  return P;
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

float vxSeedOff() { return floor(p_seed) * 37.0; }

// The block height in a cell: 0 is empty ground, else whole blocks (plus the low-end lift).
float vxHeight(vec2 c) {
  vec2 s = c + vec2(vxSeedOff(), -vxSeedOff() * 0.61);
  float n = valueNoise(s * p_scale) * 0.5 + 0.5;
  if (fl_hash21(s + 0.5) > p_density * (0.35 + 1.3 * n)) return 0.0;
  float r = fl_hash21(s * 1.7 + 11.0);
  float h = min(p_height, 1.0 + floor(n * n * p_height * 1.5 + r * 1.6));
  return h + p_lift * uLow * uStrength * fl_hash21(s + 3.0) * 0.8;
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

float vxBox2(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

// A vine stem with leaves on a block side: u runs across the face, v up it; climb is how high it reaches.
float vxStem(float u, float v, float climb, float seed, float t) {
  float best = 0.0;
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float sk = fl_hash11(seed * 1000.0 + fk * 7.0);
    float at = 0.25 + 0.5 * fk + (sk - 0.5) * 0.2;
    float x = fract(u) - at - 0.07 * sin(v * 4.5 + sk * 20.0 + t * 0.35);
    float reach = climb * (0.75 + 0.25 * sk);
    float on = step(v, reach);
    float stem = (1.0 - smoothstep(0.025, 0.05, abs(x))) * on;
    float lf = fract(v * 2.6 + sk);
    float side = fract(v * 1.3 + sk) > 0.5 ? 1.0 : -1.0;
    vec2 lp = vec2(x - side * 0.09, (lf - 0.5) * 0.38);
    float leaf = (1.0 - smoothstep(0.06, 0.08, length(lp * vec2(1.0, 1.6)))) * step(v, reach - 0.04);
    best = max(best, max(stem, leaf));
  }
  return best;
}
// Tendrils over flat ground or block tops: thin wandering lines of value noise.
float vxTendril(vec2 q, float seed) {
  float n = valueNoise(q * 2.2 + seed);
  float w = valueNoise(q * 5.0 - seed * 0.7);
  return 1.0 - smoothstep(0.05, 0.1, abs(n + w * 0.25));
}

vec4 node(vec2 uv, vec2 p) {
  VxPal P = vxPalette();
  bool still = uReduce > 0.5;
  float t = still ? 0.0 : uTime;
  bool clear = p_ground > 0.5;

  // camera: orthographic, looking down at the tilt; it drifts across the field and turns a little
  float drift = p_drift * (1.0 + uMotion * uStrength);
  float yaw = p_angle + sin(t * 0.021) * 0.18 * drift;
  float pitch = p_tilt;
  vec3 fwd = vec3(cos(pitch) * sin(yaw), -sin(pitch), cos(pitch) * cos(yaw));
  vec3 right = vec3(cos(yaw), 0.0, -sin(yaw));
  vec3 up = cross(fwd, right);
  vec3 target = vec3(t * drift * 0.32 + 0.5, 0.0, t * drift * 0.19 + 0.5);
  vec3 rd = fwd;
  rd.xz += vec2(rd.x >= 0.0 ? 1e-4 : -1e-4, rd.z >= 0.0 ? 1e-4 : -1e-4);
  vec3 ro = target + (right * p.x + up * p.y) * p_zoom - fwd * 80.0;

  // enter the slab of blocks at its top, then walk the grid
  float hMax = p_height + p_lift + 0.5;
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
    if (h > 0.0) {
      float tb; vec3 nb;
      if (vxBox(ro, rd, vec3(cell.x + g, 0.0, cell.y + g), vec3(cell.x + 1.0 - g, h, cell.y + 1.0 - g), tb, nb) && tb <= tExit + 1e-4) {
        tHit = tb; n = nb; hHit = h; block = true; hitCell = cell; break;
      }
    }
    if (tFloor <= tExit) { hitCell = cell; break; }
    if (tMax.x < tMax.y) { tMax.x += tDelta.x; cell.x += stp.x; } else { tMax.y += tDelta.y; cell.y += stp.y; }
  }
  vec3 q = ro + rd * tHit;

  // light shared by every surface
  float ring = 0.0;
  if (!still) { float r = length(q.xz - target.xz); float front = uBeat * 16.0; ring = exp(-abs(r - front) * 1.6) * (1.0 - uBeat); }
  float gridLit = p_grid * p_glow * (0.55 + (uKick * 0.9 + ring * 0.8) * p_pulse * uStrength);
  float grow = p_vine * (still ? 1.0 : clamp(0.45 + t * p_growth * 0.15, 0.0, 1.0));
  float cs = fl_hash21(hitCell + vec2(vxSeedOff() + 31.0, 5.0));
  float climbFrac = clamp(grow * 1.5 - cs * 0.85, 0.0, 1.2);
  vec3 bloomCol = vivivPal(uPitch * 0.9 + p_hue);
  float bloomAmt = p_bloom * uNote * uStrength;
  vec3 L = normalize(vec3(-0.4, 0.8, 0.45));

  vec3 col; float alpha = 1.0;
  if (block) {
    vec3 cen = vec3(hitCell.x + 0.5, hHit * 0.5, hitCell.y + 0.5);
    vec3 lp = q - cen, half_ = vec3(0.5 - g, hHit * 0.5, 0.5 - g);
    vec3 dd = half_ - abs(lp) + abs(n) * 10.0;
    float edge = min(dd.x, min(dd.y, dd.z));
    // chrome: the reflected sky, tinted, with Schlick's Fresnel pulling it toward white at grazing angles
    vec3 R = reflect(rd, n);
    // the sky is a near dome over the field, not at infinity: blocks in different places catch different light
    R = normalize(R * 9.0 + vec3(q.x - target.x, 0.0, q.z - target.z) * 0.9 + vec3(0.0, q.y * 0.6, 0.0));
    float cosI = max(dot(-rd, n), 0.0), fres = 0.04 + 0.96 * pow(1.0 - cosI, 5.0);
    vec3 env = n.y > 0.5 ? vxSky(R, P, gridLit) : mix(vxSky(R, P, gridLit), vxSky(vec3(R.x, abs(R.y) * 0.5 + 0.08, R.z), P, gridLit), 0.55);
    float lit = n.y > 0.5 ? 1.0 : 0.45 + 0.55 * max(dot(n, L), 0.0);
    col = P.tint * 0.02 + env * mix(P.tint, vec3(1.0), fres) * p_reflect * 0.85 * lit;
    float ao = n.y > 0.5 ? 1.0 : mix(0.4, 1.0, smoothstep(0.0, 1.3, q.y));
    col *= ao;
    col += mix(P.horizon, vec3(1.0), 0.35) * exp(-edge * 55.0) * 0.45 * p_reflect;      // the bevel catches the light
    col += P.grid * exp(-edge * 70.0) * gridLit * 0.6;                                  // the grid runs along the edges
    // vines: up the sides, over the top once they reach it
    float climb = climbFrac * hHit;
    float v = 0.0, tip = 0.0;
    if (n.y < 0.5) {
      float u = abs(n.x) > 0.5 ? q.z : q.x;
      v = vxStem(u, q.y, climb, cs + (abs(n.x) > 0.5 ? 0.0 : 3.0), t);
      tip = v * exp(-abs(q.y - climb * 0.85) * 3.0);
    } else {
      float over = clamp((climbFrac - 1.0) * 5.0, 0.0, 1.0);
      vec2 f = fract(q.xz);
      float fromEdge = 0.5 - max(abs(f.x - 0.5), abs(f.y - 0.5));
      v = vxTendril(q.xz, cs * 40.0) * step(fromEdge, over * 0.5);
      tip = v * smoothstep(over * 0.5 - 0.08, over * 0.5, fromEdge);
    }
    vec3 vc = P.vine * (0.25 + 0.6 * max(dot(n, L), 0.0));
    col = mix(col, vc, v * 0.92);
    col += P.vine * tip * 0.25 + bloomCol * tip * bloomAmt * 0.9;
  } else {
    // ground: dark and a little polished, the grid, soft shadows at the block feet, vines trailing out
    vec2 f = fract(q.xz);
    float e = 0.5 - max(abs(f.x - 0.5), abs(f.y - 0.5));
    float px = max(fwidth(q.x), fwidth(q.z));
    float line = 1.0 - smoothstep(0.0, px * 1.6 + 0.004, e);
    float halo = exp(-e * 9.0) * 0.18;
    float occ = 0.0, near = 9.0;
    for (int k = 0; k < 5; k++) {
      vec2 o = k == 0 ? vec2(0.0) : k == 1 ? vec2(1.0, 0.0) : k == 2 ? vec2(-1.0, 0.0) : k == 3 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
      float h = vxHeight(hitCell + o);
      if (h <= 0.0) continue;
      float d = max(vxBox2(q.xz - (hitCell + o + 0.5), vec2(0.5 - g)), 0.0);
      near = min(near, d);
      occ += exp(-d * 5.0) * min(h, 2.0) * 0.5;
    }
    float ao = 1.0 - 0.6 * clamp(occ, 0.0, 1.0);
    vec3 env = vxSky(reflect(rd, vec3(0.0, 1.0, 0.0)), P, gridLit);
    vec3 glow = P.grid * (line + halo) * gridLit;
    float trail = vxTendril(q.xz * 0.8, vxSeedOff() * 0.1) * (1.0 - smoothstep(0.0, 0.25 + grow * 0.9, near)) * step(0.05, grow);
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
    MODE('progress', 'Progress', ['Off', 'Loop', 'Bar', 'Set'], 1), P('at', 'Progress at', 0, 1, 0.35),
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

export const VOXEL_NODES: NodeDef[] = [voxelNode, captionNode];
registerNodes(VOXEL_NODES);

export { captionLines, fillCaption } from './caption';
