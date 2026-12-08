// folof's node kinds. Each node renders one picture (a feed) into its own texture; its inputs are other nodes' feeds.
// A node is plain data (NodeDef): ports, params (each becomes a `p_<id>` uniform), the noise chunks it needs, and a
// GLSL body that defines `vec4 node(vec2 uv, vec2 p)` (uv 0..1; p centred, -1..1 on the short side).
// Media nodes (image, video, camera, screen, canvas, text) take their picture from the page instead of a shader body.

export type Family = 'noise' | 'source' | 'effect' | 'mix' | 'feedback' | 'look' | 'sacred' | 'output';
export type MediaKind = 'image' | 'video' | 'camera' | 'screen' | 'canvas' | 'text' | 'classic';

export interface ParamDef {
  id: string;
  label: string;
  min: number;
  max: number;
  value: number;
  step?: number;
  /** Whole numbers only (a mode or a count). */
  int?: boolean;
  /** Plain words for each whole-number value (a mode switch). */
  options?: string[];
}

export interface NodeDef {
  kind: string;
  name: string;
  family: Family;
  /** One line: what it makes or does. */
  line: string;
  /** Input feed labels, up to 4 (uIn0..uIn3). */
  inputs: string[];
  params: ParamDef[];
  noise?: string[];
  glsl?: string;
  media?: MediaKind;
  /** The two most useful param pairs for XY pads. */
  xy?: [string, string][];
  /** Needs the Experimental switch (feeds from the camera or screen, the wilder looks). */
  experimental?: boolean;
  /** Hard edges (blocks, grids, type): blur shows, so the graph renders at full size with a high floor. */
  sharp?: boolean;
}

const P = (id: string, label: string, min: number, max: number, value: number, extra: Partial<ParamDef> = {}): ParamDef => ({ id, label, min, max, value, ...extra });
const MODE = (id: string, label: string, options: string[], value = 0): ParamDef => ({ id, label, min: 0, max: options.length - 1, value, int: true, options });

// ---------- noise generators ---------------------------------------------------------------------------------------

const NOISE_TYPES = ['Value', 'Perlin', 'Improved Perlin', 'Simplex', 'Worley F1', 'Worley F2-F1', 'fBm', 'Ridged', 'Domain warp', 'Curl'];

const noiseGen: NodeDef = {
  kind: 'noise', name: 'Noise', family: 'noise', inputs: [],
  line: 'Any noise from the library as a feed: pick the type, scale, speed, octaves and colour.',
  noise: ['value', 'perlin', 'improved', 'simplex', 'worley', 'fbm', 'warp', 'curl', 'loop'],
  params: [
    MODE('type', 'Type', NOISE_TYPES, 3), P('scale', 'Scale', 0.2, 12, 2.5), P('speed', 'Speed', 0, 2, 0.2),
    P('octaves', 'Octaves', 1, 8, 5, { int: true }), P('warp', 'Warp', 0, 4, 1.5), P('contrast', 'Contrast', 0.2, 3, 1),
    P('hue', 'Hue', 0, 1, 0.55), P('colour', 'Colour', 0, 1, 0.6), P('tile', 'Tile', 0, 1, 0, { int: true, options: ['Off', 'On'] }),
  ],
  xy: [['scale', 'speed'], ['warp', 'contrast']],
  glsl: /* glsl */ `
float folofNoise(int t, vec2 q, float z) {
  if (t == 0) return valueNoise(vec3(q, z));
  if (t == 1) return p_tile > 0.5 ? perlinTile(q, vec2(8.0)) : perlin(q + z);
  if (t == 2) return p_tile > 0.5 ? improvedPerlinTile(vec3(q, z), vec3(8.0)) : improvedPerlin(vec3(q, z));
  if (t == 3) return simplex(vec3(q, z));
  if (t == 4) return (p_tile > 0.5 ? worleyTile(q, vec2(8.0), 1.0).x : worley(vec3(q, z), 1.0).x) * 2.0 - 1.0;
  if (t == 5) { vec2 w = p_tile > 0.5 ? worleyTile(q, vec2(8.0), 1.0) : worley(vec3(q, z), 1.0); return (w.y - w.x) * 3.0 - 1.0; }
  if (t == 6) return fbm(vec3(q, z), int(p_octaves), 2.0, 0.5);
  if (t == 7) return ridged(vec3(q, z), int(p_octaves), 2.0, 0.5) * 2.0 - 1.0;
  if (t == 8) return domainWarp(q, p_warp, z * 8.0);
  vec2 c = curl(q, z); return length(c) * 2.0 - 1.0;
}
vec4 node(vec2 uv, vec2 p) {
  vec2 q = (p_tile > 0.5 ? uv * 8.0 : p * p_scale);
  float z = uTime * p_speed;
  float n = folofNoise(int(p_type + 0.5), q, z) * 0.5 + 0.5;
  n = clamp(pow(n, 1.0 / p_contrast), 0.0, 1.0);
  vec3 col = mix(vec3(n), vivivPal(p_hue + n * 0.6) * n, p_colour);
  return vec4(col, 1.0);
}`,
};

