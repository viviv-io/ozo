// folof's retro looks: CRT, old-time newsreel, VHS and a lofi "late night" grade, each an effect node over any feed
// with one Intensity knob (`amount`, 0 passes the picture through, 1 is the full look) and the finer params under it.
//
// Comfort: under Reduce Motion (uReduce) every moving part stands still (the sync bar parks, the gate weave, flicker,
// scratches, dust and tracking noise freeze on one frame), so each look has a still fallback that keeps its character.
// No look ever lifts the ground toward white: light is only ever added on top of what the feed draws, the film base
// and the CRT glass stay near black, and every look ends in a soft rolloff.
import { registerNodes, type NodeDef, type ParamDef } from './nodes';

const P = (id: string, label: string, min: number, max: number, value: number, extra: Partial<ParamDef> = {}): ParamDef => ({ id, label, min, max, value, ...extra });
const MODE = (id: string, label: string, options: string[], value = 0): ParamDef => ({ id, label, min: 0, max: options.length - 1, value, int: true, options });
const INTENSITY = P('amount', 'Intensity', 0, 1, 0.8);

/** Shared by every retro look: a still clock under Reduce Motion, a hash, and the dark-ground guard. */
const RETRO_GLSL = /* glsl */ `
float rt() { return uReduce > 0.5 ? 0.0 : uTime; }
float rh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// 1 below lo, 0 above hi (smoothstep with its edges reversed is undefined in GLSL, so never write it that way)
float fall(float hi, float lo, float x) { return 1.0 - smoothstep(lo, hi, x); }
float rh1(float x) { return fract(sin(x * 91.345) * 47453.5453); }
// Keep the ground dark: soft rolloff, and nothing above 0.92.
vec3 darkGround(vec3 c) { return min(rolloff(c, 0.35), vec3(0.92)); }
`;

export const crtNode: NodeDef = {
  kind: 'crt', name: 'CRT', family: 'effect', inputs: ['Picture'],
  line: 'A cathode-ray tube: curved glass, scanlines, an RGB shadow mask, phosphor glow, a rolling sync bar and colour bleed.',
  params: [
    INTENSITY, P('curve', 'Curvature', 0, 0.4, 0.18), P('scan', 'Scanlines', 0, 1, 0.6), MODE('mask', 'Mask', ['Aperture', 'Slot', 'Dot'], 0),
    P('maskAmt', 'Mask depth', 0, 1, 0.5), P('glow', 'Phosphor glow', 0, 2, 0.9), P('roll', 'Sync bar', 0, 1, 0.35), P('bleed', 'Chroma bleed', 0, 1, 0.4),
  ],
  xy: [['curve', 'glow'], ['scan', 'bleed']],
  glsl: /* glsl */ `${RETRO_GLSL}
vec2 bend(vec2 uv, float k) { vec2 c = uv * 2.0 - 1.0; c *= 1.0 + k * dot(c.yx, c.yx) * 0.5; return c * 0.5 + 0.5; }
vec3 maskAt(vec2 frag, int m) {
  float x = mod(frag.x, 3.0);
  vec3 ap = vec3(x < 1.0 ? 1.0 : 0.35, x >= 1.0 && x < 2.0 ? 1.0 : 0.35, x >= 2.0 ? 1.0 : 0.35);
  if (m == 0) return ap;
  if (m == 1) { float row = mod(floor(frag.y / 3.0) + floor(frag.x / 3.0), 2.0); return ap * (mod(frag.y, 3.0) < 0.5 + row ? 0.7 : 1.0); }
  vec2 cell = fract(frag / 3.0) - 0.5; return ap * (1.0 - smoothstep(0.25, 0.5, length(cell)) * 0.6);
}
vec4 node(vec2 uv, vec2 p) {
  float a = p_amount;
  vec2 q = bend(uv, p_curve * a);
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec4(0.0, 0.0, 0.0, 1.0); // the bezel: black
  float px = 1.0 / uRes.x;
  float b = p_bleed * a * 2.5;
  vec3 c = vec3(texture(uIn0, q + vec2(px * b, 0.0)).r, texture(uIn0, q).g, texture(uIn0, q - vec2(px * b, 0.0)).b);
  // phosphor glow: a cheap wide blur added back
  vec3 g = vec3(0.0);
  for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) g += texture(uIn0, q + vec2(float(i), float(j)) * 3.0 / uRes).rgb;
  c += g / 25.0 * p_glow * 0.45 * a;
  // scanlines follow the curved picture
  float line = 0.5 + 0.5 * cos(q.y * uRes.y * PI * 0.5);
  c *= mix(1.0, 0.55 + 0.45 * line, p_scan * a);
  c *= mix(vec3(1.0), maskAt(gl_FragCoord.xy, int(p_mask + 0.5)), p_maskAmt * a);
  // the rolling sync bar: a soft bright band that drifts up the tube (parked at the bottom under Reduce Motion)
  float pos = uReduce > 0.5 ? 0.08 : fract(rt() * 0.07);
  float bar = fall(0.08, 0.0, abs(q.y - pos)) * p_roll * a;
  c = c * (1.0 + bar * 0.35) + vec3(0.012) * bar;
  // the edge of the glass darkens
  vec2 e = q * (1.0 - q.yx); float vig = pow(clamp(e.x * e.y * 16.0, 0.0, 1.0), 0.25);
  c *= mix(1.0, vig, a);
  c += (rh(gl_FragCoord.xy + floor(rt() * 30.0)) - 0.5) * 0.02 * a;
  return vec4(darkGround(c), 1.0);
}`,
};

