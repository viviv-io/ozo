// Holo: the hub's living background. Forked from iris (iris-lab src/iris, kept unchanged in ./iris; see FORK.md).
// From iris it keeps the shape of the renderer: WebGL2, a feedback ping-pong that warps and fades the last frame,
// a noise texture for the flow field, a pixel budget, eased blends between looks, and Reduce Motion.
// New here: the foil smear, instanced dichroic shards and their beams (simulated in WASM or JS), the data grid,
// static and hit tears, real audio from the shared player, and play: lean, ripple, nudges, greeting, settling.

import { SILENT, type HoloSignal } from './signal';
import { DEFAULT_PARAMS, hexRgb, lerpParams, type HoloParams } from './params';
import { DISPLAY_FS, FEEDBACK_FS, QUAD_VS, SHARD_FS, SHARD_VS } from './shaders';
import { JsShards, OUT, wasmShards, type ShardSim } from './shards';

export type Nudge = 'nav' | 'hover' | 'keep' | 'discard' | 'longer' | 'run' | 'done' | 'error' | 'approve' | 'reject';

export interface HoloStats { fps: number; frameMs: number; simMs: number; sim: 'wasm' | 'js' | 'none'; shards: number; pixels: number; idle: boolean }

export interface HoloOptions {
  params?: HoloParams;
  reducedMotion?: boolean;
  wasm?: boolean;
  /** Fraction of the CSS pixel size the field renders at; it is soft, so 0.5 looks the same and costs a quarter. */
  scale?: number;
  wasmUrl?: string;
  /** Where the sound comes from: called once a frame. Leave it out and Holo only plays with the pointer and nudges. */
  signal?: () => HoloSignal;
}

function compile(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  const u = new Proxy({} as Record<string, WebGLUniformLocation | null>, { get: (c, k: string) => (k in c ? c[k] : (c[k] = gl.getUniformLocation(p, k))) });
  return { p, u };
}

interface Target { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }

export class HoloEngine {
  private gl: WebGL2RenderingContext;
  private fb: ReturnType<typeof compile>; private shard: ReturnType<typeof compile>; private disp: ReturnType<typeof compile>;
  private vao: WebGLVertexArrayObject; private ivao: WebGLVertexArrayObject; private ibuf: WebGLBuffer;
  private noise: WebGLTexture;
  private a: Target | null = null; private b: Target | null = null;
  private raf = 0; private last = 0; private t = 0;
  private from: HoloParams; private to: HoloParams; private cur: HoloParams; private blend = 1; private blendDur = 1;
  private sim: ShardSim | null = null; private simCount = -1; private simLoading = false;
  private sig: HoloSignal = { playing: false, level: 0, bass: 0, low: 0, mid: 0, high: 0, brightness: 0, onset: 0 };
  private energy = 0; private bass = 0; private high = 0; private hit = 0; private flash = 0;
  private pointer = { x: 0, y: 0, on: 0, lastMove: 0 };
  private ripple = { x: 0, y: 0, age: -1 };
  private orderBoost = 0; private satBoost = 0; private hueKick = 0; private calm = 0; private quiet = 0;
  private frames: number[] = []; private simMs = 0; private skip = false;
  private reduce: boolean; private useWasm: boolean; private scale: number; private wasmUrl: string;
  private enabled = true;
  private signal?: () => HoloSignal;
  private canvas: HTMLCanvasElement;
  stats: HoloStats = { fps: 0, frameMs: 0, simMs: 0, sim: 'none', shards: 0, pixels: 0, idle: false };