// ---------- media sources --------------------------------------------------------------------------------------------

const MEDIA_PARAMS = [P('zoom', 'Zoom', 0.5, 3, 1), P('x', 'Pan X', -1, 1, 0), P('y', 'Pan Y', -1, 1, 0), P('fade', 'Level', 0, 1.5, 1)];
const media = (kind: MediaKind, name: string, line: string, experimental = false): NodeDef => ({ kind, name, family: 'source', inputs: [], media: kind, line, params: MEDIA_PARAMS, xy: [['x', 'y']], experimental });

// ---------- effects --------------------------------------------------------------------------------------------------

const displace: NodeDef = {
  kind: 'displace', name: 'Displace', family: 'effect', inputs: ['Picture', 'Map'],
  line: 'Bend one feed by another: the map feed\'s colour pushes the picture\'s pixels.',
  params: [P('amount', 'Amount', 0, 0.3, 0.05), P('angle', 'Angle', 0, 6.283, 0), P('chroma', 'Colour split', 0, 0.02, 0.003)],
  xy: [['amount', 'chroma']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec3 m = texture(uIn1, uv).rgb;
  vec2 d = (m.rg - 0.5) * 2.0 * rot(p_angle) * p_amount;
  vec3 c = vec3(texture(uIn0, uv + d * (1.0 + p_chroma * 40.0)).r, texture(uIn0, uv + d).g, texture(uIn0, uv + d * (1.0 - p_chroma * 40.0)).b);
  return vec4(c, 1.0);
}`,
};

const colourGrade: NodeDef = {
  kind: 'grade', name: 'Colour', family: 'effect', inputs: ['Picture'],
  line: 'Recolour a feed: map its brightness through a palette, shift hue, set contrast and the black level.',
  params: [MODE('palette', 'Palette', ['Keep', 'viviv', 'Thin film', 'Prism', 'Mono'], 1), P('shift', 'Hue shift', 0, 1, 0), P('contrast', 'Contrast', 0.3, 3, 1.1), P('black', 'Black', 0, 0.3, 0.02), P('gain', 'Gain', 0, 3, 1)],
  xy: [['shift', 'contrast']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec3 c = texture(uIn0, uv).rgb; float l = luma(c);
  int m = int(p_palette + 0.5);
  vec3 r = m == 0 ? c : m == 1 ? vivivPal(l * 0.8 + p_shift) * l : m == 2 ? spectral(l + p_shift) * l : m == 3 ? prismRamp(fract(l + p_shift)) * l : vec3(l);
  r = pow(max(r - p_black, 0.0), vec3(p_contrast)) * p_gain;
  return vec4(rolloff(r, 0.2), 1.0);
}`,
};

const mirrorNode: NodeDef = {
  kind: 'mirror', name: 'Mirror', family: 'effect', inputs: ['Picture'],
  line: 'Flip a feed across X, Y, or both — live stills and Photomatic-style mirrors.',
  params: [MODE('axis', 'Axis', ['X', 'Y', 'Both'], 0), P('centre', 'Centre', 0.2, 0.8, 0.5)],
  xy: [['axis', 'centre']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  int ax = int(p_axis + 0.5);
  vec2 q = uv;
  if (ax == 0 || ax == 2) q.x = q.x < p_centre ? q.x : p_centre * 2.0 - q.x;
  if (ax == 1 || ax == 2) q.y = q.y < p_centre ? q.y : p_centre * 2.0 - q.y;
  return vec4(texture(uIn0, clamp(q, 0.0, 1.0)).rgb, 1.0);
}`,
};

const kaleidoNode: NodeDef = {
  kind: 'kaleido', name: 'Kaleidoscope', family: 'effect', inputs: ['Picture'],
  line: 'Fold a feed into n mirrored wedges around the centre: mandalas from anything.',
  params: [P('n', 'Wedges', 2, 16, 6, { int: true }), P('spin', 'Spin', -1, 1, 0.05), P('zoom', 'Zoom', 0.3, 3, 1)],
  xy: [['n', 'zoom']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec2 q = kaleido(p * rot(uTime * p_spin), p_n) / p_zoom;
  vec2 s = q * vec2(min(uRes.x, uRes.y) / uRes.x, min(uRes.x, uRes.y) / uRes.y) * 0.5 + 0.5;
  return vec4(texture(uIn0, s).rgb, 1.0);
}`,
};

