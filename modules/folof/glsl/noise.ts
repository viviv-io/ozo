// folof's noise library: GLSL ES 3.00 chunks you can include in any shader. Each chunk is a string with its own
// guard name; `withNoise(src, ['simplex3', 'fbm'])` (see include.ts) pastes the chunks a shader needs, dependencies
// first, once each.
//
// Where the maths comes from (every function here is written for folof; none is copied from another file):
//   - Value noise and the quintic fade: textbook lattice noise; fade 6t^5-15t^4+10t^3 from Ken Perlin, "Improving
//     Noise" (SIGGRAPH 2002), https://mrl.cs.nyu.edu/~perlin/paper445.pdf
//   - Classic Perlin gradient noise: Ken Perlin, "An Image Synthesizer" (SIGGRAPH 1985).
//   - Improved Perlin: Perlin 2002 (above): 12 cube-edge gradients and the quintic fade.
//   - Simplex noise: Ken Perlin's simplex grid (2001), explained by Stefan Gustavson, "Simplex noise demystified"
//     (2005), https://itn-web.it.liu.se/~stegu76/simplexnoise/simplexnoise.pdf. The permutation-polynomial hash
//     (mod289, permute) is the idea in Ashima Arts / Stefan Gustavson's webgl-noise (MIT licence,
//     https://github.com/ashima/webgl-noise and https://github.com/stegu/webgl-noise). Written again here from the
//     papers; the MIT notice is in CREDITS.md anyway, out of respect.
//   - Worley / cellular noise: Steven Worley, "A Cellular Texture Basis Function" (SIGGRAPH 1996).
//   - fBm, ridged multifractal: F. K. Musgrave, "Texturing and Modeling: A Procedural Approach" (1994/2003).
//   - Domain warping: Inigo Quilez, "Domain warping" (2002), https://iquilezles.org/articles/warp/
//   - Curl noise: Robert Bridson et al., "Curl-Noise for Procedural Fluid Flow" (SIGGRAPH 2007).
//   - Tileable (periodic) noise: wrap the lattice coordinates with mod(cell, period), as in Perlin's own pnoise.
//   - The integer hash (pcg-style): Mark Jarzynski and Marc Olano, "Hash Functions for GPU Rendering" (JCGT 2020),
//     https://jcgt.org/published/0009/03/02/
// Every chunk returns values roughly in -1..1 (noise) or 0..1 (cells, fbm01), as its comment says.

export interface NoiseChunk {
  id: string;
  name: string;
  /** What it gives, in plain words. */
  line: string;
  needs: string[];
  glsl: string;
  /** Who the maths comes from. */
  credit: string;
  link?: string;
}

const HASH = /* glsl */ `
// pcg-style integer hashes (Jarzynski & Olano 2020): no sin(), stable on every GPU.
uint fl_pcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
uvec2 fl_pcg2(uvec2 v) { v = v * 1664525u + 1013904223u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; return v; }
uvec3 fl_pcg3(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
uvec4 fl_pcg4(uvec4 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; v ^= v >> 16u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; return v; }
const float FL_U = 1.0 / 4294967295.0;
float fl_hash11(float p) { return float(fl_pcg(uint(int(floor(p))))) * FL_U; }
float fl_hash21(vec2 p) { return float(fl_pcg2(uvec2(ivec2(floor(p)))).x) * FL_U; }
vec2 fl_hash22(vec2 p) { return vec2(fl_pcg2(uvec2(ivec2(floor(p))))) * FL_U; }
float fl_hash31(vec3 p) { return float(fl_pcg3(uvec3(ivec3(floor(p)))).x) * FL_U; }
vec3 fl_hash33(vec3 p) { return vec3(fl_pcg3(uvec3(ivec3(floor(p))))) * FL_U; }
vec4 fl_hash44(vec4 p) { return vec4(fl_pcg4(uvec4(ivec4(floor(p))))) * FL_U; }
vec2 fl_fade(vec2 t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
vec3 fl_fade(vec3 t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
`;

