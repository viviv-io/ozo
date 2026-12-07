/**
 * GLSL ES 3.00 sources for the visualizer. Two passes:
 *
 * 1. warp   — reads the previous feedback texture through a slow, noise-driven
 *             flow field, diffuses and decays it, then injects a soft spectrum
 *             ring + glow.
 * 2. display— cheap bloom, colour grade, vignette, tone curve and dither.
 *
 * Written for this project; no Butterchurn/MilkDrop shader code is reused.
 */

export const FULLSCREEN_VERTEX = /* glsl */ `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const WARP_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrev;
uniform sampler2D uWave;
uniform sampler2D uNoise;
uniform vec2 uResolution;
uniform float uTime;
uniform float uAspect;
uniform float uZoom;
uniform float uRotate;
uniform float uSwirl;
uniform float uDecay;
uniform float uWaveAmp;
uniform float uGlow;
uniform float uEnergy;
uniform float uBeat;
uniform vec2 uPointer;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uColorC;
// Style weights 0..1 (see styles.ts). 0 must leave the image unchanged.
uniform float uMirror;
uniform float uTunnel;
uniform float uScope;
uniform float uTorus;

const float TAU = 6.28318530718;

vec3 palette(float t) {
  t = fract(t);
  return t < 0.5
    ? mix(uColorA, uColorB, t * 2.0)
    : mix(uColorB, uColorC, (t - 0.5) * 2.0);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

/** Gaussian falloff; avoids pow() with a negative base. */
float gauss(float x, float width) {
  float t = x / width;
  return exp(-t * t);
}

/** Three fetches, one per channel, at slightly different offsets. */
vec3 sampleChromatic(vec2 suv, vec2 chroma) {
  if (suv.x <= 0.0 || suv.x >= 1.0 || suv.y <= 0.0 || suv.y >= 1.0) {
    return vec3(0.0);
  }
  return vec3(
    texture(uPrev, clamp(suv + chroma, 0.001, 0.999)).r,
    texture(uPrev, suv).g,
    texture(uPrev, clamp(suv - chroma, 0.001, 0.999)).b
  );
}

void main() {
  vec2 uv = vUv;
  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
  vec2 pointer = (uPointer - 0.5) * vec2(uAspect, 1.0);

  float r = max(length(p), 1e-4);
  float a = atan(p.y, p.x);

  // Scrolling value noise gives the field an organic, liquid current.
  vec2 n1 = texture(uNoise, p * 0.42 + vec2(uTime * 0.010, -uTime * 0.008)).rg - 0.5;
  vec2 n2 = texture(uNoise, p * 1.05 + vec2(-uTime * 0.017, uTime * 0.013) + 0.37).ba - 0.5;
  vec2 flow = n1 * 0.78 + n2 * 0.22;

  float swirl = uSwirl * (0.9 + 0.1 * sin(uTime * 0.31));

  // Slow spin plus a soft angular wave; the noise flow bends it afterwards.
  a += uRotate + sin(r * 4.4 - uTime * 0.55 + flow.x * 2.2) * swirl * 0.16;

  float zoom = uZoom * (1.0 + 0.18 * sin(uTime * 0.47));
  float radius = r * (1.0 - zoom);

  vec2 q = vec2(cos(a), sin(a)) * radius;
  q += flow * swirl * 0.11;
  q += vec2(cos(a), sin(a)) * sin(r * 7.0 - uTime * 0.9) * swirl * 0.012;

  // Pointer makes a soft ripple in the feedback field.
  vec2 toPointer = p - pointer;
  float pd = length(toPointer);
  q += normalize(toPointer + 1e-4) * sin(pd * 9.0 - uTime * 1.25)
     * exp(-pd * 2.2) * 0.022;

  // STYLE COORDS: mirror and tunnel bend q here, each scaled by its weight.
  // Mirror: fold the polar angle into six wedges (see mirrorAngle in styles.ts).
  float qa = atan(q.y, q.x);
  float qr = length(q);
  float wedge = TAU / 6.0;
  float folded = abs(mod(qa, wedge) - wedge * 0.5);
  q = mix(q, vec2(cos(folded), sin(folded)) * qr, uMirror);

  // Tunnel: rush the radius inward, direction kept (see tunnelRadius in styles.ts).
  float tr = length(q);
  float tt = tr * (1.0 - 0.035 * (1.0 + 0.5 * sin(uTime * 0.7)))
           - 0.004 * sin(tr * 28.0 - uTime * 3.0) * tr;
  q = (tr > 1e-4) ? q * (mix(tr, tt, uTunnel) / tr) : q;

  float torR = 0.27 + 0.012 * sin(uTime * 0.6);
  float torRing = torR;
  // Torus: sample from further out so the field flows inward toward a ring, and
  // twist it a little so the streaks spiral (see torusRadius / torusTwist in styles.ts).
  float tq = length(q);
  float torPull = 0.030 * (0.45 + gauss(tq - torR, 0.18));
  float torTw = uTorus * (0.03 + 0.05 * exp(-tq * 4.0));
  float torC = cos(torTw), torS = sin(torTw);
  q = (tq > 1e-4) ? mat2(torC, torS, -torS, torC) * q * ((tq + torPull * uTorus) / tq) : q;

  vec2 suv = q / vec2(uAspect, 1.0) + 0.5;
  vec2 chroma = flow * 0.006 + vec2(0.0015);

  vec3 col = sampleChromatic(suv, chroma);

  // One extra soft tap along the flow: cheap diffusion, no hard texel look.
  vec2 blurUv = suv - flow * 0.012;
  vec3 blur = vec3(0.0);
  if (blurUv.x > 0.0 && blurUv.x < 1.0 && blurUv.y > 0.0 && blurUv.y < 1.0) {
    blur = texture(uPrev, blurUv).rgb;
  }
  col = mix(col, blur, 0.30);

  float edge = 1.0 - smoothstep(0.22, 0.72, r);
  col *= (0.20 + 0.80 * edge) * uDecay;
  // Torus hole: the centre stays dim so the donut reads (torusHole in styles.ts).
  col *= 1.0 - uTorus * 0.6 * gauss(r, 0.1);
  // Beyond the ring the field falls away, so the donut has an outer edge (torusOuter in styles.ts).
  col *= 1.0 - uTorus * 0.85 * smoothstep(torRing + 0.02, torRing + 0.18, r);

  // Spectrum as a soft gaussian ring: a bright core with a wide halo.
  float idx = fract(a / TAU + 0.5);
  float s1 = texture(uWave, vec2(idx, 0.5)).r;
  float s2 = texture(uWave, vec2(fract(idx * 2.0 + 0.17), 0.5)).r;

  float wr = 0.235 + s1 * 0.085 * uWaveAmp + sin(uTime * 1.3 + idx * TAU * 2.0) * 0.003;
  float core = gauss(r - wr, 0.013);
  float halo = gauss(r - wr, 0.075);
  float inner = gauss(r - wr * 0.58 + s2 * 0.02, 0.020);
  float luminous = 0.10 + s1 * 0.55 + uBeat * 0.22;

  col += palette(idx + uTime * 0.015) * (core * 0.30 + halo * 0.09)
       * (0.30 + luminous * 0.8) * uWaveAmp;
  col += palette(idx + 0.31) * inner * (0.08 + s2 * 0.30) * uWaveAmp * 0.35;

  // Soft radial rays for the loudest bins, no hard spokes.
  float spoke = gauss(fract(idx * 72.0 + uTime * 0.02) - 0.5, 0.16);
  float radial = smoothstep(wr, wr + 0.04, r) * (1.0 - smoothstep(0.50, 0.68, r));
  float rays = spoke * radial * smoothstep(0.55, 0.95, s1);
  col += palette(idx + 0.62) * rays * uWaveAmp * (0.03 + uBeat * 0.15);

  // STYLE INJECT: scope adds its light to col here, scaled by uScope.

  // Tunnel: faint concentric rings, scaled by uTunnel only (0 adds nothing).
  col += palette(r * 1.7 - uTime * 0.05)
       * gauss(fract(r * 9.0 - uTime * 0.6) - 0.5, 0.06)
       * smoothstep(0.08, 0.35, r) * (0.02 + uEnergy * 0.06) * uTunnel;

  // Torus: a bright tube at the ring radius plus silky plume streaks that the
  // flow then draws inward (torusLight in styles.ts). Scaled by uTorus only.
  float tsm = 0.5 + 0.5 * sin(a * 14.0 + r * 18.0 - uTime * 1.2 + 2.0 * sin(a * 5.0 + uTime * 0.3));
  float tPlume = tsm * tsm * tsm * smoothstep(0.03, 0.12, r)
               * (1.0 - smoothstep(torR - 0.02, torR + 0.2, r))
               * (0.5 + 0.5 * exp(-r * 6.0));
  float tTube = gauss(r - torR, 0.035);
  col += palette(0.15 + a / TAU * 0.5 + uTime * 0.02) * tTube * (0.22 + uEnergy * 0.4) * uTorus;
  col += palette(0.55 + r * 1.5 - uTime * 0.03) * tPlume * (0.16 + uEnergy * 0.3) * uTorus;

  float glow = exp(-r * 3.6) * (0.008 + uEnergy * 0.08 + uBeat * 0.10) * uGlow;
  col += palette(0.44 + 0.12 * sin(uTime * 0.35)) * glow;

  // Soft highlight rolloff keeps long feedback trails from clipping to white.
  col = max(col, 0.0);
  col = col / (1.0 + col * 0.24);

  // A little grain keeps 8-bit feedback from banding.
  float grain = hash(uv * uResolution + uTime) - 0.5;
  col += grain * 0.003;

  fragColor = vec4(clamp(col, 0.0, 4.0), 1.0);
}
`;