const tileNode: NodeDef = {
  kind: 'tile', name: 'Repeat tile', family: 'effect', inputs: ['Picture'],
  line: 'Repeat a feed over and over across the frame — endless tiling with optional scroll.',
  params: [P('n', 'Repeats', 1, 12, 3, { int: true }), P('scrollX', 'Scroll X', -1, 1, 0), P('scrollY', 'Scroll Y', -1, 1, 0), P('spin', 'Spin', -0.5, 0.5, 0)],
  xy: [['n', 'spin']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  float n = max(p_n, 1.0);
  vec2 c = uv - 0.5;
  c *= rot(uTime * p_spin);
  c += 0.5;
  vec2 q = fract(c * n + vec2(p_scrollX, p_scrollY) * uTime);
  return vec4(texture(uIn0, q).rgb, 1.0);
}`,
};

const scanNode: NodeDef = {
  kind: 'scan', name: 'Scanlines', family: 'effect', inputs: ['Picture'],
  line: 'Faint horizontal lines and grain over a feed, like the stream view (theme D).',
  params: [P('period', 'Spacing', 2, 12, 4, { int: true }), P('depth', 'Depth', 0, 0.6, 0.12), P('grain', 'Grain', 0, 0.1, 0.02), P('roll', 'Roll', 0, 1, 0)],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec3 c = texture(uIn0, uv).rgb;
  vec2 f = gl_FragCoord.xy + vec2(0.0, floor(uBeat * p_period) * p_roll);
  c *= scanlines(f, p_period, p_depth);
  c += grain(gl_FragCoord.xy, uTime) * p_grain;
  return vec4(max(c, 0.0), 1.0);
}`,
};

const blurNode: NodeDef = {
  kind: 'blur', name: 'Soft blur', family: 'effect', inputs: ['Picture'],
  line: 'A cheap 9-tap soft blur and glow, for light leaks and bloom.',
  params: [P('radius', 'Radius', 0, 30, 6), P('glow', 'Glow', 0, 2, 0.4)],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec2 px = p_radius / uRes; vec3 s = vec3(0.0); float w = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { float k = x == 0 && y == 0 ? 4.0 : (x == 0 || y == 0 ? 2.0 : 1.0); s += texture(uIn0, uv + vec2(x, y) * px).rgb * k; w += k; }
  vec3 b = s / w; vec3 c = texture(uIn0, uv).rgb;
  return vec4(c + (b - c) * min(1.0, p_radius / 6.0) + b * p_glow * 0.25, 1.0);
}`,
};

// ---------- mixing ---------------------------------------------------------------------------------------------------

const BLEND_MODES = ['Mix', 'Add', 'Screen', 'Multiply', 'Difference', 'Luma key', 'Overlay', 'Lighten'];
const blend: NodeDef = {
  kind: 'blend', name: 'Blend', family: 'mix', inputs: ['A', 'B', 'Mask'],
  line: 'Two feeds into one: mix, add, screen, multiply, difference, luma key (Shader Lab\'s melds), overlay, lighten. An optional mask feed picks where.',
  params: [MODE('mode', 'Mode', BLEND_MODES, 0), P('amount', 'Amount', 0, 1, 0.5), P('useMask', 'Use mask', 0, 1, 0, { int: true, options: ['Off', 'On'] })],
  xy: [['amount', 'mode']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec3 a = texture(uIn0, uv).rgb, b = texture(uIn1, uv).rgb; int m = int(p_mode + 0.5);
  vec3 r = m == 0 ? b : m == 1 ? a + b : m == 2 ? 1.0 - (1.0 - a) * (1.0 - b) : m == 3 ? a * b : m == 4 ? abs(a - b)
         : m == 5 ? mix(b, a, smoothstep(0.2, 0.6, luma(a))) : m == 6 ? mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(0.5, a)) : max(a, b);
  float k = p_amount * (p_useMask > 0.5 ? luma(texture(uIn2, uv).rgb) : 1.0);
  return vec4(mix(a, r, k), 1.0);
}`,
};

// ---------- feedback -------------------------------------------------------------------------------------------------

