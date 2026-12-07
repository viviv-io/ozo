// Holo's shaders (GLSL ES 3.00). The feedback idea and the noise-flow field come from iris's warp shader
// (iris/visualizer/shaders.ts); everything else is new for Holo: foil smear, dichroic shards and beams, the data grid,
// fuzzy static and hit tears.

export const QUAD_VS = /* glsl */ `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const SPECTRAL = /* glsl */ `
uniform float uHue;
uniform float uSpread;
// Thin-film colour: a rainbow pulled toward pastel, then the hue turns it.
vec3 spectral(float t) {
  vec3 c = 0.5 + 0.5 * cos(6.28318 * (t + uHue + vec3(0.0, 0.33, 0.67)));
  return mix(vec3(0.55), c, 0.85);
}`;

/** Pass 1: last frame flows along the noise field and the light direction, fades, and takes in new foil light. */
export const FEEDBACK_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uPrev; uniform sampler2D uNoise;
uniform float uTime; uniform float uAspect; uniform float uDecay; uniform float uSmear; uniform vec2 uDir;
uniform float uEnergy; uniform float uBass; uniform float uHit; uniform float uDrift; uniform float uShimmer;
uniform vec2 uPointer; uniform float uLean; uniform vec3 uRipple; uniform float uSat;
${SPECTRAL}
void main() {
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0) * 2.0;
  vec2 n1 = texture(uNoise, p * 0.11 + vec2(uTime * 0.004, -uTime * 0.003)).rg - 0.5;
  vec2 n2 = texture(uNoise, p * 0.31 + vec2(-uTime * 0.007, uTime * 0.005) + 0.37).ba - 0.5;
  vec2 flow = n1 * 0.8 + n2 * 0.2;
  vec2 perp = vec2(-uDir.y, uDir.x);
  // drift along the light, bend with the flow, lean toward the pointer, breathe with the bass
  vec2 off = -uDir * 0.0018 * uDrift * (1.0 + uEnergy * 1.5) + flow * 0.0035 * uDrift;
  vec2 tp = uPointer - p; float pd = length(tp);
  off += tp * 0.0028 * uLean * exp(-pd * 1.6);
  off += p * -0.0012 * uBass;
  // a click: a ring travelling outward
  if (uRipple.z >= 0.0) {
    vec2 rp = p - uRipple.xy; float rd = length(rp); float ring = rd - uRipple.z * 1.4;
    off += normalize(rp + 1e-4) * exp(-ring * ring * 60.0) * 0.012 * (1.0 - uRipple.z / 1.6);
  }
  vec2 uv = vUv + off / vec2(uAspect, 1.0) * 0.5;
  vec3 c = texture(uPrev, uv).rgb;
  c += texture(uPrev, uv + uDir / vec2(uAspect, 1.0) * 0.0025).rgb;
  c *= 0.5 * uDecay;
  // foil: soft diagonal spectral streaks in patches, sliding along the light (reference: holographic foil)
  float across = dot(p, perp), along = dot(p, uDir);
  float streak = texture(uNoise, vec2(across * 0.22, along * 0.035 + uTime * 0.006)).r;
  float foilPatch = smoothstep(0.42, 0.9, texture(uNoise, p * 0.06 + vec2(uTime * 0.002, 0.0)).g + n1.x * 0.6);
  vec3 foil = spectral(across * 0.45 * uSpread + streak * 0.9 + uTime * 0.02 * uShimmer);
  foil = mix(vec3(dot(foil, vec3(0.333))), foil, uSat);
  c += foil * foilPatch * uSmear * (0.010 + uEnergy * 0.035 + uHit * 0.06);
  o = vec4(min(c, vec3(3.0)), 1.0);
}`;

/** Shards and beams: instanced quads. aInst = (x, y, angle, size, heat, tilt) in field units. */
export const SHARD_VS = /* glsl */ `#version 300 es
in vec4 aA; in vec2 aB;
uniform float uAspect; uniform float uScale; uniform int uBeam; uniform vec2 uDir; uniform float uRefract; uniform float uTime;
out vec2 vC; out float vHeat; out float vTilt; out float vAng;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  float ang = aA.z, size = aA.w;
  vec2 pos;
  if (uBeam == 1) {
    // a beam leaves each shard along the light, turned a little by the shard's tilt, so beams cross
    float a = atan(uDir.y, uDir.x) + sin(ang) * 0.35;
    vec2 d = vec2(cos(a), sin(a)), n = vec2(-d.y, d.x);
    float len = (0.18 + 0.5 * uRefract) * (0.7 + aB.x * 0.8) * size;
    float w = 0.012 * uScale * size;
    pos = aA.xy + d * (c.x * 0.5 + 0.5) * len + n * c.y * w;
  } else {
    float w = 0.026 * uScale * size, h = 0.011 * uScale * size;
    float cs = cos(ang), sn = sin(ang);
    vec2 q = vec2(c.x * w + c.y * h * 0.35, c.y * h);
    pos = aA.xy + vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
  }
  vC = c; vHeat = aB.x; vTilt = aB.y; vAng = ang;
  gl_Position = vec4(pos.x / uAspect, pos.y, 0.0, 1.0);
}`;