const VALUE = /* glsl */ `
// Value noise: random heights on the lattice, blended with the quintic fade. -1..1.
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fl_fade(fract(p));
  float a = fl_hash21(i), b = fl_hash21(i + vec2(1, 0)), c = fl_hash21(i + vec2(0, 1)), d = fl_hash21(i + vec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y) * 2.0 - 1.0;
}
float valueNoise(vec3 p) {
  vec3 i = floor(p), f = fl_fade(fract(p));
  float n000 = fl_hash31(i), n100 = fl_hash31(i + vec3(1,0,0)), n010 = fl_hash31(i + vec3(0,1,0)), n110 = fl_hash31(i + vec3(1,1,0));
  float n001 = fl_hash31(i + vec3(0,0,1)), n101 = fl_hash31(i + vec3(1,0,1)), n011 = fl_hash31(i + vec3(0,1,1)), n111 = fl_hash31(i + vec3(1,1,1));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z) * 2.0 - 1.0;
}
`;

const PERLIN = /* glsl */ `
// Classic Perlin (1985): a random unit gradient per lattice point, dotted with the offset, faded. About -1..1.
vec2 fl_grad2(vec2 i) { float a = fl_hash21(i) * 6.2831853; return vec2(cos(a), sin(a)); }
float perlin(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = fl_fade(f);
  float a = dot(fl_grad2(i), f), b = dot(fl_grad2(i + vec2(1, 0)), f - vec2(1, 0));
  float c = dot(fl_grad2(i + vec2(0, 1)), f - vec2(0, 1)), d = dot(fl_grad2(i + vec2(1, 1)), f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.4142;
}
// Tileable classic Perlin: the lattice wraps every 'period' cells, so the picture tiles seamlessly.
float perlinTile(vec2 p, vec2 period) {
  vec2 i = floor(p), f = fract(p), u = fl_fade(f);
  vec2 i0 = mod(i, period), i1 = mod(i + 1.0, period);
  float a = dot(fl_grad2(i0), f), b = dot(fl_grad2(vec2(i1.x, i0.y)), f - vec2(1, 0));
  float c = dot(fl_grad2(vec2(i0.x, i1.y)), f - vec2(0, 1)), d = dot(fl_grad2(i1), f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.4142;
}
`;

const IMPROVED = /* glsl */ `
// Improved Perlin (2002): 12 cube-edge gradients picked by hash, quintic fade. About -1..1.
float fl_g3(vec3 i, vec3 f) {
  uint h = fl_pcg3(uvec3(ivec3(i))).x % 12u;
  vec3 g = h < 4u ? vec3(h == 0u || h == 2u ? 1.0 : -1.0, h < 2u ? 1.0 : -1.0, 0.0)
         : h < 8u ? vec3(h == 4u || h == 6u ? 1.0 : -1.0, 0.0, h < 6u ? 1.0 : -1.0)
         : vec3(0.0, h == 8u || h == 10u ? 1.0 : -1.0, h < 10u ? 1.0 : -1.0);
  return dot(g, f);
}
float improvedPerlin(vec3 p) {
  vec3 i = floor(p), f = fract(p), u = fl_fade(f);
  return mix(mix(mix(fl_g3(i, f), fl_g3(i + vec3(1,0,0), f - vec3(1,0,0)), u.x),
                 mix(fl_g3(i + vec3(0,1,0), f - vec3(0,1,0)), fl_g3(i + vec3(1,1,0), f - vec3(1,1,0)), u.x), u.y),
             mix(mix(fl_g3(i + vec3(0,0,1), f - vec3(0,0,1)), fl_g3(i + vec3(1,0,1), f - vec3(1,0,1)), u.x),
                 mix(fl_g3(i + vec3(0,1,1), f - vec3(0,1,1)), fl_g3(i + vec3(1,1,1), f - vec3(1,1,1)), u.x), u.y), u.z);
}
// Tileable in time: loop z over 'period' (a seamless loop for Canvas renders: z = t / loop * period).
float improvedPerlinTile(vec3 p, vec3 period) {
  vec3 i = floor(p), f = fract(p), u = fl_fade(f);
  vec3 a = mod(i, period), b = mod(i + 1.0, period);
  return mix(mix(mix(fl_g3(a, f), fl_g3(vec3(b.x, a.y, a.z), f - vec3(1,0,0)), u.x),
                 mix(fl_g3(vec3(a.x, b.y, a.z), f - vec3(0,1,0)), fl_g3(vec3(b.x, b.y, a.z), f - vec3(1,1,0)), u.x), u.y),
             mix(mix(fl_g3(vec3(a.x, a.y, b.z), f - vec3(0,0,1)), fl_g3(vec3(b.x, a.y, b.z), f - vec3(1,0,1)), u.x),
                 mix(fl_g3(vec3(a.x, b.y, b.z), f - vec3(0,1,1)), fl_g3(b, f - vec3(1,1,1)), u.x), u.y), u.z);
}
`;