export const newsreelNode: NodeDef = {
  kind: 'newsreel', name: 'Newsreel', family: 'effect', inputs: ['Picture'],
  line: 'Old-time film: sepia or silver grain, gate weave, scratches and dust, a flickering vignette and an iris wipe.',
  params: [
    INTENSITY, MODE('tint', 'Stock', ['Sepia', 'Silver'], 0), P('grain', 'Grain', 0, 1, 0.55), P('weave', 'Gate weave', 0, 1, 0.5),
    P('scratch', 'Scratches', 0, 1, 0.5), P('dust', 'Dust', 0, 1, 0.5), P('flicker', 'Flicker', 0, 1, 0.4), P('vignette', 'Vignette', 0, 1, 0.7),
    P('iris', 'Iris', 0, 1, 1), P('irisBeat', 'Iris on the bar', 0, 1, 0, { int: true, options: ['Off', 'On'] }),
  ],
  xy: [['grain', 'scratch'], ['weave', 'flicker']],
  glsl: /* glsl */ `${RETRO_GLSL}
vec4 node(vec2 uv, vec2 p) {
  float a = p_amount, t = rt();
  float fr = floor(t * 18.0); // film runs at about 18 frames a second
  vec2 weave = (vec2(rh1(fr) - 0.5, rh1(fr + 7.0) - 0.5) * vec2(0.004, 0.006)) * p_weave * a;
  vec3 src = texture(uIn0, uv + weave).rgb;
  float l = luma(src);
  vec3 stock = p_tint < 0.5 ? vec3(1.0, 0.82, 0.58) : vec3(0.86, 0.9, 0.96);
  vec3 c = mix(src, vec3(l) * stock, a);
  c = mix(c, (c - 0.03) * 1.12, a); // crushed blacks, a little contrast
  float flick = 1.0 - (rh1(fr + 3.0) - 0.5) * 0.18 * p_flicker * a;
  c *= flick;
  // grain
  c += (rh(floor(gl_FragCoord.xy / 1.5) + fr * 13.0) - 0.5) * 0.12 * p_grain * a;
  // vertical scratches: a few thin lines that live a few frames
  for (int i = 0; i < 3; i++) {
    float s = floor(t * 4.0) + float(i) * 17.0;
    if (rh1(s) < 0.55 * p_scratch) {
      float x = rh1(s + 1.0) + (rh1(fr + float(i)) - 0.5) * 0.004;
      float w = fall(0.0015, 0.0, abs(uv.x - x));
      c = mix(c, c + vec3(0.09) * stock, w * a);
    }
  }
  // dust: dark specks and a hair now and then
  vec2 cell = floor(uv * vec2(46.0, 26.0));
  float d = rh(cell + fr * 3.1);
  if (d > 1.0 - 0.012 * p_dust) { vec2 f = fract(uv * vec2(46.0, 26.0)) - 0.5; c *= 1.0 - fall(0.25, 0.05, length(f)) * 0.8 * a; }
  // vignette (flickers with the lamp)
  float v = fall(1.55, 0.35, length(p * vec2(0.85, 1.0)));
  c *= mix(1.0, v * (0.92 + 0.08 * flick), p_vignette * a);
  // iris: a circle closing to black (on the bar, or held at the knob)
  float r = p_irisBeat > 0.5 && uReduce < 0.5 ? 0.15 + 1.6 * (1.0 - smoothstep(0.75, 1.0, uBar)) : p_iris * 1.8;
  c *= fall(r, r - 0.04, length(p));
  return vec4(darkGround(c), 1.0);
}`,
};

