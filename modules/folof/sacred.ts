// folof's sacred-geometry nodes: 2D line figures that draw in, nest and morph (Seed and Flower of Life, Metatron's
// Cube, a Sri Yantra, the vesica piscis, the golden spiral on its phi grid, an n-fold mandala), and raymarched 3D forms
// (the five Platonic solids, a torus, a tesseract turning in 4D, a kaleidoscopic IFS fractal) in thin-film, chrome or
// glass on deep black. All of it follows the analysis feed: kicks pulse the structure (uKick, flash-guarded), the low
// end folds space, the highs shimmer the material, sections (or the motion lane through a map) change the form.
//
// Written for folof. Where the maths comes from:
//   - Signed distance functions for the solids, torus, capsule and box, and the raymarching habits (tetrahedral
//     normals, relaxed steps): Inigo Quilez, "distance functions", https://iquilezles.org/articles/distfunctions/ and
//     "normals for an SDF", https://iquilezles.org/articles/normalsSDF/
//   - Dodecahedron and icosahedron as a max of plane distances (the generalised distance function idea): Akleman and
//     Chen, "Generalized distance functions" (1999); the plane normals are the solids' own face normals.
//   - Kaleidoscopic IFS (fold by abs and sorting, rotate, scale about an offset): Knighty's KIFS write-ups on
//     fractalforums.com (2010) and Mikael Hvidtfeldt Christensen (Syntopia), "Distance Estimated 3D Fractals"
//     (2011), http://blog.hvidtfeldts.net/index.php/2011/08/distance-estimated-3d-fractals-iii-folding-space/
//   - The figures themselves are traditional geometry (Flower of Life, Metatron's Cube, the Sri Yantra's nine
//     triangles are approximated here, not measured from a source drawing).
// The flash rule holds: brightness never follows a hit directly; hits move size and shape, through guarded signals.
import { registerNodes, type NodeDef, type ParamDef } from './nodes';

const P = (id: string, label: string, min: number, max: number, value: number, extra: Partial<ParamDef> = {}): ParamDef => ({ id, label, min, max, value, ...extra });
const MODE = (id: string, label: string, options: string[], value = 0): ParamDef => ({ id, label, min: 0, max: options.length - 1, value, int: true, options });

export const FORMS_2D = ['Seed of Life', 'Flower of Life', 'Metatron\'s Cube', 'Sri Yantra', 'Vesica piscis', 'Golden spiral', 'Mandala'];
export const FORMS_3D = ['Tetrahedron', 'Cube', 'Octahedron', 'Dodecahedron', 'Icosahedron', 'Torus', 'Tesseract', 'KIFS fractal'];
export const MATERIALS = ['Thin film', 'Chrome', 'Glass'];

// ---------- 2D line figures ----------------------------------------------------------------------------------------