const SIMPLEX = /* glsl */ `
// Simplex noise (Perlin 2001; Gustavson 2005): skew to a triangle/tetrahedron grid, sum radial falloffs. About -1..1.
float simplex(vec2 p) {
  const float F2 = 0.36602540378, G2 = 0.2113248654;
  vec2 i = floor(p + dot(p, vec2(F2))), x0 = p - i + dot(i, vec2(G2));
  vec2 o = x0.x > x0.y ? vec2(1, 0) : vec2(0, 1);
  vec2 x1 = x0 - o + G2, x2 = x0 - 1.0 + 2.0 * G2;
  vec3 w = max(0.5 - vec3(dot(x0, x0), dot(x1, x1), dot(x2, x2)), 0.0); w = w * w; w = w * w;
  vec3 d = vec3(dot(fl_grad2(i), x0), dot(fl_grad2(i + o), x1), dot(fl_grad2(i + 1.0), x2));
  return 70.0 * dot(w, d);
}
vec3 fl_grad3(vec3 i) { vec3 h = fl_hash33(i) * 2.0 - 1.0; return normalize(h + 1e-5); }
float simplex(vec3 p) {
  const float F3 = 1.0 / 3.0, G3 = 1.0 / 6.0;
  vec3 i = floor(p + dot(p, vec3(F3))), x0 = p - i + dot(i, vec3(G3));
  vec3 g = step(x0.yzx, x0.xyz), l = 1.0 - g;
  vec3 i1 = min(g, l.zxy), i2 = max(g, l.zxy);
  vec3 x1 = x0 - i1 + G3, x2 = x0 - i2 + 2.0 * G3, x3 = x0 - 0.5;
  vec4 w = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0); w = w * w; w = w * w;
  vec4 d = vec4(dot(fl_grad3(i), x0), dot(fl_grad3(i + i1), x1), dot(fl_grad3(i + i2), x2), dot(fl_grad3(i + 1.0), x3));
  return 32.0 * dot(w, d);
}
// 4D: space plus time, so a 3D field can evolve without sliding (use w = time).
vec4 fl_grad4(vec4 i) { vec4 h = fl_hash44(i) * 2.0 - 1.0; return normalize(h + 1e-5); }
float simplex(vec4 p) {
  const float F4 = 0.309016994, G4 = 0.138196601;
  vec4 i = floor(p + dot(p, vec4(F4))), x0 = p - i + dot(i, vec4(G4));
  // rank each component to find which simplex we are in (the ordering trick from Gustavson's paper)
  vec4 rank; vec3 isX = step(x0.yzw, x0.xxx), isYZ = step(x0.zww, x0.yyz);
  rank.x = isX.x + isX.y + isX.z; rank.yzw = 1.0 - isX;
  rank.y += isYZ.x + isYZ.y; rank.zw += 1.0 - isYZ.xy; rank.z += isYZ.z; rank.w += 1.0 - isYZ.z;
  vec4 i3 = clamp(rank, 0.0, 1.0), i2 = clamp(rank - 1.0, 0.0, 1.0), i1 = clamp(rank - 2.0, 0.0, 1.0);
  vec4 x1 = x0 - i1 + G4, x2 = x0 - i2 + 2.0 * G4, x3 = x0 - i3 + 3.0 * G4, x4 = x0 - 1.0 + 4.0 * G4;
  vec3 w0 = max(0.6 - vec3(dot(x0, x0), dot(x1, x1), dot(x2, x2)), 0.0);
  vec2 w1 = max(0.6 - vec2(dot(x3, x3), dot(x4, x4)), 0.0);
  w0 = w0 * w0; w0 = w0 * w0; w1 = w1 * w1; w1 = w1 * w1;
  return 27.0 * (dot(w0, vec3(dot(fl_grad4(i), x0), dot(fl_grad4(i + i1), x1), dot(fl_grad4(i + i2), x2)))
               + dot(w1, vec2(dot(fl_grad4(i + i3), x3), dot(fl_grad4(i + 1.0), x4))));
}
`;

