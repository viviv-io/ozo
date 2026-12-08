// starfield sky: the starfield over iris, in WebGL2. A GLSL port of the native shell's `gravity` shader
// (viviv-io/starfield app/CommandStation/Shaders.metal): parallax stars with a slow twinkle, an occasional slow shooting
// star, iris bodies (positions from gravity.ts) that bend the starlight, pull stars in and throw them out, ripple
// rings that are brightest where two bodies meet, quasars, comets with acid-trip haze tails, the meld's flare, and
// the attention events (a slowing comet, a flaring star, a wormhole that spits out a quasar). Drawn on black and
// composited over the iris canvas with `mix-blend-mode: screen`. One draw call a frame.
import { PACK_SIZE } from './classic/gravity';
import { COMMON, VERT } from './classic/shader';

const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 uSize; uniform float uT, uAmt, uHue, uMove, uEmit, uRipple, uComets, uHaze, uMode;
uniform float uB[${PACK_SIZE}];
uniform vec4 uEv, uEv2, uEv3; // kind, x, y, strength | dir x, dir y, hold, - | quasar x, y, amount, jet angle
// The wormhole options: spiral ripple (0..1, rings run out along two log-spiral arms), the ripple's phase (from the
// CPU, locked to iris's breathing), the meld's purple (0..1, as two bodies come together) and the kaleidoscope
// (segments, 0 off or 6..12; its rotation).
uniform float uSpiral, uRipPhase, uMeldK, uKal, uKRot;

