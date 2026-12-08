// starfield classic: the shaders. A GLSL port of the native shell's `gravity` shader (viviv-io/starfield app/
// CommandStation/Shaders.metal, 6 Dec 2026). COMMON is shared with the sky's event shader (../starGl.ts).
// Space: p is centred, the view's shorter side is 1, y down. One fullscreen triangle, one draw a frame.

export const PACK_LEN = 28; // gravity.ts PACK_SIZE: [count, flare x, y, amount, then 4 bodies × 6]

export const VERT = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

/** The look's building blocks: the spectrum, noise, parallax stars, shooting stars, comets with haze tails, quasars. */
export const COMMON = `
const vec3 ECTO = vec3(0.486, 0.953, 1.0), VIOLET = vec3(0.663, 0.608, 1.0), PINK = vec3(1.0, 0.561, 0.839), AMBER = vec3(1.0, 0.835, 0.604);
vec3 spectrum(float x) {
  x = fract(x) * 4.0; float f = fract(x);
  if (x < 1.0) return mix(ECTO, VIOLET, f);
  if (x < 2.0) return mix(VIOLET, PINK, f);
  if (x < 3.0) return mix(PINK, AMBER, f);
  return mix(AMBER, ECTO, f);
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
float gauss(float x, float w) { float t = x / w; return exp(-t * t); }

vec3 starLayers(vec2 p, float t, float move, float hue) {
  vec3 acc = vec3(0);
  for (int l = 0; l < 3; l++) {
    float fl = float(l), cell = 40.0 + fl * 30.0;
    vec2 q = p + vec2(t * move * (2.0 + fl * 4.0), t * move * (0.6 + fl * 1.2));
    vec2 id = floor(q / cell), f = fract(q / cell) - 0.5;
    float h = hash(id + fl * 17.0);
    if (h > 0.70) {
      vec2 o = vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5;
      float d = length(f - o * 0.7) * cell;
      float tw = 0.65 + 0.35 * sin(t * (0.3 + 0.5 * h) + h * 40.0);
      acc += spectrum(hue + h * 2.0) * smoothstep(1.4 + fl * 0.9, 0.0, d) * tw * (0.55 + 0.25 * fl);
    }
  }
  return acc;
}
vec3 shootingStar(vec2 p, float t, float move, float hue) {
  float span = 9.0, tm = t * max(move, 0.05), w = floor(tm / span);
  if (hash(vec2(w, 4.2)) < 0.45) return vec3(0);
  float life = fract(tm / span) * span / 1.6;
  if (life > 1.0) return vec3(0);
  vec2 start = vec2(hash(vec2(w, 1.0)) - 0.5, hash(vec2(w, 2.0)) * 0.4 - 0.45) * vec2(1.4, 1.0);
  float a = 0.35 + hash(vec2(w, 3.0)) * 0.6; vec2 dir = vec2(cos(a), sin(a));
  vec2 d = p - (start + dir * life * 0.7);
  float along = dot(d, dir), perp = length(d - dir * along);
  float tail = (along < 0.0 && along > -0.18) ? (1.0 + along / 0.18) : 0.0;
  return spectrum(hue + 0.05) * (gauss(perp, 0.0018) * tail + gauss(length(d), 0.004)) * sin(3.14159 * life) * 0.9;
}
float cometTail(vec2 p, vec2 head, vec2 dir, float len, float width) {
  vec2 d = p - head; float along = dot(d, dir), perp = length(d - dir * along);
  if (along > 0.02 || along < -len) return 0.0;
  float k = clamp(-along / len, 0.0, 1.0);
  return gauss(perp, width * (0.3 + 2.2 * k)) * (1.0 - k) * (1.0 - k);
}
// One comet head with its haze tail: oil-slick hues smeared along it, soft bloom, a slight chromatic fringe.
vec3 cometAt(vec2 p, vec2 head, vec2 dir, float t, float haze, float hue, float seed, float lenK) {
  vec2 tdir = normalize(dir + vec2(0.0, 0.25 * sin(t * 0.3 + seed)));
  float len = (0.35 + 0.25 * haze) * lenK, wid = (0.006 + 0.02 * haze) * mix(1.0, 1.6, lenK - 1.0);
  vec2 fr = vec2(-tdir.y, tdir.x) * (0.004 + 0.006 * haze);
  float tr = cometTail(p + fr, head, tdir, len, wid), tg = cometTail(p, head, tdir, len, wid), tb = cometTail(p - fr, head, tdir, len, wid);
  float along = -dot(p - head, tdir) / len;
  vec3 film = spectrum(hue + fbm(p * 9.0 + vec2(t * 0.2, -t * 0.15)) * 1.5 + along * 2.0 + t * 0.12);
  vec3 col = vec3(tr * film.r, tg * film.g, tb * film.b) * (0.5 + 0.6 * haze);
  float hd = length(p - head);
  return col + vec3(0.95, 0.98, 1.0) * gauss(hd, 0.006) + spectrum(hue + 0.1) * gauss(hd, 0.05) * 0.35 * (0.4 + haze);
}
vec3 comet(vec2 p, float t, float freq, float haze, float hue) {
  if (freq <= 0.0) return vec3(0);
  float span = mix(90.0, 20.0, freq), w = floor(t / span);
  if (hash(vec2(w, 9.1)) > 0.5 + 0.4 * freq) return vec3(0);
  float life = fract(t / span) * span / 14.0;
  if (life > 1.0) return vec3(0);
  float side = hash(vec2(w, 2.3)) > 0.5 ? 1.0 : -1.0;
  vec2 start = vec2(-0.9 * side, hash(vec2(w, 5.5)) * 0.8 - 0.4);
  float a = (hash(vec2(w, 6.6)) - 0.5) * 0.6; vec2 dir = vec2(side * cos(a), sin(a));
  float ease = 1.0 - (1.0 - life) * (1.0 - life) * 0.4;
  float env = smoothstep(0.0, 0.1, life) * (1.0 - smoothstep(0.85, 1.0, life));
  return cometAt(p, start + dir * ease * 1.8 * life, dir, t, haze, hue, w, 1.0) * env;
}
vec3 quasar(vec2 d, float R, float ja, float t, float hue) {
  vec2 dir = vec2(cos(ja), sin(ja));
  float along = dot(d, dir), perp = length(d - dir * along), aa = abs(along), r = length(d);
  float jet = gauss(perp, R * 0.035 * (1.0 + aa / R * 0.25)) * exp(-aa / (R * 7.0)) * smoothstep(R * 0.2, R * 0.6, aa);
  float knot = gauss(perp, R * 0.08) * gauss(fract(aa / R * 0.6 - t * 0.8) - 0.5, 0.12) * exp(-aa / (R * 5.0)) * 0.4;
  return spectrum(hue + 0.02) * (jet + knot) + vec3(1.0, 0.97, 0.95) * exp(-r / (R * 0.13)) * 0.9;
}

`;