const WORLEY = /* glsl */ `
// Worley / cellular (1996): distance to the nearest scattered point (F1) and the second nearest (F2). 0..~1.
vec2 worley(vec2 p, float jitter) {
  vec2 i = floor(p), f = fract(p); vec2 d = vec2(8.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = vec2(x, y), o = fl_hash22(i + c) * jitter;
    float r = length(c + o - f);
    if (r < d.x) { d.y = d.x; d.x = r; } else if (r < d.y) d.y = r;
  }
  return d;
}
vec2 worley(vec3 p, float jitter) {
  vec3 i = floor(p), f = fract(p); vec2 d = vec2(8.0);
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = vec3(x, y, z), o = fl_hash33(i + c) * jitter;
    float r = length(c + o - f);
    if (r < d.x) { d.y = d.x; d.x = r; } else if (r < d.y) d.y = r;
  }
  return d;
}
// Tileable cells: points wrap every 'period' cells.
vec2 worleyTile(vec2 p, vec2 period, float jitter) {
  vec2 i = floor(p), f = fract(p); vec2 d = vec2(8.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = vec2(x, y), o = fl_hash22(mod(i + c, period)) * jitter;
    float r = length(c + o - f);
    if (r < d.x) { d.y = d.x; d.x = r; } else if (r < d.y) d.y = r;
  }
  return d;
}
`;

const FBM = /* glsl */ `
// fBm (Musgrave): octaves of simplex, each at double frequency and 'gain' the amplitude. About -1..1.
float fbm(vec2 p, int octaves, float lacunarity, float gain) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) { if (i >= octaves) break; s += a * simplex(p); n += a; p = p * lacunarity + vec2(17.1, 9.2); a *= gain; }
  return s / n;
}
float fbm(vec3 p, int octaves, float lacunarity, float gain) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) { if (i >= octaves) break; s += a * simplex(p); n += a; p = p * lacunarity + vec3(17.1, 9.2, 3.7); a *= gain; }
  return s / n;
}
float fbm(vec2 p) { return fbm(p, 5, 2.0, 0.5); }
float fbm(vec3 p) { return fbm(p, 5, 2.0, 0.5); }
// Ridged multifractal: sharp crests where the noise crosses zero; each octave weighted by the last. 0..1.
float ridged(vec2 p, int octaves, float lacunarity, float gain) {
  float s = 0.0, a = 0.5, w = 1.0, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float r = 1.0 - abs(simplex(p)); r *= r; r *= w; w = clamp(r * 2.0, 0.0, 1.0);
    s += a * r; n += a; p = p * lacunarity + vec2(5.3, 1.7); a *= gain;
  }
  return s / n;
}
float ridged(vec3 p, int octaves, float lacunarity, float gain) {
  float s = 0.0, a = 0.5, w = 1.0, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float r = 1.0 - abs(simplex(p)); r *= r; r *= w; w = clamp(r * 2.0, 0.0, 1.0);
    s += a * r; n += a; p = p * lacunarity + vec3(5.3, 1.7, 2.9); a *= gain;
  }
  return s / n;
}
`;

