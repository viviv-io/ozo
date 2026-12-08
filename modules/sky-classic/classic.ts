// starfield classic: the star drift and the gravity-iris wormholes as one portable module. No app, React, iris or
// Swift: a canvas, one settings object, WebGL2. Frozen from starfield's sky on 6 Dec 2026 (see README.md).
//
//   const sky = mountClassic(canvas, { ...CLASSIC_DEFAULT, hue: 0.4 });
//   sky.setSettings({ comets: 0 });   // any part, live
//   sky.still();                      // one cheap still frame, no more animation frames (Reduce Motion)
//   sky.still(false);                 // move again
//   sky.dispose();
import DEFAULT_JSON from './classic.json';
import { GravitySim } from './gravity';
import { CLASSIC_FRAG, VERT } from './shader';

export interface ClassicSettings {
  version: 1;
  name: string;
  /** gravity: iris bodies that orbit, spiral in and meld; calm: the star drift alone. */
  mode: 'gravity' | 'calm';
  speed: number;       // 0..2, the clock
  intensity: number;   // 0..1, fades toward the ground
  hue: number;         // 0..1, along the spectrum ecto → violet → pink → amber
  movement: number;    // 0..2, drift, parallax, twinkle and shooting stars
  ripple: number;      // 0..1, rings running out of the bodies, bending the stars
  comets: number;      // 0..1, how often a comet crosses
  haze: number;        // 0..1, the comets' haze tails
  bodies: number;      // 1..3 per cycle
  gravity: number;     // 0.2..2
  mergeRate: number;   // 0..2 (0: they orbit for ever)
  emission: number;    // 0..1, stars thrown out of each body
  quasars: number;     // 0..1, how often a body flares into a quasar
  ground: string;      // #rrggbb
  maxFps: number;      // ≤ 30 recommended
  maxScale: number;    // device pixels per CSS pixel, at most
  pixelBudget: number; // drawing-buffer pixels, at most
}

const RANGES: Partial<Record<keyof ClassicSettings, [number, number]>> = {
  speed: [0, 2], intensity: [0, 1], hue: [0, 1], movement: [0, 2], ripple: [0, 1], comets: [0, 1], haze: [0, 1], bodies: [1, 3],
  gravity: [0.2, 2], mergeRate: [0, 2], emission: [0, 1], quasars: [0, 1], maxFps: [1, 60], maxScale: [0.25, 3], pixelBudget: [100_000, 8_000_000],
};

/** Read settings from anything (a JSON file, a saved look): unknown fields dropped, numbers clamped. */
export function readClassic(raw: unknown, base: ClassicSettings = CLASSIC_DEFAULT): ClassicSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...base };
  for (const [k, [lo, hi]] of Object.entries(RANGES) as [keyof ClassicSettings, [number, number]][]) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) (out as unknown as Record<string, number>)[k] = Math.min(hi, Math.max(lo, v));
  }
  if (o.mode === 'gravity' || o.mode === 'calm') out.mode = o.mode;
  if (typeof o.name === 'string' && o.name.trim()) out.name = o.name.trim().slice(0, 100);
  if (typeof o.ground === 'string' && /^#[\da-f]{6}$/i.test(o.ground)) out.ground = o.ground;
  return out;
}
export const CLASSIC_DEFAULT: ClassicSettings = readClassic(DEFAULT_JSON, {
  version: 1, name: 'starfield classic', mode: 'gravity', speed: 0.5, intensity: 0.9, hue: 0.2, movement: 1, ripple: 0.7, comets: 0.5,
  haze: 0.7, bodies: 2, gravity: 1, mergeRate: 1, emission: 0.6, quasars: 0.4, ground: '#05050a', maxFps: 30, maxScale: 1.5, pixelBudget: 1_300_000,
});

const hex = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];

export interface ClassicHandle {
  setSettings(patch: Partial<ClassicSettings>): void;
  /** One still frame (bodies already in orbit, no comets, calm ripples), then no more frames. still(false) resumes. */
  still(on?: boolean): void;
  readonly settings: ClassicSettings;
  dispose(): void;
}

/** Draw the classic sky on a canvas: ≤ maxFps, paused while the page is hidden. Throws if WebGL2 is missing. */
export function mountClassic(canvas: HTMLCanvasElement, settings: Partial<ClassicSettings> = {}): ClassicHandle {
  let S = readClassic(settings);
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) throw new Error('WebGL2 is not available');
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, CLASSIC_FRAG)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
  const u = Object.fromEntries(['uSize', 'uT', 'uAmt', 'uHue', 'uMove', 'uEmit', 'uRipple', 'uComets', 'uHaze', 'uMode', 'uGround', 'uB'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  gl.bindVertexArray(gl.createVertexArray());

  let sim = new GravitySim();
  let raf = 0, last = 0, clock = 0, isStill = false, disposed = false;
  const fit = () => {
    const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
    const k = Math.min(globalThis.devicePixelRatio || 1, S.maxScale, Math.sqrt(S.pixelBudget / Math.max(1, w * h)));
    const W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  };
  const draw = (t: number, bodies: Float32Array, still: boolean) => {
    fit();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(prog);
    gl.uniform2f(u.uSize!, canvas.width, canvas.height);
    gl.uniform1f(u.uT!, t); gl.uniform1f(u.uAmt!, S.intensity); gl.uniform1f(u.uHue!, S.hue);
    gl.uniform1f(u.uMove!, still ? 0 : S.movement); gl.uniform1f(u.uEmit!, S.emission);
    gl.uniform1f(u.uRipple!, still ? S.ripple * 0.3 : S.ripple); gl.uniform1f(u.uComets!, still ? 0 : S.comets); gl.uniform1f(u.uHaze!, S.haze);
    gl.uniform1f(u.uMode!, S.mode === 'gravity' ? 1 : 0);
    gl.uniform3fv(u.uGround!, hex(S.ground));
    gl.uniform1fv(u.uB!, bodies);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const loop = (now: number) => {
    raf = 0;
    if (disposed || isStill || document.hidden) return;
    raf = requestAnimationFrame(loop);
    if (now - last < 1000 / S.maxFps - 2) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    clock += dt * S.speed;
    draw(clock, sim.step(clock, S), false);
  };
  const start = () => { if (!raf && !disposed && !isStill && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(loop); } };
  const stillFrame = () => {
    // A fresh sim run to 12 s on its own clock, so the frame has bodies in orbit; a few hundred cheap steps, once.
    const s2 = new GravitySim(); let b: Float32Array = s2.out;
    for (let k = 0; k <= 120; k++) b = s2.step(k / 10, S);
    draw(12, b, true);
  };
  const onVis = () => { if (!document.hidden) start(); };
  const onResize = () => { if (isStill) stillFrame(); };
  document.addEventListener('visibilitychange', onVis);
  addEventListener('resize', onResize);
  start();

  return {
    get settings() { return S; },
    setSettings(patch) {
      const before = S; S = readClassic({ ...S, ...patch });
      if (before.bodies !== S.bodies || before.mode !== S.mode) sim = new GravitySim();
      if (isStill) stillFrame();
    },
    still(on = true) {
      isStill = on;
      if (on) { cancelAnimationFrame(raf); raf = 0; stillFrame(); } else start();
    },
    dispose() {
      disposed = true; cancelAnimationFrame(raf); raf = 0;
      document.removeEventListener('visibilitychange', onVis); removeEventListener('resize', onResize);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