const feedback: NodeDef = {
  kind: 'feedback', name: 'Feedback', family: 'feedback', inputs: ['In'],
  line: 'Ping-pong feedback (Holo and iris): last frame zooms, turns, drifts along a noise flow and fades; the input is laid on top.',
  noise: ['simplex'],
  params: [P('decay', 'Decay', 0.7, 0.995, 0.94), P('zoom', 'Zoom', -0.03, 0.03, 0.006), P('turn', 'Turn', -0.03, 0.03, 0.002), P('flow', 'Flow', 0, 0.01, 0.002), P('mix', 'Input', 0, 1, 0.25), P('hue', 'Hue drift', 0, 0.05, 0)],
  xy: [['zoom', 'turn'], ['decay', 'flow']],
  glsl: /* glsl */ `
vec3 hueTurn(vec3 c, float a) { const vec3 k = vec3(0.57735); float ca = cos(a); return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca); }
vec4 node(vec2 uv, vec2 p) {
  vec2 c = uv - 0.5; c *= vec2(uRes.x / uRes.y, 1.0);
  c = c * rot(p_turn) * (1.0 - p_zoom);
  vec2 fl = vec2(simplex(vec3(p * 1.3, uTime * 0.1)), simplex(vec3(p * 1.3 + 7.1, uTime * 0.1)));
  vec2 s = c / vec2(uRes.x / uRes.y, 1.0) + 0.5 + fl * p_flow;
  vec3 prev = texture(uPrev, s).rgb * p_decay;
  prev = hueTurn(prev, p_hue * TAU);
  vec3 inp = texture(uIn0, uv).rgb;
  return vec4(rolloff(max(prev, inp * p_mix) + inp * p_mix * 0.5, 0.15), 1.0);
}`,
};

// ---------- looks (shaders learned from ozo's own) ------------------------------------------------------------------

const foil: NodeDef = {
  kind: 'foil', name: 'Foil smear', family: 'look', inputs: [],
  line: 'Holo\'s foil smear: soft diagonal thin-film streaks in patches, sliding along the light, smeared by feedback.',
  noise: ['simplex', 'fbm'],
  params: [P('angle', 'Light angle', 0, 6.283, 0.7), P('smear', 'Smear', 0, 3, 1.2), P('spread', 'Spread', 0, 3, 1), P('shimmer', 'Shimmer', 0, 3, 1), P('decay', 'Trail', 0.8, 0.99, 0.95), P('sat', 'Saturation', 0, 1.5, 0.9)],
  xy: [['smear', 'shimmer'], ['angle', 'spread']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec2 dir = vec2(cos(p_angle), sin(p_angle)), perp = vec2(-dir.y, dir.x);
  vec2 fl = vec2(simplex(vec3(p * 0.6, uTime * 0.05)), simplex(vec3(p * 0.6 + 3.7, uTime * 0.05)));
  vec2 off = -dir * 0.0018 * (1.0 + uRms * 2.0) + fl * 0.0025;
  vec3 c = texture(uPrev, uv + off / vec2(uRes.x / uRes.y, 1.0) * 0.5).rgb * p_decay;
  float across = dot(p, perp), along = dot(p, dir);
  float streak = fbm(vec3(across * 1.4, along * 0.2 + uTime * 0.05, 0.0), 3, 2.0, 0.5) * 0.5 + 0.5;
  float patchy = smoothstep(0.1, 0.8, fbm(vec3(p * 0.5, uTime * 0.02), 3, 2.0, 0.5) * 0.5 + 0.5 + fl.x * 0.4);
  vec3 f = spectral(across * 0.45 * p_spread + streak * 0.9 + uTime * 0.02 * p_shimmer * (1.0 + uHigh * 3.0 * uStrength));
  f = mix(vec3(luma(f)), f, p_sat);
  c += f * patchy * p_smear * (0.012 + uRms * 0.03 * uStrength + uHigh * 0.05 * uStrength);
  return vec4(min(c, vec3(3.0)), 1.0);
}`,
};

const irisRing: NodeDef = {
  kind: 'iris', name: 'Iris ripple', family: 'look', inputs: [],
  line: 'iris\'s feedback warp: the field spins and flows inward, the spectrum is a glowing ring, kicks send a ripple out.',
  noise: ['simplex'],
  params: [P('swirl', 'Swirl', 0, 2, 0.8), P('zoom', 'Zoom', 0, 0.05, 0.012), P('ring', 'Ring size', 0.1, 0.6, 0.26), P('decay', 'Trail', 0.8, 0.99, 0.95), P('mirror', 'Mirror', 0, 1, 0), P('hue', 'Hue', 0, 1, 0)],
  xy: [['swirl', 'zoom'], ['ring', 'mirror']],
  glsl: /* glsl */ `
float gauss(float x, float s) { return exp(-x * x / (2.0 * s * s)); }
vec4 node(vec2 uv, vec2 p) {
  float asp = uRes.x / uRes.y; float r = max(length(p), 1e-4), a = atan(p.y, p.x);
  vec2 fl = vec2(simplex(vec3(p * 0.8, uTime * 0.06)), simplex(vec3(p * 0.8 + 5.0, uTime * 0.06)));
  a += sin(r * 4.4 - uTime * 0.55 + fl.x * 2.2) * p_swirl * 0.03;
  float kick = uKick * uStrength;
  float rr = r * (1.0 - p_zoom - kick * 0.02);
  vec2 q = vec2(cos(a), sin(a)) * rr + fl * p_swirl * 0.004;
  q = mix(q, kaleido(q, 6.0), p_mirror);
  // kick ripple: a ring travelling out
  q += normalize(q + 1e-4) * sin(r * 30.0 - uTime * 6.0) * exp(-abs(r - (1.0 - kick) * 0.9) * 8.0) * 0.006 * kick;
  vec2 s = q * 0.5 / vec2(asp, 1.0) * vec2(1.0) + 0.5;
  s = vec2(q.x / asp, q.y) * 0.5 + 0.5;
  vec3 c = texture(uPrev, s).rgb * p_decay * (0.2 + 0.8 * (1.0 - smoothstep(0.4, 1.3, r)));
  float idx = fract(a / TAU + 0.5);
  float s1 = specAt(abs(idx * 2.0 - 1.0));
  float wr = p_ring + s1 * 0.12 * (0.3 + uStrength);
  c += spectral(idx + uTime * 0.015 + p_hue) * (gauss(r - wr, 0.012) * 0.35 + gauss(r - wr, 0.07) * 0.08) * (0.4 + s1 + uKick * 0.5 * uStrength);
  c += vivivPal(0.44 + p_hue) * exp(-r * 3.6) * (0.01 + uRms * 0.08 * uStrength);
  return vec4(rolloff(c, 0.24), 1.0);
}`,
};

const nebula: NodeDef = {
  kind: 'nebula', name: 'Warp nebula', family: 'look', inputs: [],
  line: 'A domain-warped nebula in the viviv spectrum (the timeline backdrop grown up); the low end pushes the warp.',
  noise: ['warp'],
  params: [P('scale', 'Scale', 0.3, 4, 1.2), P('warp', 'Warp', 0, 6, 2.5), P('speed', 'Speed', 0, 1, 0.15), P('glow', 'Glow', 0, 2, 1.1), P('hue', 'Hue', 0, 1, 0), P('dark', 'Darkness', 0, 1, 0.3)],
  xy: [['warp', 'scale'], ['glow', 'dark']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec2 q, r;
  float w = p_warp * (1.0 + uLow * 1.6 * uStrength);
  float n = domainWarp(p * p_scale, w, uTime * p_speed * 6.0, q, r) * 0.5 + 0.5;
  vec3 c = mix(vec3(0.016, 0.02, 0.04), vivivPal(p_hue + length(q) * 0.5 + uCentroid * 0.2 * uStrength), clamp(n * n * 1.6, 0.0, 1.0));
  c = mix(c, vivivPal(p_hue + 0.5 + r.x * 0.3), clamp(length(r) * 0.6, 0.0, 1.0) * 0.5);
  c *= pow(n, 1.0 + p_dark * 3.0) * p_glow * 3.2 * (0.8 + uRms * 0.6 * uStrength);
  return vec4(rolloff(c, 0.3), 1.0);
}`,
};