const LINES_GLSL = /* glsl */ `
const float PHI = 1.6180339887;
float revealAt(float draw, float i, float n) { return clamp(draw * n - i, 0.0, 1.0); }
// A segment drawn from a toward b, the first 'vis' of it.
float sdSeg(vec2 p, vec2 a, vec2 b, float vis) {
  if (vis <= 0.0) return 1e3;
  b = a + (b - a) * vis;
  vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}
// An arc of a circle, counter-clockwise from 'start' (turns) through 'vis' (turns, 1 = the whole circle).
float sdArc(vec2 p, vec2 c, float r, float vis, float start) {
  if (vis <= 0.0) return 1e3;
  vec2 q = p - c;
  float a = fract(atan(q.y, q.x) / TAU - start);
  if (a <= vis) return abs(length(q) - r);
  float a0 = start * TAU, a1 = (start + vis) * TAU;
  return min(length(q - r * vec2(cos(a0), sin(a0))), length(q - r * vec2(cos(a1), sin(a1))));
}
float fSeed(vec2 p, float draw) {
  float r = 0.3, d = sdArc(p, vec2(0.0), r, revealAt(draw, 0.0, 7.0), 0.25);
  for (int k = 0; k < 6; k++) { float a = float(k) * TAU / 6.0 + PI * 0.5; d = min(d, sdArc(p, r * vec2(cos(a), sin(a)), r, revealAt(draw, float(k) + 1.0, 7.0), float(k) / 6.0 + 0.75)); }
  return d;
}
float fFlower(vec2 p, float draw) {
  float r = 0.2, d = 1e3;
  for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) {
    if (abs(i + j) > 2) continue;
    float ring = float(max(max(abs(i), abs(j)), abs(i + j)));
    vec2 c = r * (float(i) * vec2(1.0, 0.0) + float(j) * vec2(0.5, 0.8660254));
    float st = length(c) > 0.0 ? atan(c.y, c.x) / TAU + 0.5 : 0.25;
    d = min(d, sdArc(p, c, r, revealAt(draw, ring, 4.0), st));
  }
  return min(d, sdArc(p, vec2(0.0), r * 3.0, revealAt(draw, 3.0, 4.0), 0.25));
}
vec2 metaC(int i, float r) {
  if (i == 0) return vec2(0.0);
  float a = float((i - 1) % 6) * TAU / 6.0 + PI * 0.5;
  return (i <= 6 ? 2.0 * r : 4.0 * r) * vec2(cos(a), sin(a));
}
float fMetatron(vec2 p, float draw) {
  float r = 0.12, d = 1e3, dc = clamp(draw * 2.0, 0.0, 1.0), dl = clamp(draw * 2.0 - 1.0, 0.0, 1.0);
  for (int i = 0; i < 13; i++) d = min(d, sdArc(p, metaC(i, r), r, revealAt(dc, float(i), 13.0), 0.25));
  int k = 0;
  for (int i = 0; i < 13; i++) for (int j = i + 1; j < 13; j++) { d = min(d, sdSeg(p, metaC(i, r), metaC(j, r), revealAt(dl, float(k), 78.0))); k++; }
  return d;
}
// The Sri Yantra's nine triangles (four up, five down), approximated: apex y, base y, half width.
const vec3 SRI[9] = vec3[9](
  vec3(0.82, -0.52, 0.86), vec3(0.52, -0.38, 0.68), vec3(0.30, -0.24, 0.48), vec3(0.12, -0.10, 0.26),
  vec3(-0.86, 0.52, 0.86), vec3(-0.62, 0.42, 0.70), vec3(-0.44, 0.30, 0.54), vec3(-0.28, 0.20, 0.36), vec3(-0.14, 0.06, 0.18));
float fSri(vec2 p, float draw) {
  p *= 1.25;
  float d = 1e3, n = 13.0;
  for (int i = 0; i < 9; i++) {
    vec3 t = SRI[i]; float v = revealAt(draw, float(i), n);
    vec2 a = vec2(-t.z, t.y), b = vec2(t.z, t.y), c = vec2(0.0, t.x);
    d = min(d, min(sdSeg(p, a, b, v), min(sdSeg(p, b, c, v), sdSeg(p, c, a, v))));
  }
  d = min(d, sdArc(p, vec2(0.0), 0.02, revealAt(draw, 12.0, n), 0.0));
  d = min(d, sdArc(p, vec2(0.0), 0.94, revealAt(draw, 9.0, n), 0.25));
  d = min(d, sdArc(p, vec2(0.0), 1.02, revealAt(draw, 10.0, n), 0.25));
  float vs = revealAt(draw, 11.0, n), s = 1.14;
  d = min(d, min(min(sdSeg(p, vec2(-s, -s), vec2(s, -s), vs), sdSeg(p, vec2(s, -s), vec2(s, s), vs)), min(sdSeg(p, vec2(s, s), vec2(-s, s), vs), sdSeg(p, vec2(-s, s), vec2(-s, -s), vs))));
  return d / 1.25;
}
float fVesica(vec2 p, float draw) {
  float R = 0.45, d = 1e3, n = 4.0, h = R * 0.8660254;
  d = min(d, sdArc(p, vec2(-R * 0.5, 0.0), R, revealAt(draw, 0.0, n), 0.0));
  d = min(d, sdArc(p, vec2(R * 0.5, 0.0), R, revealAt(draw, 1.0, n), 0.5));
  d = min(d, sdSeg(p, vec2(0.0, -h), vec2(0.0, h), revealAt(draw, 2.0, n)));
  d = min(d, sdSeg(p, vec2(-R * 1.5, 0.0), vec2(R * 1.5, 0.0), revealAt(draw, 3.0, n)));
  return d;
}
float fSpiral(vec2 p, float draw) {
  float H = 1.1, W = H * PHI, x0 = -W * 0.5, y0 = -H * 0.5, x1 = W * 0.5, y1 = H * 0.5;
  float v0 = revealAt(draw, 0.0, 12.0);
  float d = min(min(sdSeg(p, vec2(x0, y0), vec2(x1, y0), v0), sdSeg(p, vec2(x1, y0), vec2(x1, y1), v0)), min(sdSeg(p, vec2(x1, y1), vec2(x0, y1), v0), sdSeg(p, vec2(x0, y1), vec2(x0, y0), v0)));
  for (int k = 0; k < 10; k++) {
    float vis = revealAt(draw, float(k) + 1.0, 12.0);
    float s = min(x1 - x0, y1 - y0); vec2 c; float a0;
    int dir = k % 4;
    if (dir == 0) { c = vec2(x0 + s, y0); a0 = 0.5; d = min(d, sdSeg(p, vec2(x0 + s, y0), vec2(x0 + s, y1), vis)); x0 += s; }
    else if (dir == 1) { c = vec2(x0, y1 - s); a0 = 0.25; d = min(d, sdSeg(p, vec2(x0, y1 - s), vec2(x1, y1 - s), vis)); y1 -= s; }
    else if (dir == 2) { c = vec2(x1 - s, y1); a0 = 0.0; d = min(d, sdSeg(p, vec2(x1 - s, y1), vec2(x1 - s, y0), vis)); x1 -= s; }
    else { c = vec2(x1, y0 + s); a0 = -0.25; d = min(d, sdSeg(p, vec2(x1, y0 + s), vec2(x0, y0 + s), vis)); y0 += s; }
    d = min(d, sdArc(p, c, s, vis * 0.25, a0 - vis * 0.25));
  }
  return d;
}
float fMandala(vec2 p, float draw) {
  float n = max(3.0, p_petals);
  vec2 q = kaleido(p, n); float w = PI / n, d = 1e3, m = 7.0;
  d = min(d, sdArc(q, vec2(0.0), 0.15, revealAt(draw, 0.0, m), 0.0));
  d = min(d, sdArc(q, vec2(0.32, 0.0), 0.32, revealAt(draw, 1.0, m), 0.5));
  d = min(d, sdArc(q, vec2(0.0), 0.62, revealAt(draw, 2.0, m), 0.0));
  d = min(d, sdArc(q, vec2(0.74, 0.0), 0.12, revealAt(draw, 3.0, m), 0.5));
  d = min(d, sdSeg(q, 0.32 * vec2(cos(w), sin(w)), 0.86 * vec2(cos(w), sin(w)), revealAt(draw, 4.0, m)));
  d = min(d, sdArc(q, vec2(0.0), 0.88, revealAt(draw, 5.0, m), 0.0));
  d = min(d, sdArc(q, vec2(0.5, 0.0), 0.05, revealAt(draw, 6.0, m), 0.0));
  return d;
}
float formD(int f, vec2 p, float draw) {
  if (f == 0) return fSeed(p, draw);
  if (f == 1) return fFlower(p, draw);
  if (f == 2) return fMetatron(p, draw);
  if (f == 3) return fSri(p, draw);
  if (f == 4) return fVesica(p, draw);
  if (f == 5) return fSpiral(p, draw);
  return fMandala(p, draw);
}
vec4 node(vec2 uv, vec2 p) {
  float k = uKick * uStrength;
  float sc = p_scale * (1.0 + k * 0.08);
  vec2 q = p * rot(uTime * p_spin * 0.2) / sc;
  // the low end folds space: a slow radial ripple that deepens with the bass
  float fold = p_fold + uLow * uStrength * 0.6;
  q *= 1.0 + fold * 0.05 * sin(length(q) * 12.0 - uTime * 1.5);
  float cyc = p_cycle > 0.0 ? 1.0 - abs(fract(uTime / p_cycle) * 2.0 - 1.0) : 1.0;
  // draws in over the first part of the cycle, holds whole, then draws back out (never below the first ring)
  float draw = p_draw * mix(0.2, 1.0, smoothstep(0.0, 0.55, cyc));
  float sec = floor(uSection + 0.5) * p_follow;
  int fa = int(mod(p_form + sec, 7.0)), fb = int(mod(p_form2 + sec, 7.0));
  float m = smoothstep(0.0, 1.0, p_morph);
  float px = 2.0 / min(uRes.x, uRes.y) / sc, w = px * p_width;
  float dA = m < 0.999 ? formD(fa, q, draw) : 1e3;
  float lineA = smoothstep(w, 0.0, dA - w * 0.5);
  float dB = m > 0.001 ? formD(fb, q, draw) : 1e3;
  float lineB = smoothstep(w, 0.0, dB - w * 0.5);
  float line = mix(lineA, lineB, m);
  float d = mix(dA, dB, m);
  // nesting: the second form again inside, a golden step smaller
  float dn = p_nest > 0.001 ? formD(fb, q * PHI * PHI, draw) / (PHI * PHI) : 1e3;
  line = max(line, smoothstep(w, 0.0, dn - w * 0.5) * p_nest);
  d = min(d, dn + (1.0 - p_nest) * 10.0);
  float hi = uHigh * uStrength;
  vec3 film = spectral(p_hue + length(q) * 0.35 + d * 3.0 + hi * 0.3 + uTime * 0.01);
  vec3 col = mix(vivivPal(p_hue + length(q) * 0.25), film, p_film);
  float shimmer = 1.0 + hi * 0.5 * sin(length(q) * 60.0 - uTime * 6.0);
  vec3 c = col * line * shimmer + col * exp(-d / max(px * 18.0, 1e-4)) * p_glow * 0.35 * (0.6 + uRms * uStrength * 0.6);
  return vec4(rolloff(c, 0.25), 1.0);
}`;