export const vhsNode: NodeDef = {
  kind: 'vhs', name: 'VHS', family: 'effect', inputs: ['Picture'],
  line: 'A worn VHS tape: tracking noise bands, the head-switch line at the bottom, smeared colour and a soft picture.',
  params: [
    INTENSITY, P('tracking', 'Tracking', 0, 1, 0.45), P('head', 'Head switch', 0, 1, 0.6), P('bleed', 'Colour bleed', 0, 1, 0.6),
    P('soft', 'Softness', 0, 1, 0.5), P('noise', 'Noise', 0, 1, 0.4), P('wobble', 'Wobble', 0, 1, 0.35),
  ],
  xy: [['tracking', 'bleed'], ['noise', 'wobble']],
  glsl: /* glsl */ `${RETRO_GLSL}
vec4 node(vec2 uv, vec2 p) {
  float a = p_amount, t = rt();
  float line = floor(uv.y * uRes.y / 2.0);
  // line wobble and a slow skew
  float wob = (sin(uv.y * 40.0 + t * 3.0) * 0.5 + (rh1(line + floor(t * 30.0)) - 0.5)) * 0.0025 * p_wobble * a;
  // tracking: a band of torn lines that drifts down
  float band = fract(t * 0.05 + 0.3);
  float inBand = fall(0.06, 0.0, abs(uv.y - band)) * p_tracking * a;
  float tear = (rh1(line * 1.3 + floor(t * 24.0)) - 0.5) * 0.06 * inBand;
  // head switch: the bottom few lines shift sideways
  float hs = fall(0.035, 0.0, uv.y) * p_head * a;
  vec2 q = uv + vec2(wob + tear + hs * (0.03 + 0.02 * rh1(floor(t * 30.0))), 0.0);
  // softness and colour bleed: luma kept sharper than chroma, chroma smeared to the right
  float px = 1.0 / uRes.x, s = 1.0 + p_soft * a * 2.5, cb = p_bleed * a * 6.0;
  vec3 y0 = (texture(uIn0, q).rgb * 2.0 + texture(uIn0, q - vec2(px * s, 0.0)).rgb + texture(uIn0, q + vec2(px * s, 0.0)).rgb) / 4.0;
  vec3 ch = vec3(0.0);
  for (int i = 0; i < 6; i++) ch += texture(uIn0, q - vec2(px * cb * float(i), 0.0)).rgb;
  ch /= 6.0;
  float Y = luma(y0);
  vec3 c = mix(y0, vec3(Y) + (ch - vec3(luma(ch))) * 1.1, a);
  c = mix(c, c * vec3(1.02, 0.98, 1.05), a); // a slightly magenta, lifted-violet tape cast
  // snow in the tracking band and a fine noise overall
  float sn = rh(vec2(gl_FragCoord.x * 0.5, line) + floor(t * 30.0));
  c += (sn - 0.5) * (0.04 * p_noise * a + inBand * 0.25);
  c += vec3(0.03) * step(0.985, sn) * inBand;
  c *= 1.0 - hs * 0.3;
  return vec4(darkGround(c), 1.0);
}`,
};

export const lateNightNode: NodeDef = {
  kind: 'latenight', name: 'Late night', family: 'effect', inputs: ['Picture'],
  line: 'The lofi late-night grade: dim and warm, soft halation round the lights, fine grain and a slow breathing glow.',
  params: [
    INTENSITY, MODE('tint', 'Lamp', ['Amber', 'Violet', 'Teal'], 1), P('haze', 'Halation', 0, 2, 0.8), P('grain', 'Grain', 0, 1, 0.4),
    P('dim', 'Dim', 0, 1, 0.45), P('breathe', 'Breathe', 0, 1, 0.4), P('vignette', 'Vignette', 0, 1, 0.6),
  ],
  xy: [['haze', 'dim'], ['grain', 'breathe']],
  glsl: /* glsl */ `${RETRO_GLSL}
vec4 node(vec2 uv, vec2 p) {
  float a = p_amount, t = rt();
  vec3 src = texture(uIn0, uv).rgb;
  vec3 halo = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 12; i++) { float ang = float(i) * 0.5236; vec2 o = vec2(cos(ang), sin(ang)) * 9.0 / uRes; halo += texture(uIn0, uv + o).rgb + texture(uIn0, uv + o * 2.2).rgb * 0.6; w += 1.6; }
  halo /= w;
  int m = int(p_tint + 0.5);
  vec3 lamp = m == 0 ? vec3(1.0, 0.72, 0.45) : m == 1 ? vec3(0.72, 0.58, 1.0) : vec3(0.45, 0.9, 0.86);
  float l = luma(src);
  vec3 graded = mix(src, mix(vec3(l), src, 0.65) * mix(vec3(1.0), lamp, 0.45), a);
  graded *= 1.0 - p_dim * 0.55 * a;
  float br = 1.0 + (uReduce > 0.5 ? 0.0 : sin(t * 0.6) * 0.08 * p_breathe) + uRms * 0.1 * uStrength;
  vec3 c = graded + halo * lamp * p_haze * 0.35 * a * br;
  c *= mix(1.0, fall(1.6, 0.3, length(p)), p_vignette * a);
  c += (rh(floor(gl_FragCoord.xy) + floor(t * 24.0)) - 0.5) * 0.06 * p_grain * a;
  return vec4(darkGround(c), 1.0);
}`,
};

export const RETRO_NODES: NodeDef[] = [crtNode, newsreelNode, vhsNode, lateNightNode];
export const RETRO_LOOKS = RETRO_NODES.map((n) => ({ kind: n.kind, name: n.name, line: n.line }));
registerNodes(RETRO_NODES);