const prism: NodeDef = {
  kind: 'prism', name: 'Prism leak', family: 'look', inputs: [],
  line: 'The stream view background he called amazing: a soft diagonal rainbow beam (green, orange, magenta, violet), very blurred, fading into deep black, with faint scanlines.',
  noise: ['simplex'],
  params: [P('angle', 'Beam angle', -1.6, 1.6, -0.6), P('width', 'Width', 0.05, 1.2, 0.42), P('offset', 'Position', -1, 1, 0.05), P('glow', 'Glow', 0, 2, 1), P('hue', 'Hue shift', 0, 1, 0), P('drift', 'Drift', 0, 1, 0.3), P('scan', 'Scanlines', 0, 0.4, 0.1), P('breathe', 'Breathe', 0, 1, 0.6)],
  xy: [['angle', 'offset'], ['width', 'glow']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  float low = uLow * uStrength, high = uHigh * uStrength;
  vec2 dir = vec2(cos(p_angle), sin(p_angle)), n = vec2(-dir.y, dir.x);
  float drift = sin(uTime * 0.07) * 0.25 * p_drift + low * 0.18 * p_breathe;
  float across = dot(p, n) - p_offset - drift, along = dot(p, dir);
  float wob = simplex(vec3(along * 0.6, across * 0.4, uTime * 0.05)) * 0.12;
  float w = p_width * (1.0 + low * 0.5 * p_breathe);
  float beam = exp(-pow((across + wob) / w, 2.0));
  float core = exp(-pow((across + wob * 0.5) / (w * 0.35), 2.0));
  float t = clamp((across + w) / (2.0 * w), 0.0, 1.0);
  vec3 col = prismRamp(fract(t * 0.9 + p_hue + high * 0.25 + uCentroid * 0.1 * uStrength));
  float fall = exp(-max(0.0, abs(along) - 0.8) * 1.2);
  vec3 c = col * (beam * 0.55 + core * 0.35) * fall * p_glow;
  c += vec3(0.01, 0.008, 0.02) * beam;
  float lines = scanlines(gl_FragCoord.xy + vec2(0.0, floor(uBeat * 4.0) * uStrength), 4.0, p_scan * (1.0 + uKick * 0.6 * uStrength));
  c *= lines;
  c += grain(gl_FragCoord.xy, uTime) * 0.012;
  return vec4(rolloff(c, 0.3), 1.0);
}`,
};

const starfield: NodeDef = {
  kind: 'stars', name: 'Star drift', family: 'look', inputs: [],
  line: 'Slow star drift behind glass (the starfield background he loves): three parallax layers, highs make them twinkle, the low end draws a faint wormhole pull.',
  noise: ['hash'],
  params: [P('speed', 'Drift', 0, 1, 0.12), P('density', 'Density', 0.2, 2, 1), P('twinkle', 'Twinkle', 0, 1, 0.5), P('pull', 'Wormhole pull', 0, 1, 0.3), P('haze', 'Haze', 0, 1, 0.4), P('hue', 'Hue', 0, 1, 0.1)],
  xy: [['speed', 'pull'], ['density', 'twinkle']],
  glsl: /* glsl */ `
vec3 layer(vec2 p, float scale, float seed, float tw) {
  vec2 g = p * scale + seed * 17.0; vec2 i = floor(g), f = fract(g) - 0.5;
  float h = fl_hash21(i + seed);
  if (h > 0.12 * p_density) return vec3(0.0);
  vec2 o = fl_hash22(i * 1.7 + seed) - 0.5;
  float d = length(f - o * 0.7);
  float tws = 0.6 + 0.4 * sin(uTime * (1.0 + h * 9.0) + h * 40.0) * tw;
  return vivivPal(p_hue + h * 3.0) * (smoothstep(0.08, 0.0, d) * 0.9 + exp(-d * 18.0) * 0.25) * tws;
}
vec4 node(vec2 uv, vec2 p) {
  float r = length(p);
  float pull = p_pull * (0.3 + uLow * uStrength);
  vec2 q = p * (1.0 - pull * 0.25 * exp(-r * 2.0));
  q *= rot(pull * 0.4 * exp(-r * 1.5));
  vec3 c = vec3(0.008, 0.01, 0.02);
  float tw = p_twinkle * (0.4 + uHigh * 1.2 * uStrength);
  for (int k = 0; k < 3; k++) {
    float fk = float(k), sp = p_speed * (0.4 + fk * 0.5);
    c += layer(q + vec2(uTime * sp * 0.05, uTime * sp * 0.012), 8.0 + fk * 9.0, fk + 1.0, tw) * (1.0 - fk * 0.25);
  }
  c += vivivPal(p_hue + 0.3) * p_haze * 0.05 * exp(-r * 1.5) * (1.0 + uLow * uStrength);
  // glass: a faint diagonal sheen
  c += vec3(0.6, 0.8, 1.0) * 0.015 * smoothstep(0.6, 0.0, abs(dot(p, normalize(vec2(1.0, 0.6))) - 0.3));
  return vec4(c, 1.0);
}`,
};

const cells: NodeDef = {
  kind: 'cells', name: 'Cell foam', family: 'look', inputs: [],
  line: 'Worley foam: cells and glowing edges in thin-film colour; the mids swell the cells.',
  noise: ['worley', 'simplex'],
  params: [P('scale', 'Scale', 1, 12, 4), P('edge', 'Edge', 0.01, 0.3, 0.08), P('speed', 'Speed', 0, 1, 0.2), P('hue', 'Hue', 0, 1, 0.2), P('glow', 'Glow', 0, 2, 1)],
  xy: [['scale', 'edge']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec2 w = worley(vec3(p * p_scale * (1.0 - uMid * 0.25 * uStrength), uTime * p_speed), 1.0);
  float e = smoothstep(p_edge, 0.0, w.y - w.x);
  vec3 c = spectral(w.x * 0.8 + p_hue + uTime * 0.02) * e * p_glow + vivivPal(p_hue + w.x) * 0.06 * (1.0 - w.x);
  c *= 0.7 + uMid * 0.8 * uStrength;
  return vec4(rolloff(c, 0.3), 1.0);
}`,
};