const PARAMS_2D = (form: number): ParamDef[] => [
  MODE('form', 'Form', FORMS_2D, form), MODE('form2', 'Second form', FORMS_2D, (form + 1) % 7),
  P('morph', 'Morph', 0, 1, 0), P('draw', 'Draw', 0, 1, 1), P('cycle', 'Draw cycle (s)', 0, 30, 0),
  P('scale', 'Size', 0.3, 2.5, 1), P('spin', 'Spin', -1, 1, 0.1), P('width', 'Line width', 0.5, 6, 1.6),
  P('glow', 'Glow', 0, 2, 0.8), P('hue', 'Hue', 0, 1, 0.55), P('film', 'Thin film', 0, 1, 0.6),
  P('nest', 'Nest', 0, 1, 0), P('fold', 'Fold', 0, 1, 0.1), P('petals', 'Petals', 3, 16, 8, { int: true }),
  P('follow', 'Follow sections', 0, 1, 0, { int: true, options: ['Off', 'On'] }),
];

const line2d = (kind: string, name: string, form: number, line: string): NodeDef => ({
  kind, name, family: 'sacred', inputs: [], line, params: PARAMS_2D(form), glsl: LINES_GLSL,
  xy: [['draw', 'morph'], ['scale', 'glow']],
});

// ---------- raymarched 3D ------------------------------------------------------------------------------------------