/** The classic sky on its own: stars, iris bodies with ripples, comets, quasars and the meld flare, on a ground. */
export const CLASSIC_FRAG = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 uSize; uniform float uT, uAmt, uHue, uMove, uEmit, uRipple, uComets, uHaze, uMode;
uniform vec3 uGround;
uniform float uB[${PACK_LEN}];
${COMMON}
void main() {
  vec2 pos = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  float s = min(uSize.x, uSize.y), t = uT, hue = uHue;
  vec2 p = (pos - uSize * 0.5) / s;
  int nb = uMode > 0.5 ? min(int(uB[0]), 4) : 0;

  // Lensing: starlight curves round each body; ripple rings bend it as they run out.
  vec2 lp = p; float dark = 1.0;
  for (int i = 0; i < 4; i++) {
    if (i >= nb) break;
    vec2 c = vec2(uB[4 + i * 6], uB[5 + i * 6]); float R = uB[6 + i * 6], al = uB[7 + i * 6];
    vec2 d = p - c; float dd = dot(d, d) + 1e-4;
    lp -= d * (R * R * 1.6 * al / dd);
    float rr = sqrt(dd) / R;
    lp += d / sqrt(dd) * (uRipple * al * R * 0.22 * sin(rr * 5.5 - t * 1.6) * exp(-rr / 3.5) * smoothstep(0.8, 1.3, rr));
    dark *= 1.0 - al * (1.0 - smoothstep(R * 0.22, R * 0.5, sqrt(dd)));
  }
  vec3 acc = spectrum(hue + 0.25) * 0.05 * fbm(lp * 2.6 + t * 0.006 * uMove);
  acc += starLayers(lp * s, t, uMove, hue);
  acc += shootingStar(p, t, uMove, hue);
  acc *= dark;

  if (uRipple > 0.0 && nb > 0) {
    float w0 = 0.0, w1 = 0.0;
    for (int i = 0; i < 4; i++) {
      if (i >= nb) break;
      vec2 c = vec2(uB[4 + i * 6], uB[5 + i * 6]); float R = uB[6 + i * 6], al = uB[7 + i * 6];
      float rr = length(p - c) / R;
      float ring = gauss(fract(rr * 0.55 - t * 0.28) - 0.5, 0.07) * exp(-rr / 4.0) * smoothstep(1.0, 1.6, rr);
      if (i == 0) w0 = ring * al; if (i == 1) w1 = ring * al;
      acc += spectrum(hue + 0.6 + rr * 0.08 - t * 0.02) * ring * al * 0.16 * uRipple;
    }
    if (nb >= 2) {
      float sep = length(vec2(uB[4], uB[5]) - vec2(uB[10], uB[11]));
      acc += spectrum(hue + 0.8 - t * 0.03) * w0 * w1 * 3.0 / (1.0 + sep / 0.25) * uRipple;
    }
  }
  acc += comet(p, t, uComets, uHaze, hue);

  for (int i = 0; i < 4; i++) {
    if (i >= nb) break;
    vec2 c = vec2(uB[4 + i * 6], uB[5 + i * 6]);
    float R = uB[6 + i * 6], al = uB[7 + i * 6], qz = uB[8 + i * 6], ja = uB[9 + i * 6];
    if (al <= 0.001) continue;
    vec2 d = p - c; float r = max(length(d), 1e-4), a = atan(d.y, d.x), fi = float(i) * 1.7;
    vec3 body = vec3(0);
    if (r < R * 7.0) {
      float lr = log(r / R), sw = a + 1.6 / (r / R + 0.35) + t * 0.25;
      float f = fbm(vec2(sw * 1.3 + fi, lr * 3.0 - t * 0.35));
      float wr = R * (1.0 + 0.10 * (f - 0.5));
      float core = gauss(r - wr, R * 0.09), halo = gauss(r - wr, R * 0.55), inner = gauss(r - wr * 0.58, R * 0.07);
      float tsm = 0.5 + 0.5 * sin(a * 7.0 + lr * 9.0 - t * 1.1 + 2.0 * sin(a * 3.0 + t * 0.3 + fi));
      float plume = tsm * tsm * tsm * smoothstep(R * 0.25, R * 0.7, r) * (1.0 - smoothstep(R * 0.9, R * 2.2, r));
      float idx = a / 6.28318 + 0.5;
      body += spectrum(idx + t * 0.02 + hue + fi) * (core * 0.95 + halo * 0.22);
      body += spectrum(idx + 0.31 + hue) * inner * 0.35;
      body += spectrum(hue + 0.55 + lr * 0.5 - t * 0.03) * plume * 0.38;
      body += spectrum(hue + 0.44) * exp(-r / R * 1.3) * 0.08;
      if (r > R * 0.6) { // infall: stars pulled in on spiralling paths
        vec2 g = vec2(lr * 5.0 + t * 0.5 * uMove, (a + 1.4 / (r / R) + t * 0.15) / 6.28318 * 28.0);
        vec2 id = floor(g), ff = fract(g) - 0.5; float h = hash(id + fi * 31.0);
        if (h > 0.78) {
          float dd = length(ff * vec2(r * s / 5.0, 6.28318 * r * s / 28.0 * 0.35));
          body += spectrum(hue + h * 3.0) * smoothstep(2.2, 0.0, dd) * smoothstep(R * 0.6, R * 1.2, r) * (1.0 - smoothstep(R * 3.0, R * 6.0, r)) * 0.6;
        }
      }
      if (r > R * 1.1 && uEmit > 0.0) { // emission: new stars thrown outwards
        vec2 g = vec2(lr * 4.0 - t * 0.4 * uMove, (a + fi) / 6.28318 * 22.0);
        vec2 id = floor(g), ff = fract(g) - 0.5; float h = hash(id + fi * 13.0 + 5.0);
        if (h > 1.0 - 0.18 * uEmit) {
          float dd = length(ff * vec2(r * s / 4.0 * 0.5, 6.28318 * r * s / 22.0));
          body += spectrum(hue + h * 5.0) * smoothstep(1.8, 0.0, dd) * (1.0 - smoothstep(R * 2.0, R * 6.5, r)) * 0.55;
        }
      }
    }
    if (qz > 0.001) body += quasar(d, R, ja, t, hue) * qz;
    acc += body * al;
  }
  float fa = uB[3];
  if (fa > 0.002) {
    float fd = length(p - vec2(uB[1], uB[2]));
    acc += (spectrum(hue + 0.1) * 0.6 + vec3(0.4)) * fa * (gauss(fd, 0.05) * 0.9 + gauss(fd, 0.22) * 0.25);
  }

  acc = acc / (1.0 + acc * 0.35);
  outColor = vec4(mix(uGround, acc, clamp(uAmt, 0.0, 1.0)), 1.0);
}`;