export const SHARD_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec2 vC; in float vHeat; in float vTilt; in float vAng; out vec4 o;
uniform int uBeam; uniform float uTime; uniform float uShimmer; uniform float uRefract; uniform float uSat; uniform float uEnergy;
${SPECTRAL}
void main() {
  float t = vTilt * 0.7 + vAng * 0.16 + uTime * 0.05 * uShimmer + vHeat * 0.25;
  vec3 col = spectral(t);
  col = mix(vec3(dot(col, vec3(0.333))), col, min(1.4, uSat + vHeat * 0.5));
  if (uBeam == 1) {
    float along = vC.x * 0.5 + 0.5;
    float a = exp(-vC.y * vC.y * 3.0) * (1.0 - along) * (0.4 + along * 0.6);
    float k = uRefract * (0.035 + vHeat * 0.12 + uEnergy * 0.05);
    o = vec4(spectral(t + along * 0.35) * a * k, 0.0); // additive
    return;
  }
  // a pane: colour across its face, a thin dark edge on one long side, a fine light rim on the others
  float face = 0.30 + 0.25 * (vC.x * 0.5 + 0.5) + vHeat * 0.5;
  float edge = smoothstep(0.72, 0.9, -vC.y);
  float rim = smoothstep(0.86, 1.0, max(abs(vC.x), vC.y)) * (0.4 + uRefract);
  vec3 c = col * face + vec3(rim) * 0.35;
  float alpha = 0.42 + vHeat * 0.4;
  c = mix(c, vec3(0.015), edge);
  alpha = mix(alpha, 0.85, edge);
  o = vec4(c * alpha, alpha); // premultiplied over
}`;

/** Pass 3: the field on the dark ground, the data grid, fuzzy static, hit tears, colour split, veil. */
export const DISPLAY_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uRes; uniform float uTime; uniform float uAspect;
uniform vec3 uGround; uniform float uGrid; uniform float uGrain; uniform float uHit; uniform float uVeil;
uniform float uRefract; uniform float uEnergy; uniform float uHigh; uniform float uReduce; uniform vec2 uDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 uv = vUv;
  // zappy static on hits: thin horizontal tears that slip sideways (none with Reduce Motion)
  float row = floor(uv.y * uRes.y / 3.0);
  float tear = step(1.0 - uHit * 0.12 * (1.0 - uReduce), hash(vec2(row, floor(uTime * 24.0))));
  uv.x += tear * (hash(vec2(row, uTime)) - 0.5) * 0.03;
  float split = (0.0012 + uHit * 0.004 * (1.0 - uReduce)) * uRefract;
  vec3 c = vec3(texture(uTex, uv + uDir * split).r, texture(uTex, uv).g, texture(uTex, uv - uDir * split).b);
  vec2 px = 1.0 / uRes;
  vec3 bloom = texture(uTex, uv + vec2(px.x * 3.0, 0.0)).rgb + texture(uTex, uv - vec2(px.x * 3.0, 0.0)).rgb
             + texture(uTex, uv + vec2(0.0, px.y * 3.0)).rgb + texture(uTex, uv - vec2(0.0, px.y * 3.0)).rgb;
  c += bloom * 0.06;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // data grid: fine lines that light up where light passes (reference: glass block)
  vec2 g = abs(fract(gl_FragCoord.xy / 22.0) - 0.5);
  float line = 1.0 - smoothstep(0.0, 0.035, min(g.x, g.y));
  vec2 g2 = abs(fract(gl_FragCoord.xy / 110.0) - 0.5);
  float major = 1.0 - smoothstep(0.0, 0.012, min(g2.x, g2.y));
  vec3 col = uGround + c;
  col += vec3(0.55, 0.7, 1.0) * (line * 0.5 + major) * uGrid * (0.012 + lum * 0.35);
  // fuzzy static thickness: fine grain always, denser with the highs and hits
  float n = hash(gl_FragCoord.xy + fract(uTime * 7.0) * 113.0) - 0.5;
  col += n * uGrain * (0.035 + uHigh * 0.04 + uHit * 0.06 * (1.0 - uReduce));
  col += tear * uHit * 0.05 * vec3(0.6, 0.9, 1.0);
  float d = length((vUv - 0.5) * vec2(uAspect, 1.0));
  col *= 1.0 - smoothstep(0.35, 1.2, d) * 0.55;
  col = col / (1.0 + col * 0.35);
  col *= 1.0 - uVeil * 0.5;
  o = vec4(max(col, 0.0), 1.0);
}`;