const smoke: NodeDef = {
  kind: 'smoke', name: 'Curl smoke', family: 'look', inputs: ['Seed'],
  line: 'Smoke that flows along curl noise: the last frame is carried by the flow, the level puffs new smoke in (or the seed feed).',
  noise: ['curl', 'fbm'],
  params: [P('flow', 'Flow', 0, 0.01, 0.004), P('scale', 'Flow scale', 0.3, 4, 1.4), P('decay', 'Trail', 0.85, 0.995, 0.97), P('puff', 'Puff', 0, 1, 0.4), P('hue', 'Hue', 0, 1, 0.6)],
  xy: [['flow', 'scale'], ['puff', 'decay']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec2 v = curl(p * p_scale, uTime * 0.07) * p_flow * (1.0 + uRms * 2.0 * uStrength);
  vec3 c = texture(uPrev, uv - v / vec2(uRes.x / uRes.y, 1.0)).rgb * p_decay;
  float src = smoothstep(0.35, 0.0, length(p - vec2(sin(uTime * 0.3) * 0.5, cos(uTime * 0.23) * 0.3)));
  c += vivivPal(p_hue + uTime * 0.02) * src * p_puff * (0.02 + uRms * 0.1 * uStrength);
  c += texture(uIn0, uv).rgb * 0.05;
  return vec4(min(c, vec3(2.0)), 1.0);
}`,
};

const lightning: NodeDef = {
  kind: 'ridges', name: 'Ridge lightning', family: 'look', inputs: [],
  line: 'Ridged noise crests like slow lightning; kicks brighten them (flash-guarded: never more than three rises a second).',
  noise: ['fbm'],
  params: [P('scale', 'Scale', 0.5, 6, 2), P('sharp', 'Sharpness', 1, 12, 5), P('speed', 'Speed', 0, 1, 0.1), P('hue', 'Hue', 0, 1, 0.7), P('glow', 'Glow', 0, 2, 0.8)],
  xy: [['scale', 'sharp']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  float r = ridged(vec3(p * p_scale, uTime * p_speed), 5, 2.0, 0.5);
  float l = pow(r, p_sharp);
  vec3 c = vivivPal(p_hue + r * 0.3) * l * p_glow * (0.6 + uKick * 0.8 * uStrength + uHigh * 0.4 * uStrength);
  return vec4(rolloff(c, 0.3), 1.0);
}`,
};