export const DISPLAY_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uResult;
uniform vec2 uResolution;
uniform float uAspect;
uniform float uTime;
uniform float uSaturation;
uniform float uContrast;
uniform float uVignette;
uniform float uGrain;
uniform float uMeld;
uniform vec3 uTint;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

/** Gaussian falloff; avoids pow() with a negative base. */
float gauss(float x, float width) {
  float t = x / width;
  return exp(-t * t);
}

void main() {
  vec2 texel = 1.0 / uResolution;
  vec3 c = texture(uResult, vUv).rgb;
  vec3 bloom =
      texture(uResult, vUv + vec2(texel.x * 2.5, 0.0)).rgb
    + texture(uResult, vUv - vec2(texel.x * 2.5, 0.0)).rgb
    + texture(uResult, vUv + vec2(0.0, texel.y * 2.5)).rgb
    + texture(uResult, vUv - vec2(0.0, texel.y * 2.5)).rgb;
  c += bloom * 0.045;

  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(lum), c, uSaturation);
  c = (c - 0.5) * uContrast + 0.5;
  c = max(c, 0.0);

  c += uTint * smoothstep(0.12, 0.85, lum) * 0.09 * uMeld;

  float d = length((vUv - 0.5) * vec2(uAspect, 1.0));
  c *= 1.0 - smoothstep(0.32, 1.12, d) * uVignette;

  c = c / (c + vec3(0.85)) * 1.34;

  float grain = hash(vUv * uResolution + uTime * 73.0) - 0.5;
  c += grain * uGrain;

  fragColor = vec4(pow(max(c, 0.0), vec3(0.94)), 1.0);
}
`;
