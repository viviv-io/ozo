// The shared header every folof node shader gets, and small helpers learned from ozo's shaders (see the Parcel
// shader-notes): cosine palettes (shader-lab), thin-film spectral colour (Holo's foil), the highlight rolloff and grain
// against banding (iris), scanlines (the broadcast overlay's theme D), and polar folds (iris mirror, shader-lab kaleido).

export const QUAD_VS = /* glsl */ `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Uniforms every node can read. Audio and event values are 0..1 unless said. */
export const UNIFORMS = /* glsl */ `
uniform vec2 uRes;          // target size in pixels
uniform float uTime;        // seconds (slowed under Reduce Motion; exact frame time in offline renders)
uniform float uDt;
uniform int uFrame;
uniform float uLoop;        // 0..1 phase through a seamless loop (Canvas renders), else fract(uTime / 8)
uniform sampler2D uIn0; uniform sampler2D uIn1; uniform sampler2D uIn2; uniform sampler2D uIn3;  // patched feeds
uniform sampler2D uPrev;    // this node's own last frame (feedback)
uniform sampler2D uSpec;    // 32 log bands, 0..1, in .r (x = band)
uniform sampler2D uWave;    // 256 waveform samples, 0..1 with 0.5 = silence, in .r
uniform float uRms; uniform float uLow; uniform float uMid; uniform float uHigh;
uniform float uOnset;       // flash-guarded: at most 3 rises a second
uniform float uKick;        // flash-guarded low-end hit
uniform float uBeat;        // phase through the beat, 0..1 (transport or demo loop)
uniform float uBar;         // phase through the bar
uniform float uCentroid;    // spectral centroid, 0 dark .. 1 bright
uniform float uNote;        // note-on envelope from the event bus (sequencer lanes)
uniform float uPitch;       // last note's pitch, 0..1 over MIDI 24..96
uniform float uVel;         // last note's velocity
uniform float uMotion;      // the sequencer's motion-lane intensity
uniform float uPunch;       // a punch-in move (stutter, tape stop) in progress
uniform float uSection;     // section index (0, 1, 2, ...)
uniform float uStrength;    // the preset's strength control, 0..1 (audio reaction amount)
uniform float uReduce;      // 1 under Reduce Motion
`;

export const HELPERS = /* glsl */ `
const float PI = 3.14159265, TAU = 6.2831853;
// Cosine palette (Quilez): a + b cos(2pi (c t + d)).
vec3 cosPal(float t, vec3 a, vec3 b, vec3 c, vec3 d) { return a + b * cos(TAU * (c * t + d)); }
// viviv spectrum: ecto, violet, pink, amber, as one loop.
vec3 vivivPal(float t) {
  t = fract(t) * 4.0;
  vec3 e = vec3(0.486, 0.953, 1.0), v = vec3(0.663, 0.608, 1.0), k = vec3(1.0, 0.561, 0.839), a = vec3(1.0, 0.78, 0.42);
  return t < 1.0 ? mix(e, v, t) : t < 2.0 ? mix(v, k, t - 1.0) : t < 3.0 ? mix(k, a, t - 2.0) : mix(a, e, t - 3.0);
}
// Thin-film colour (Holo's foil): a rainbow pulled toward pastel.
vec3 spectral(float t) { vec3 c = 0.5 + 0.5 * cos(TAU * (t + vec3(0.0, 0.33, 0.67))); return mix(vec3(0.55), c, 0.85); }
// The prism light leak's ramp: green, orange, magenta, violet.
vec3 prismRamp(float t) {
  t = clamp(t, 0.0, 1.0) * 3.0;
  vec3 g = vec3(0.32, 0.95, 0.55), o = vec3(1.0, 0.58, 0.22), m = vec3(1.0, 0.25, 0.72), v = vec3(0.52, 0.32, 1.0);
  return t < 1.0 ? mix(g, o, t) : t < 2.0 ? mix(o, m, t - 1.0) : mix(m, v, t - 2.0);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
// Fold the angle into n wedges (iris mirror, kaleidoscopes).
vec2 kaleido(vec2 p, float n) { float a = atan(p.y, p.x), w = TAU / max(n, 1.0); a = abs(mod(a, w) - w * 0.5); return vec2(cos(a), sin(a)) * length(p); }
// Soft highlight rolloff (iris): long feedback trails never clip to white.
vec3 rolloff(vec3 c, float k) { c = max(c, 0.0); return c / (1.0 + c * k); }
// Fine grain so 8-bit output doesn't band.
float grain(vec2 frag, float t) { return fract(sin(dot(frag + fract(t) * 91.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; }
// Faint horizontal scanlines (the broadcast theme D): 1 off the line, 1 - depth on it.
float scanlines(vec2 frag, float period, float depth) { return 1.0 - depth * step(period - 1.0, mod(frag.y, period)); }
float specAt(float x) { return texture(uSpec, vec2(clamp(x, 0.0, 1.0), 0.5)).r; }
float waveAt(float x) { return texture(uWave, vec2(clamp(x, 0.0, 1.0), 0.5)).r * 2.0 - 1.0; }
// Aspect-correct cover sampling of a feed (images and video keep their shape).
vec2 coverUv(vec2 uv, vec2 texSize, vec2 res) {
  float rt = texSize.x / max(texSize.y, 1.0), rr = res.x / max(res.y, 1.0);
  vec2 s = rt > rr ? vec2(rr / rt, 1.0) : vec2(1.0, rt / rr);
  return (uv - 0.5) * s + 0.5;
}
`;

/** Wrap a node body (which defines `vec4 node(vec2 uv, vec2 p)`) into a full fragment shader. */
export function fragmentFor(body: string, params: readonly string[], chunks: string): string {
  return `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv; out vec4 fragColor;
${UNIFORMS}
${params.map((p) => `uniform float p_${p};`).join('\n')}
${HELPERS}
${chunks}
${body}
void main() {
  vec2 p = (vUv * uRes * 2.0 - uRes) / min(uRes.x, uRes.y);
  fragColor = node(vUv, p);
}`;
}