const waterfall: NodeDef = {
  kind: 'waterfall', name: 'Spectrum glass', family: 'look', inputs: [],
  line: 'The spectrum as a waterfall on Holo\'s data grid: each frame scrolls up, the newest line glows at the bottom.',
  params: [P('speed', 'Scroll', 0.5, 6, 2), P('grid', 'Grid', 0, 1, 0.5), P('hue', 'Hue', 0, 1, 0), P('glow', 'Glow', 0, 2, 1)],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec2 px = 1.0 / uRes;
  vec3 c = texture(uPrev, uv - vec2(0.0, px.y * p_speed)).rgb * 0.985;
  if (uv.y < px.y * p_speed * 1.5) { float s = specAt(uv.x); c = vivivPal(p_hue + uv.x * 0.6) * s * p_glow * (0.4 + uStrength); }
  vec2 g = abs(fract(gl_FragCoord.xy / 22.0) - 0.5);
  float line = 1.0 - smoothstep(0.0, 0.035, min(g.x, g.y));
  vec3 o = c + vec3(0.55, 0.7, 1.0) * line * p_grid * (0.012 + luma(c) * 0.3);
  return vec4(o, 1.0);
}`,
};

const vapor: NodeDef = {
  kind: 'vapor', name: 'Vapor letters', family: 'look', inputs: ['Letters'],
  line: 'The viviv.io vapor heading as a shader: letters (a text feed) break up and drift upward like vapour on onsets, then reform.',
  noise: ['simplex'],
  params: [P('rise', 'Rise', 0, 0.3, 0.08), P('blur', 'Blur', 0, 0.03, 0.006), P('scatter', 'Scatter', 0, 1, 0.5), P('settle', 'Settle', 0.5, 0.99, 0.9), P('hue', 'Hue', 0, 1, 0)],
  xy: [['rise', 'scatter']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  // vapour amount: eases up on an onset, settles back (state kept in the alpha of the last frame)
  float last = texture(uPrev, vec2(0.5)).a;
  float amt = max(uOnset * uStrength * p_scatter, last * p_settle);
  float n = simplex(vec3(uv * vec2(18.0, 6.0), uTime * 0.4));
  float col = floor(uv.x * 40.0);
  float lift = amt * p_rise * (0.4 + fl_hash11(col) * 1.2);
  vec2 s = uv - vec2(n * amt * 0.02, lift);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 5; i++) { float fi = float(i) - 2.0; acc += texture(uIn0, s + vec2(fi * p_blur * amt, fi * p_blur * 0.5 * amt)).rgb; }
  acc /= 5.0;
  float mixIn = smoothstep(0.0, 1.0, uv.x);
  vec3 tint = mix(vivivPal(p_hue), vec3(1.0), 1.0 - abs(mixIn * 2.0 - 1.0));
  vec3 c = acc * tint * (1.0 - amt * 0.6);
  return vec4(c, (gl_FragCoord.x < 1.0 && gl_FragCoord.y < 1.0) ? amt : amt);
}`,
};