${COMMON}
// N-fold mirror symmetry round the centre: every wedge shows the same, mirrored, turning with rot.
vec2 kfold(vec2 p, float n, float rot) {
  float r = length(p), seg = 6.28318 / n, a = mod(atan(p.y, p.x) + rot, seg);
  a = min(a, seg - a);
  return r * vec2(cos(a - rot), sin(a - rot));
}
void main() {
  vec2 pos = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  float s = min(uSize.x, uSize.y), t = uT, hue = uHue;
  vec2 pe = (pos - uSize * 0.5) / s; // events and comets live here, never mirrored
  vec2 p = uKal >= 5.5 ? kfold(pe, uKal, uKRot) : pe;
  int nb = uMode > 0.5 ? min(int(uB[0]), 4) : 0;
  vec2 ev = (uEv.yz * uSize - uSize * 0.5) / s; // the event's place, in the same space
  float evK = uEv.x, evS = uEv.w;

  // Lensing: starlight curves round each body; ripple rings bend it as they run out.
  vec2 lp = p; float dark = 1.0;
  for (int i = 0; i < 4; i++) {
    if (i >= nb) break;
    vec2 c = vec2(uB[4 + i * 6], uB[5 + i * 6]); float R = uB[6 + i * 6], al = uB[7 + i * 6];
    vec2 d = p - c; float dd = dot(d, d) + 1e-4;
    lp -= d * (R * R * 1.6 * al / dd);
    float rr = sqrt(dd) / R;
    lp += d / sqrt(dd) * (uRipple * al * R * 0.22 * sin(mix(rr * 5.5, log(max(rr, 1e-3)) * 8.0 + 2.0 * atan(d.y, d.x), uSpiral) - uRipPhase * 5.7) * exp(-rr / 3.5) * smoothstep(0.8, 1.3, rr));
    dark *= 1.0 - al * (1.0 - smoothstep(R * 0.22, R * 0.5, sqrt(dd)));
  }
  // A wormhole event bends the stars too, a slow pulse.
  if (evK > 2.5 && evS > 0.0) {
    float R = 0.06 * (1.0 + 0.12 * sin(t * 0.9)); vec2 d = pe - ev; float dd = dot(d, d) + 1e-4;
    lp -= d * (R * R * 1.2 * evS / dd);
    dark *= 1.0 - evS * 0.9 * (1.0 - smoothstep(R * 0.4, R * 0.9, sqrt(dd)));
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
      vec2 dc = p - c; float rr = length(dc) / R;
      // Concentric rings, or (spiral) rings running out along two log-spiral arms; the phase breathes with iris.
      float ph = mix(rr * 0.55, log(max(rr, 1e-3)) * 1.4 + atan(dc.y, dc.x) / 3.14159, uSpiral) - uRipPhase;
      float ring = gauss(fract(ph) - 0.5, 0.07) * exp(-rr / 4.0) * smoothstep(1.0, 1.6, rr);
      if (i == 0) w0 = ring * al; if (i == 1) w1 = ring * al;
      acc += spectrum(hue + 0.6 + rr * 0.08 - t * 0.02) * ring * al * (0.16 + 0.12 * uSpiral) * uRipple;
    }
    if (nb >= 2) {
      float sep = length(vec2(uB[4], uB[5]) - vec2(uB[10], uB[11]));
      acc += spectrum(hue + 0.8 - t * 0.03) * w0 * w1 * 3.0 / (1.0 + sep / 0.25) * uRipple;
    }
  }
  acc += comet(pe, t, uComets, uHaze, hue);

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
    // Meld: as the two come together their arms blend into the purple meld (violet into magenta).
    if (uMeldK > 0.0) {
      float l = dot(body, vec3(0.3, 0.5, 0.2));
      body = mix(body, l * 1.5 * mix(VIOLET, PINK, 0.5 + 0.5 * sin(a * 2.0 + t * 0.15)), uMeldK);
    }
    acc += body * al;
  }
  float fa = uB[3];
  if (fa > 0.002) {
    float fd = length(p - vec2(uB[1], uB[2]));
    acc += (spectrum(hue + 0.1) * 0.6 + vec3(0.4)) * fa * (gauss(fd, 0.05) * 0.9 + gauss(fd, 0.22) * 0.25);
  }

  // Attention events (one at a time, eased in and out by evS; never faster than a slow breath).
  if (evS > 0.0) {
    if (evK < 1.5) { // a comet that slows and holds, its haze long and soft (the title sits in it)
      acc += cometAt(pe, ev, uEv2.xy, t, max(uHaze, 0.6), hue, 3.0, 1.6) * evS;
    } else if (evK < 2.5) { // a star that flares and holds: a soft core and four thin rays
      vec2 d = pe - ev; float r = length(d), br = 0.85 + 0.15 * sin(t * 0.8);
      float rays = gauss(abs(d.y), 0.0016) * exp(-abs(d.x) / 0.09) + gauss(abs(d.x), 0.0016) * exp(-abs(d.y) / 0.09);
      acc += (vec3(1.0, 0.98, 0.96) * gauss(r, 0.007) + spectrum(hue + 0.15 + r * 3.0) * (gauss(r, 0.04) * 0.5 + rays * 0.6)) * evS * br;
    } else { // a wormhole: a slow-pulsing ring with a dark throat
      float R = 0.06 * (1.0 + 0.12 * sin(t * 0.9)); vec2 d = pe - ev; float r = length(d), a = atan(d.y, d.x);
      float ring = gauss(r - R, 0.006) + gauss(r - R, 0.03) * 0.3;
      acc += spectrum(a / 6.28318 + hue + t * 0.03) * ring * evS;
      acc += spectrum(hue + 0.6) * gauss(fract(r / R * 0.5 - t * 0.2) - 0.5, 0.08) * exp(-r / (R * 3.0)) * smoothstep(R, R * 1.4, r) * 0.25 * evS;
    }
  }
  if (uEv3.z > 0.001) { // the quasar a wormhole spat out, carrying the name
    vec2 q = (uEv3.xy * uSize - uSize * 0.5) / s;
    acc += quasar(pe - q, 0.035, uEv3.w, t, hue) * uEv3.z;
  }
  acc = acc / (1.0 + acc * 0.35);
  outColor = vec4(acc * clamp(uAmt, 0.0, 1.0), 1.0);
}`;

export interface StarParams {
  t: number; amt: number; hue: number; move: number; emit: number; ripple: number; comets: number; haze: number;
  mode: 0 | 1; // 0 calm (stars only), 1 gravity
  bodies: Float32Array;
  ev: [number, number, number, number]; ev2: [number, number, number, number]; ev3: [number, number, number, number];
  spiral: number; ripPhase: number; meldK: number; kal: number; krot: number;
}

export class StarSky {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  maxScale = 1;
  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    this.prog = p;
    for (const n of ['uSize', 'uT', 'uAmt', 'uHue', 'uMove', 'uEmit', 'uRipple', 'uComets', 'uHaze', 'uMode', 'uB', 'uEv', 'uEv2', 'uEv3', 'uSpiral', 'uRipPhase', 'uMeldK', 'uKal', 'uKRot']) this.u[n] = gl.getUniformLocation(p, n);
    gl.bindVertexArray(gl.createVertexArray());
  }
  private fit() {
    const c = this.canvas, w = c.clientWidth || innerWidth, h = c.clientHeight || innerHeight;
    // The star shader is per-pixel maths with no feedback: a budget of ~1.3 MP keeps it light.
    const k = Math.min(devicePixelRatio || 1, this.maxScale, Math.sqrt(1_300_000 / Math.max(1, w * h)));
    const W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  }
  draw(q: StarParams) {
    this.fit();
    const gl = this.gl, u = this.u;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.prog);
    gl.uniform2f(u.uSize!, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.uT!, q.t); gl.uniform1f(u.uAmt!, q.amt); gl.uniform1f(u.uHue!, q.hue); gl.uniform1f(u.uMove!, q.move);
    gl.uniform1f(u.uEmit!, q.emit); gl.uniform1f(u.uRipple!, q.ripple); gl.uniform1f(u.uComets!, q.comets); gl.uniform1f(u.uHaze!, q.haze);
    gl.uniform1f(u.uMode!, q.mode);
    gl.uniform1fv(u.uB!, q.bodies);
    gl.uniform1f(u.uSpiral!, q.spiral); gl.uniform1f(u.uRipPhase!, q.ripPhase); gl.uniform1f(u.uMeldK!, q.meldK); gl.uniform1f(u.uKal!, q.kal); gl.uniform1f(u.uKRot!, q.krot);
    gl.uniform4fv(u.uEv!, q.ev); gl.uniform4fv(u.uEv2!, q.ev2); gl.uniform4fv(u.uEv3!, q.ev3);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  dispose() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