const WARP = /* glsl */ `
// Domain warp (Quilez): bend the coordinates with fBm, then bend them again; returns the twice-warped fBm, -1..1,
// and the two warp vectors in q and r for colouring.
float domainWarp(vec2 p, float amount, float t, out vec2 q, out vec2 r) {
  q = vec2(fbm(vec3(p, t * 0.11)), fbm(vec3(p + vec2(5.2, 1.3), t * 0.11)));
  r = vec2(fbm(vec3(p + amount * q + vec2(1.7, 9.2), t * 0.13)), fbm(vec3(p + amount * q + vec2(8.3, 2.8), t * 0.13)));
  return fbm(vec3(p + amount * r, t * 0.07));
}
float domainWarp(vec2 p, float amount, float t) { vec2 q, r; return domainWarp(p, amount, t, q, r); }
`;

const CURL = /* glsl */ `
// Curl noise (Bridson 2007): the curl of a noise potential, a swirling flow with no sinks or sources. Use it to move
// texture lookups or particles. Returns a 2D velocity, roughly unit scale.
vec2 curl(vec2 p, float t) {
  const float e = 0.01;
  float n1 = simplex(vec3(p + vec2(0, e), t)), n2 = simplex(vec3(p - vec2(0, e), t));
  float n3 = simplex(vec3(p + vec2(e, 0), t)), n4 = simplex(vec3(p - vec2(e, 0), t));
  return vec2(n1 - n2, -(n3 - n4)) / (2.0 * e) * 0.1;
}
vec3 curl(vec3 p, float t) {
  const float e = 0.01;
  vec3 dx = vec3(e, 0, 0), dy = vec3(0, e, 0), dz = vec3(0, 0, e);
  vec4 o1 = vec4(0.0, 31.4, 0.0, t), o2 = vec4(17.7, 0.0, 9.1, t), o3 = vec4(4.3, 12.9, 27.0, t);
  float ax = simplex(vec4(p + dy, t) + o3) - simplex(vec4(p - dy, t) + o3) - (simplex(vec4(p + dz, t) + o2) - simplex(vec4(p - dz, t) + o2));
  float ay = simplex(vec4(p + dz, t) + o1) - simplex(vec4(p - dz, t) + o1) - (simplex(vec4(p + dx, t) + o3) - simplex(vec4(p - dx, t) + o3));
  float az = simplex(vec4(p + dx, t) + o2) - simplex(vec4(p - dx, t) + o2) - (simplex(vec4(p + dy, t) + o1) - simplex(vec4(p - dy, t) + o1));
  return vec3(ax, ay, az) / (2.0 * e) * 0.1;
}
`;

const LOOP = /* glsl */ `
// Seamless time loops: walk a circle through 4D noise, so t = 0 and t = 1 meet exactly (Canvas loops).
float loopNoise(vec2 p, float phase, float radius) {
  float a = phase * 6.2831853;
  return simplex(vec4(p, radius * cos(a), radius * sin(a)));
}
float loopFbm(vec2 p, float phase, float radius) {
  float a = phase * 6.2831853; vec2 c = radius * vec2(cos(a), sin(a));
  float s = 0.0, amp = 0.5, n = 0.0;
  for (int i = 0; i < 5; i++) { s += amp * simplex(vec4(p, c)); n += amp; p = p * 2.0 + 13.7; c *= 1.0; amp *= 0.5; }
  return s / n;
}
`;