const RAY_GLSL = /* glsl */ `
const float PHI3 = 1.6180339887;
int gFa = 0, gFb = 0; vec3 TV[16];
float sdBox3(vec3 p, float s) { vec3 q = abs(p) - vec3(s); return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }
float sdTetra(vec3 p, float s) { return (max(abs(p.x + p.y) - p.z, abs(p.x - p.y) + p.z) - s) / 1.7320508; }
float sdOcta(vec3 p, float s) { p = abs(p); return (p.x + p.y + p.z - s) * 0.57735027; }
float sdDodeca(vec3 p, float s) { p = abs(p); vec3 n = normalize(vec3(0.0, 1.0, PHI3)); return max(max(dot(p, n.xyz), dot(p, n.yzx)), dot(p, n.zxy)) - s; }
float sdIcosa(vec3 p, float s) {
  p = abs(p); vec3 a = normalize(vec3(1.0)); vec3 b = normalize(vec3(0.0, 1.0 / PHI3, PHI3));
  return max(dot(p, a), max(max(dot(p, b.xyz), dot(p, b.yzx)), dot(p, b.zxy))) - s;
}
float sdTorus3(vec3 p, float R, float r) { vec2 q = vec2(length(p.xz) - R, p.y); return length(q) - r; }
float sdCap(vec3 p, vec3 a, vec3 b, float r) { vec3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - r; }
float sdTess(vec3 p, float s) {
  float d = 1e3;
  for (int i = 0; i < 16; i++) {
    for (int k = 0; k < 4; k++) if (((i >> k) & 1) == 0) d = min(d, sdCap(p, TV[i] * s, TV[i | (1 << k)] * s, 0.035 * s));
    d = min(d, length(p - TV[i] * s) - 0.055 * s);
  }
  return d;
}
float sdKifs(vec3 p, float fold, float t) {
  // a Menger-style KIFS (Knighty's fold): abs, sort, scale by 3 about the corner, push the middle back out;
  // a turn between steps (the fold) bends the sponge into something less square
  const float SC = 3.0;
  vec3 off = vec3(1.0);
  float s = 1.0;
  for (int i = 0; i < 5; i++) {
    p = abs(p);
    if (p.x < p.y) p.xy = p.yx;
    if (p.x < p.z) p.xz = p.zx;
    if (p.y < p.z) p.yz = p.zy;
    p.xy *= rot(fold * 0.35 + t * 0.015);
    p.yz *= rot(fold * 0.2);
    p = p * SC - off * (SC - 1.0);
    if (p.z < -0.5 * off.z * (SC - 1.0)) p.z += off.z * (SC - 1.0);
    s *= SC;
  }
  return sdBox3(p, 1.0) / s;
}
float formSDF(int f, vec3 p, float s, float fold) {
  if (f == 0) return sdTetra(p, s * 0.6);
  if (f == 1) return sdBox3(p, s * 0.52) - 0.02;
  if (f == 2) return sdOcta(p, s * 1.0);
  if (f == 3) return sdDodeca(p, s * 0.72);
  if (f == 4) return sdIcosa(p, s * 0.78);
  if (f == 5) return sdTorus3(p, s * 0.75, s * 0.24);
  if (f == 6) return sdTess(p, s);
  return sdKifs(p / s, fold, uTime) * s;
}
float map(vec3 p) {
  if (p_repeat > 0.5) { float c = 3.2; p.z = mod(p.z + c * 0.5, c) - c * 0.5; }
  float fold = clamp(p_fold + uLow * uStrength * 0.45, 0.0, 1.0); // gentle: a loud master keeps uLow high
  // the low end folds space: mirror the ground plane into wedges
  p.xz = mix(p.xz, kaleido(p.xz, 5.0), fold * 0.35);
  float s = p_size * (1.0 + uKick * uStrength * 0.15);
  float m = smoothstep(0.0, 1.0, p_morph);
  float dA = m < 0.999 ? formSDF(gFa, p, s, fold) : 0.0;
  float dB = m > 0.001 ? formSDF(gFb, p, s, fold) : 0.0;
  return m < 0.001 ? dA : m > 0.999 ? dB : mix(dA, dB, m);
}
vec3 calcNormal(vec3 p) {
  const vec2 e = vec2(1.0, -1.0) * 0.0012;
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}
vec3 env(vec3 r) {
  float y = r.y * 0.5 + 0.5;
  vec3 c = mix(vec3(0.0), vec3(0.05, 0.06, 0.09), y);
  c += spectral(atan(r.z, r.x) / TAU * 2.0 + p_hue + uTime * 0.01) * smoothstep(0.05, 0.0, abs(r.y - 0.18)) * 0.9;
  c += vivivPal(p_hue + 0.3) * smoothstep(0.08, 0.0, abs(r.y + 0.35)) * 0.25;
  c += vec3(1.0) * pow(max(dot(r, normalize(vec3(0.5, 0.8, 0.3))), 0.0), 48.0) * 2.5;
  c += vec3(0.22, 0.26, 0.36) * smoothstep(0.25, 1.0, r.y);
  c += vivivPal(p_hue + 0.6) * pow(max(dot(r, normalize(vec3(-0.7, 0.2, -0.5))), 0.0), 6.0) * 0.5;
  return c;
}
vec4 node(vec2 uv, vec2 p) {
  float sec = floor(uSection + 0.5) * p_follow;
  gFa = int(mod(p_form + sec, 8.0)); gFb = int(mod(p_form2 + sec, 8.0));
  // the tesseract's 16 corners, turned in the xw and zw planes, then projected from 4D
  float a1 = uTime * 0.3 * p_spin + uLow * uStrength * 0.4, a2 = uTime * 0.21 * p_spin;
  for (int i = 0; i < 16; i++) {
    vec4 v = vec4(float(i & 1), float((i >> 1) & 1), float((i >> 2) & 1), float((i >> 3) & 1)) * 2.0 - 1.0;
    v.xw *= rot(a1); v.zw *= rot(a2); v.xy *= rot(a1 * 0.5);
    TV[i] = v.xyz / (2.6 - v.w) * 1.3;
  }
  float ang = uTime * 0.25 * p_spin;
  vec3 ro = vec3(sin(ang) * p_dist, p_tilt, cos(ang) * p_dist);
  vec3 fw = normalize(-ro), rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw)), up = cross(fw, rt);
  vec3 rd = normalize(p.x * rt + p.y * up + 2.2 * fw);
  float t = 0.0, glow = 0.0; bool hit = false;
  for (int i = 0; i < 72; i++) {
    float d = map(ro + rd * t);
    glow += exp(-max(d, 0.0) * 18.0) * 0.012;
    if (d < 0.0015 * t) { hit = true; break; }
    t += d * 0.8;
    if (t > 22.0) break;
  }
  vec3 c = vec3(0.0);
  float hi = uHigh * uStrength;
  if (hit) {
    vec3 pos = ro + rd * t, n = calcNormal(pos), v = -rd;
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    vec3 rf = reflect(rd, n);
    int mat = int(p_material + 0.5);
    if (mat == 0) {
      float thick = p_film + hi * 0.45 + dot(n, vec3(0.3, 0.6, 0.2)) * 0.3;
      c = spectral(thick * 2.0 + (1.0 - dot(n, v)) * 1.5 + p_hue) * (0.18 + 0.7 * fres + 0.25 * max(dot(n, normalize(vec3(0.5, 0.8, 0.3))), 0.0));
      c += env(rf) * 0.35 * (0.3 + fres);
    } else if (mat == 1) {
      c = env(rf) * vec3(0.92, 0.94, 1.0) * (0.85 + 0.6 * fres);
      c += spectral(dot(n, vec3(0.0, 1.0, 0.0)) + p_hue + hi * 0.3) * 0.08;
    } else {
      vec3 rr = refract(rd, n, 1.0 / 1.45);
      c = env(rr) * 0.6 * vivivPal(p_hue + 0.1) + env(rf) * (0.15 + fres * 0.9);
      c += vivivPal(p_hue + 0.5) * fres * 0.25 * (1.0 + hi);
    }
    c *= exp(-t * 0.04);
  }
  c += vivivPal(p_hue + 0.2) * glow * p_glow * (0.5 + uRms * uStrength * 0.5);
  c *= 1.0 - smoothstep(0.6, 1.8, length(p)) * 0.5;
  return vec4(rolloff(c, 0.25), 1.0);
}`;