const shaderNode: NodeDef = {
  kind: 'shader', name: 'Custom shader', family: 'effect', inputs: ['In 0', 'In 1', 'In 2', 'In 3'],
  line: 'Your own GLSL: write vec4 node(vec2 uv, vec2 p) with every folof uniform and noise chunk to hand.',
  noise: ['value', 'perlin', 'improved', 'simplex', 'worley', 'fbm', 'warp', 'curl', 'loop'],
  params: [P('a', 'A', 0, 1, 0.5), P('b', 'B', 0, 1, 0.5), P('c', 'C', 0, 1, 0.5), P('d', 'D', 0, 1, 0.5)],
  xy: [['a', 'b'], ['c', 'd']],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec3 c = texture(uIn0, uv).rgb;
  c += vivivPal(p_a + simplex(vec3(p * 2.0, uTime * 0.2)) * p_b) * 0.2 * (1.0 + uRms * uStrength);
  return vec4(c, 1.0);
}`,
};

const output: NodeDef = {
  kind: 'output', name: 'Output', family: 'output', inputs: ['Picture'],
  line: 'What is shown (and what the Playground\'s video out port carries): a final rolloff, grain and the deep black.',
  params: [P('level', 'Level', 0, 1.5, 1), P('grain', 'Grain', 0, 0.05, 0.006), P('vignette', 'Vignette', 0, 1, 0.35)],
  glsl: /* glsl */ `
vec4 node(vec2 uv, vec2 p) {
  vec4 i = texture(uIn0, uv);
  vec3 c = i.rgb * p_level;
  c *= 1.0 - smoothstep(0.5, 1.6, length(p)) * p_vignette;
  c += grain(gl_FragCoord.xy, uTime) * p_grain;
  // alpha passes through: shown only when the runner is see-through (a stream overlay); otherwise the screen is opaque
  return vec4(clamp(c, 0.0, 1.0), clamp(i.a, 0.0, 1.0));
}`,
};

export const NODES: NodeDef[] = [
  noiseGen,
  media('image', 'Image', 'A picture you drop or pick. It stays on this device; nothing is uploaded.'),
  media('video', 'Video file', 'A video file you drop or pick, looped and muted. It stays on this device.'),
  media('camera', 'Camera', 'Your webcam, only after you press Start camera. A "camera on" mark shows while it runs; Stop ends it. Nothing is uploaded.', true),
  media('screen', 'Screen or window', 'A screen, window or tab you choose in the browser\'s own picker (where the browser allows it). Stop ends it.', true),
  media('canvas', 'Canvas', 'Any canvas on the page (Holo, another folof graph, a scope) as a feed.'),
  media('text', 'Text', 'Words drawn as a feed (for vapor letters and titles).'),
  {
    kind: 'classic', name: 'Starfield classic', family: 'source', inputs: [], media: 'classic', xy: [['speed', 'ripple']],
    line: 'The starfield app\'s sky (star drift and gravity-iris wormholes), drawn by its own portable module. Its clock runs on its own, so offline renders are not frame-exact with it.',
    params: [
      ...MEDIA_PARAMS,
      P('speed', 'Speed', 0, 2, 0.5), P('tempo', 'Follow tempo', 0, 1, 1, { int: true, options: ['Off', 'On'] }),
      P('movement', 'Drift', 0, 2, 1), P('ripple', 'Ripple', 0, 1, 0.7), P('hue', 'Hue', 0, 1, 0.2),
      P('comets', 'Comets', 0, 1, 0.5), P('bodies', 'Wormholes', 1, 3, 2, { int: true }), P('gravity', 'Gravity', 0.2, 2, 1),
      P('wormholes', 'Wormholes on', 0, 1, 1, { int: true, options: ['Off', 'On'] }),
    ],
  },
  displace, colourGrade, mirrorNode, kaleidoNode, tileNode, scanNode, blurNode, blend, feedback,
  foil, irisRing, nebula, prism, starfield, cells, smoke, lightning, waterfall, vapor, shaderNode, output,
];

const byKind = new Map(NODES.map((n) => [n.kind, n]));
/** Sacred-geometry and other node packs register here (sacred.ts). */
export function registerNodes(defs: readonly NodeDef[]): void { for (const d of defs) { if (!byKind.has(d.kind)) NODES.push(d); byKind.set(d.kind, d); } }
export function nodeDef(kind: string): NodeDef | undefined { return byKind.get(kind); }
export function defaultParams(def: NodeDef): Record<string, number> { return Object.fromEntries(def.params.map((p) => [p.id, p.value])); }