export const NOISE: NoiseChunk[] = [
  { id: 'hash', name: 'Hashes', line: 'Integer hashes: random numbers from a position, no sin(), stable everywhere.', needs: [], glsl: HASH, credit: 'Jarzynski and Olano, Hash Functions for GPU Rendering (2020)', link: 'https://jcgt.org/published/0009/03/02/' },
  { id: 'value', name: 'Value noise', line: 'Random heights on a grid, blended smooth. Soft and blobby.', needs: ['hash'], glsl: VALUE, credit: 'Lattice value noise; quintic fade from Ken Perlin (2002)', link: 'https://mrl.cs.nyu.edu/~perlin/paper445.pdf' },
  { id: 'perlin', name: 'Perlin (classic)', line: 'Gradient noise: smoother hills than value noise. Tileable version too.', needs: ['hash'], glsl: PERLIN, credit: 'Ken Perlin, An Image Synthesizer (1985)' },
  { id: 'improved', name: 'Perlin (improved)', line: 'The 2002 version: cube-edge gradients, fewer grid artefacts; loops in time.', needs: ['hash'], glsl: IMPROVED, credit: 'Ken Perlin, Improving Noise (2002)', link: 'https://mrl.cs.nyu.edu/~perlin/paper445.pdf' },
  { id: 'simplex', name: 'Simplex 2D/3D/4D', line: 'Triangle-grid noise: cheaper in 3D and 4D, no grid look. 4D = space plus time.', needs: ['hash', 'perlin'], glsl: SIMPLEX, credit: 'Ken Perlin (2001); Stefan Gustavson, Simplex noise demystified (2005); idea of webgl-noise by Ashima Arts and Stefan Gustavson (MIT)', link: 'https://github.com/stegu/webgl-noise' },
  { id: 'worley', name: 'Worley / cellular', line: 'Distance to scattered points: cells, cracks, scales, foam. Tileable too.', needs: ['hash'], glsl: WORLEY, credit: 'Steven Worley, A Cellular Texture Basis Function (1996)' },
  { id: 'fbm', name: 'fBm and ridged', line: 'Octaves stacked: clouds and smoke (fBm), mountain crests and lightning (ridged).', needs: ['simplex'], glsl: FBM, credit: 'F. K. Musgrave, Texturing and Modeling (1994)' },
  { id: 'warp', name: 'Domain warp', line: 'Noise bending the coordinates of more noise: marble, smoke, nebulae.', needs: ['fbm'], glsl: WARP, credit: 'Inigo Quilez, Domain warping', link: 'https://iquilezles.org/articles/warp/' },
  { id: 'curl', name: 'Curl noise', line: 'A swirling flow with no sinks: move feeds and particles along it.', needs: ['simplex'], glsl: CURL, credit: 'Bridson, Hourihan and Nordenstam, Curl-Noise for Procedural Fluid Flow (2007)' },
  { id: 'loop', name: 'Loop noise', line: 'A circle through 4D noise: the last frame meets the first. For Canvas loops.', needs: ['simplex'], glsl: LOOP, credit: 'Periodic sampling of 4D simplex noise (a common technique)' },
];

const byId = new Map(NOISE.map((c) => [c.id, c]));

/** The chunks for these ids and everything they need, dependencies first, each once. Throws on an unknown id. */
export function noiseChunks(ids: readonly string[]): NoiseChunk[] {
  const out: NoiseChunk[] = [], seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    const c = byId.get(id);
    if (!c) throw new Error(`folof: no noise chunk "${id}"`);
    seen.add(id);
    c.needs.forEach(visit);
    out.push(c);
  };
  ids.forEach(visit);
  return out;
}

/** GLSL text of these chunks (and their needs). */
export function noiseGlsl(ids: readonly string[]): string {
  return noiseChunks(ids).map((c) => `// -- folof noise: ${c.id}\n${c.glsl}`).join('\n');
}