const PARAMS_3D = (form: number, material = 0): ParamDef[] => [
  MODE('form', 'Form', FORMS_3D, form), MODE('form2', 'Second form', FORMS_3D, (form + 1) % 8),
  P('morph', 'Morph', 0, 1, 0), MODE('material', 'Material', MATERIALS, material),
  P('size', 'Size', 0.3, 2, 1), P('fold', 'Fold', 0, 1, 0.1), P('repeat', 'Repeat', 0, 1, 0, { int: true, options: ['Off', 'On'] }),
  P('spin', 'Spin', -2, 2, 0.4), P('dist', 'Distance', 2, 8, 3.4), P('tilt', 'Camera height', -3, 3, 1.3),
  P('film', 'Film thickness', 0, 2, 0.4), P('hue', 'Hue', 0, 1, 0.55), P('glow', 'Glow', 0, 3, 0.6),
  P('follow', 'Follow sections', 0, 1, 0, { int: true, options: ['Off', 'On'] }),
];

const ray3d = (kind: string, name: string, form: number, line: string, material = 0): NodeDef => ({
  kind, name, family: 'sacred', inputs: [], line, params: PARAMS_3D(form, material), glsl: RAY_GLSL,
  xy: [['morph', 'fold'], ['spin', 'dist']],
});