  constructor(canvas: HTMLCanvasElement, o: HoloOptions = {}) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    gl.getExtension('EXT_color_buffer_float');
    this.from = this.to = this.cur = o.params ?? DEFAULT_PARAMS;
    this.reduce = Boolean(o.reducedMotion); this.useWasm = o.wasm !== false; this.scale = o.scale ?? 0.55;
    this.wasmUrl = o.wasmUrl ?? '/holo-shards.wasm'; this.signal = o.signal;
    this.fb = compile(gl, QUAD_VS, FEEDBACK_FS);
    this.shard = compile(gl, SHARD_VS, SHARD_FS);
    this.disp = compile(gl, QUAD_VS, DISPLAY_FS);
    this.vao = gl.createVertexArray()!;
    this.ivao = gl.createVertexArray()!;
    this.ibuf = gl.createBuffer()!;
    gl.bindVertexArray(this.ivao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibuf);
    const la = gl.getAttribLocation(this.shard.p, 'aA'), lb = gl.getAttribLocation(this.shard.p, 'aB');
    gl.enableVertexAttribArray(la); gl.vertexAttribPointer(la, 4, gl.FLOAT, false, OUT * 4, 0); gl.vertexAttribDivisor(la, 1);
    gl.enableVertexAttribArray(lb); gl.vertexAttribPointer(lb, 2, gl.FLOAT, false, OUT * 4, 16); gl.vertexAttribDivisor(lb, 1);
    gl.bindVertexArray(null);
    // value noise texture, as in iris
    const N = 256, data = new Uint8Array(N * N * 4);
    for (let i = 0; i < data.length; i++) data[i] = Math.floor(Math.random() * 256);
    this.noise = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    canvas.addEventListener('webglcontextlost', this.lost);
    this.greet();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- the API the hub uses ----------
  setParams(p: HoloParams, seconds = 1.2) { this.from = this.cur; this.to = p; this.blend = 0; this.blendDur = Math.max(0.01, seconds); }
  get params() { return this.to; }
  setReducedMotion(on: boolean) { this.reduce = on; }
  setEnabled(on: boolean) { this.enabled = on; if (on && !this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.loop); } }
  /** Calm: slower, darker, settles into the rosette. */
  setCalm(on: boolean) { this.calm = on ? 1 : 0; }
  async setWasm(on: boolean) { this.useWasm = on; this.simCount = -1; }
  /** Pointer in CSS pixels of the window. */
  pointerAt(x: number, y: number) {
    const r = this.canvas.getBoundingClientRect(), asp = r.width / Math.max(1, r.height);
    this.pointer.x = ((x - r.left) / r.width * 2 - 1) * asp; this.pointer.y = -((y - r.top) / r.height * 2 - 1);
    this.pointer.on = 1; this.pointer.lastMove = performance.now();
  }
  pointerLeft() { this.pointer.on = 0; }
  click(x: number, y: number) { this.pointerAt(x, y); this.ripple = { x: this.pointer.x, y: this.pointer.y, age: 0 }; this.flash = Math.max(this.flash, 0.35); }
  /** Something happened in the app: each nudge moves the field a little differently, so it never sits still. */
  nudge(kind: Nudge, strength = 1) {
    const s = strength * (this.reduce ? 0.5 : 1);
    switch (kind) {
      case 'nav': this.hueKick += 0.04 * s; this.hit = Math.max(this.hit, 0.25 * s); break;
      case 'hover': this.satBoost = Math.max(this.satBoost, 0.12 * s); break;
      case 'keep': case 'approve': this.orderBoost = Math.min(1, this.orderBoost + 0.6 * s); this.satBoost = Math.max(this.satBoost, 0.4 * s); this.flash = 0.5 * s; break;
      case 'discard': case 'reject': this.hit = Math.max(this.hit, 0.8 * s); this.orderBoost = 0; this.satBoost = -0.25 * s; break;
      case 'longer': this.hueKick += 0.08 * s; this.hit = Math.max(this.hit, 0.4 * s); break;
      case 'run': this.satBoost = Math.max(this.satBoost, 0.3 * s); this.hit = Math.max(this.hit, 0.3 * s); break;
      case 'done': this.orderBoost = Math.min(1, this.orderBoost + 0.4 * s); this.flash = 0.6 * s; break;
      case 'error': this.hit = Math.max(this.hit, 1 * s); this.hueKick -= 0.12 * s; break;
    }
  }
  /** The greeting: everything starts gathered in the centre as a rosette and blooms out. */
  greet() { this.orderBoost = 1; this.flash = 0.6; this.simCount = -1; }
  dispose() { cancelAnimationFrame(this.raf); this.raf = 0; this.canvas.removeEventListener('webglcontextlost', this.lost); }

  // ---------- internals ----------
  private lost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(this.raf); this.raf = 0; };

  private async ensureSim(count: number, aspect: number) {
    if (this.simLoading || (this.simCount === count && this.sim && (this.sim.kind === 'wasm') === this.useWasm)) return;
    if (count === 0) { this.sim = null; this.simCount = 0; return; }
    this.simLoading = true;
    try {
      this.sim = this.useWasm ? await wasmShards(count, (Math.random() * 1e9) | 0, aspect, this.wasmUrl).catch(() => new JsShards(count, 7, aspect)) : new JsShards(count, (Math.random() * 1e9) | 0, aspect);
      this.simCount = count;
    } finally { this.simLoading = false; }
  }

  private target(w: number, h: number): Target {
    const gl = this.gl, tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const half = Boolean(gl.getExtension('EXT_color_buffer_float'));
    gl.texImage2D(gl.TEXTURE_2D, 0, half ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w, h };
  }

  private resize() {
    const cw = this.canvas.clientWidth || innerWidth, ch = this.canvas.clientHeight || innerHeight;
    const budget = Math.sqrt(1_400_000 / Math.max(1, cw * ch));
    const s = Math.min((devicePixelRatio || 1) * this.scale, budget, 1.5);
    const w = Math.max(2, Math.round(cw * s)), h = Math.max(2, Math.round(ch * s));
    if (this.a && this.a.w === w && this.a.h === h) return;
    this.canvas.width = w; this.canvas.height = h;
    for (const t of [this.a, this.b]) if (t) { this.gl.deleteFramebuffer(t.fb); this.gl.deleteTexture(t.tex); }
    this.a = this.target(w, h); this.b = this.target(w, h);
    this.stats.pixels = w * h;
  }

  private loop = (now: number) => {
    this.raf = this.enabled ? requestAnimationFrame(this.loop) : 0;
    if (!this.enabled || document.hidden) { this.last = now; return; }
    const sig = this.signal ? this.signal() : SILENT;
    // Light when nothing plays: 30 frames a second after a few quiet seconds.
    const active = sig.playing || now - this.pointer.lastMove < 2500 || this.hit > 0.05 || this.blend < 1 || this.ripple.age >= 0;
    this.quiet = active ? 0 : this.quiet + (now - this.last) / 1000;
    this.stats.idle = this.quiet > 3;
    if (this.stats.idle) { this.skip = !this.skip; if (this.skip) return; }
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    const f0 = performance.now();
    this.update(dt, sig);
    this.render(dt);
    const ft = performance.now() - f0;
    this.frames.push(now);
    while (this.frames.length && now - this.frames[0] > 1000) this.frames.shift();
    this.stats.fps = this.frames.length; this.stats.frameMs = this.stats.frameMs * 0.9 + ft * 0.1;
    this.stats.simMs = this.simMs; this.stats.sim = this.sim ? this.sim.kind : 'none'; this.stats.shards = this.sim?.count ?? 0;
  };

  private update(dt: number, sig: HoloSignal) {
    this.sig = sig;
    if (this.blend < 1) { this.blend = Math.min(1, this.blend + dt / this.blendDur); const k = this.blend * this.blend * (3 - 2 * this.blend); this.cur = lerpParams(this.from, this.to, k); }
    const p = this.cur, react = p.reaction * (this.reduce ? 0.5 : 1);
    const ease = (x: number, y: number, up: number, down: number) => x + (y - x) * (1 - Math.exp(-dt / (y > x ? up : down)));
    this.energy = ease(this.energy, sig.level * react, 0.05, 0.5);
    this.bass = ease(this.bass, sig.bass * react, 0.04, 0.3);
    this.high = ease(this.high, sig.high * react, 0.03, 0.25);
    if (sig.onset > 0) this.hit = Math.max(this.hit, Math.min(1, sig.onset * react));
    this.hit *= Math.exp(-dt * 4.5);
    this.flash *= Math.exp(-dt * 2.5);
    this.satBoost *= Math.exp(-dt * 1.5);
    this.orderBoost *= Math.exp(-dt * 0.35);
    if (this.ripple.age >= 0) { this.ripple.age += dt; if (this.ripple.age > 1.6) this.ripple.age = -1; }
    if (performance.now() - this.pointer.lastMove > 4000) this.pointer.on *= Math.exp(-dt);
    const speed = (this.reduce ? 0.35 : 1) * (1 - this.calm * 0.5);
    this.t += dt * (0.6 + p.drift * 0.6 + this.energy * 0.8) * speed;
  }

  private render(dt: number) {
    const gl = this.gl;
    this.resize();
    const a = this.a!, b = this.b!;
    const p = this.cur, asp = a.w / a.h;
    const ang = (p.angle * Math.PI) / 180, dir = [Math.cos(ang), Math.sin(ang)];
    const hue = p.hue + this.hueKick + this.sig.brightness * 0.05;
    const sat = Math.max(0, p.saturation * (1 - this.calm * 0.3) + this.satBoost + this.flash * 0.3 + this.hit * 0.2);
    // resting settles into the rosette; playing and hits break it
    const settle = Math.min(1, this.quiet / 20) * 0.6 + this.calm * 0.4;
    const order = Math.min(1, Math.max(0, p.order + this.orderBoost + settle - this.energy * 0.6 - this.hit * 0.8));
    const count = this.reduce ? Math.min(Math.round(p.shards), 600) : Math.round(p.shards);
    if (this.simCount !== count || (this.sim && (this.sim.kind === 'wasm') !== this.useWasm)) void this.ensureSim(count, asp);

    // pass 1: feedback
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb); gl.viewport(0, 0, b.w, b.h);
    gl.useProgram(this.fb.p); gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a.tex); gl.uniform1i(this.fb.u.uPrev, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.noise); gl.uniform1i(this.fb.u.uNoise, 1);
    const u = this.fb.u;
    gl.uniform1f(u.uTime, this.t); gl.uniform1f(u.uAspect, asp);
    gl.uniform1f(u.uDecay, Math.pow(this.reduce ? 0.95 : 0.935 + p.smear * 0.04, dt * 60));
    gl.uniform1f(u.uSmear, p.smear); gl.uniform2f(u.uDir, dir[0], dir[1]);
    gl.uniform1f(u.uEnergy, this.energy); gl.uniform1f(u.uBass, this.bass); gl.uniform1f(u.uHit, this.hit + this.flash * 0.5);
    gl.uniform1f(u.uDrift, p.drift * (this.reduce ? 0.4 : 1)); gl.uniform1f(u.uShimmer, p.shimmer);
    gl.uniform2f(u.uPointer, this.pointer.x, this.pointer.y); gl.uniform1f(u.uLean, this.pointer.on * p.reaction);
    gl.uniform3f(u.uRipple, this.ripple.x, this.ripple.y, this.reduce ? -1 : this.ripple.age);
    gl.uniform1f(u.uHue, hue); gl.uniform1f(u.uSpread, p.spread); gl.uniform1f(u.uSat, sat);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // pass 2: shards and beams, into the same buffer so they leave silky trails
    if (this.sim && this.sim.count > 0) {
      const s0 = performance.now();
      this.sim.step(dt, this.t, order, this.energy, this.hit > 0.2 ? this.sig.onset * p.reaction : 0, this.pointer.x, this.pointer.y,
        this.pointer.on * (this.reduce ? 0.3 : 1), this.ripple.x, this.ripple.y, this.reduce ? -1 : this.ripple.age, p.reaction * (this.reduce ? 0.3 : 1), p.drift * (this.reduce ? 0.4 : 1), this.bass);
      this.simMs = this.simMs * 0.9 + (performance.now() - s0) * 0.1;
      const data = this.sim.out();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ibuf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.useProgram(this.shard.p); gl.bindVertexArray(this.ivao);
      const su = this.shard.u;
      gl.uniform1f(su.uAspect, asp); gl.uniform1f(su.uScale, p.shardSize); gl.uniform2f(su.uDir, dir[0], dir[1]);
      gl.uniform1f(su.uRefract, p.refraction); gl.uniform1f(su.uTime, this.t); gl.uniform1f(su.uShimmer, p.shimmer);
      gl.uniform1f(su.uSat, sat); gl.uniform1f(su.uEnergy, this.energy); gl.uniform1f(su.uHue, hue); gl.uniform1f(su.uSpread, p.spread);
      gl.enable(gl.BLEND);
      if (p.refraction > 0.01) { gl.blendFunc(gl.ONE, gl.ONE); gl.uniform1i(su.uBeam, 1); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.sim.count); }
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1i(su.uBeam, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.sim.count);
      gl.disable(gl.BLEND);
    }

    // pass 3: to the screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, b.w, b.h);
    gl.useProgram(this.disp.p); gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, b.tex);
    const d = this.disp.u, g = hexRgb(p.ground);
    gl.uniform1i(d.uTex, 0); gl.uniform2f(d.uRes, b.w, b.h); gl.uniform1f(d.uTime, this.t); gl.uniform1f(d.uAspect, asp);
    gl.uniform3f(d.uGround, g[0], g[1], g[2]); gl.uniform1f(d.uGrid, p.grid); gl.uniform1f(d.uGrain, p.grain);
    gl.uniform1f(d.uHit, this.hit); gl.uniform1f(d.uVeil, Math.min(1, p.veil + this.calm * 0.25)); gl.uniform1f(d.uRefract, p.refraction);
    gl.uniform1f(d.uEnergy, this.energy); gl.uniform1f(d.uHigh, this.high); gl.uniform1f(d.uReduce, this.reduce ? 1 : 0);
    gl.uniform2f(d.uDir, dir[0] / b.w * 600, dir[1] / b.h * 600);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    this.a = b; this.b = a;
  }
}