export const SACRED_NODES: NodeDef[] = [
  line2d('seed', 'Seed of Life', 0, 'Seven circles drawing in round a centre; morphs or nests into any other figure.'),
  line2d('flower', 'Flower of Life', 1, 'Nineteen overlapping circles in their ring, drawn ring by ring.'),
  line2d('metatron', 'Metatron\'s Cube', 2, 'Thirteen circles, then the 78 lines between their centres, drawn in.'),
  line2d('sriyantra', 'Sri Yantra', 3, 'Nine interlocking triangles (an approximation), two circles and the square gate.'),
  line2d('vesica', 'Vesica piscis', 4, 'Two circles through each other\'s centres, the lens between them and its axes.'),
  line2d('spiral', 'Golden spiral', 5, 'A golden rectangle cut into squares (the phi grid), with the spiral of quarter arcs.'),
  line2d('mandala', 'Mandala', 6, 'An n-fold mandala of circles, petals and spokes.'),
  ray3d('platonic', 'Platonic solid', 3, 'The five Platonic solids (raymarched) in thin film, chrome or glass; morphs between them.'),
  ray3d('torus3d', 'Torus', 5, 'A raymarched torus; repeat makes a tunnel of them.', 1),
  ray3d('tesseract', 'Tesseract', 6, 'A hypercube turning in 4D, its edges projected into 3D as glowing struts.', 1),
  ray3d('kifs', 'KIFS fractal', 7, 'A kaleidoscopic IFS fractal: space folded, turned and scaled eight times; the low end folds it further.', 2),
];

registerNodes(SACRED_NODES);
