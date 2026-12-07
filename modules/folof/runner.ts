// folof's runner: renders a Graph with WebGL2. Every node draws into its own pair of textures (ping-pong, so any node
// can read its last frame), in render order; the output node's feed is drawn to the canvas. One draw call per node.
//
// Comfort (maia-ui): Performance mode drops to 8 frames a second at half resolution; Calm visuals draws one frame
// and holds it; Reduce Motion runs time at a quarter speed and slows the signals. Nothing here plays sound.
import { QUAD_VS, fragmentFor } from './glsl/common';
import { noiseGlsl } from './glsl/noise';
import { inputsOf, renderOrder, type Graph, type GraphNode } from './graph';
import { onFolofEvent } from './events';
import { nodeDef, type NodeDef } from './nodes';
import { captionLines, fillCaption } from './caption';
import { WINDOW_RECT } from './voxel';
import { applyMap, mapValue, smoothTo, type SignalFrame } from './signals';

interface Target { fb: WebGLFramebuffer; tex: WebGLTexture }
interface Prog { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }
/** A starfield classic sky drawn on its own canvas (its module runs its own clock) and uploaded each frame. */
interface ClassicFeed { canvas: HTMLCanvasElement; handle: { setSettings(p: Record<string, unknown>): void; still(on?: boolean): void; dispose(): void } | null; key: string; still: boolean; gone: boolean }
interface NodeState { targets: [Target, Target]; cur: 0 | 1; media: WebGLTexture | null; mediaSize: [number, number]; source: TexImageSource | null; live: boolean; smooth: Map<string, number>; textCanvas?: HTMLCanvasElement; textKey?: string; classic?: ClassicFeed }

export interface RunnerOptions {
  /** Fraction of the canvas's pixel size to render at (soft looks don't need full size). Default 0.5. */
  scale?: number;
  /** Most pixels rendered per frame (Holo's budget idea). Default 1.4 million. */
  pixelBudget?: number;
  /** Keep the drawing buffer for capture (offline renders). */
  preserve?: boolean;
  /** See-through: the canvas keeps the output's alpha (a stream overlay over other video). Default opaque. */
  transparent?: boolean;
  onError?: (nodeId: string, message: string) => void;
}

export interface FrameInfo { t: number; dt: number; frame: number; loop?: number; strength: number; reduce?: boolean }

const AUDIO_UNIFORMS: [string, keyof SignalFrame][] = [
  ['uRms', 'rms'], ['uLow', 'low'], ['uMid', 'mid'], ['uHigh', 'high'], ['uOnset', 'onset'], ['uKick', 'kick'], ['uBeat', 'beat'], ['uBar', 'bar'],
  ['uCentroid', 'centroid'], ['uNote', 'note'], ['uPitch', 'pitch'], ['uVel', 'vel'], ['uMotion', 'motion'], ['uPunch', 'punch'], ['uSection', 'section'],
];

export class FolofRunner {
  readonly gl: WebGL2RenderingContext;
  private graph: Graph | null = null;
  private progs = new Map<string, Prog>();
  private states = new Map<string, NodeState>();
  private copy: Prog;
  private black: WebGLTexture;
  private specTex: WebGLTexture;
  private waveTex: WebGLTexture;
  private specBytes = new Uint8Array(32);
  private waveBytes = new Uint8Array(256);
  private w = 0; private h = 0;
  private half: boolean;
  private overrides = new Map<string, number>();
  /** A meld: the last picture of the old graph, dissolving into the new one over `dur` seconds (t0 set on the next
   *  frame). A preset change on air melds instead of cutting. */
  private meld: { target: Target; t0: number | null; dur: number } | null = null;
  private morph: { from: Map<string, number>; to: Map<string, number>; t0: number; dur: number } | null = null;
  private offEvents: () => void;
  /** Mod cables (Playground): node.param → a reader of -1..1, added as half the param's range. */
  readonly mods = new Map<string, () => number>();
  readonly errors = new Map<string, string>();
  scale: number;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas, private opts: RunnerOptions = {}) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: !!opts.preserve, alpha: !!opts.transparent }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available here.');
    this.gl = gl;
    this.half = !!gl.getExtension('EXT_color_buffer_float');
    this.scale = opts.scale ?? 0.5;
    this.copy = this.compile('__copy', `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform sampler2D uMeld; uniform float uAlpha; uniform float uMix;
void main() { vec4 c = mix(texture(uTex, vUv), texture(uMeld, vUv), uMix); float a = mix(1.0, clamp(c.a, 0.0, 1.0), uAlpha); o = vec4(c.rgb, a); }`)!;
    this.black = this.dataTex(1, 1, new Uint8Array([0, 0, 0, 255]), true);
    this.specTex = this.dataTex(32, 1, this.specBytes, false);
    this.waveTex = this.dataTex(256, 1, this.waveBytes, false);
    // Parameter locks from the event bus: engine = node id (or '*'), param = the param id.
    this.offEvents = onFolofEvent((e) => {
      if (e.type !== 'plock' || !this.graph) return;
      for (const n of this.graph.nodes) if ((e.engine === '*' || e.engine === n.id) && e.param in n.params) this.overrides.set(`${n.id}.${e.param}`, e.value);
    });
  }

  /** Switch to another graph. `meld` > 0 dissolves from the current picture into it over that many seconds. */
  setGraph(g: Graph, meld = 0): void {
    if (meld > 0) this.captureMeld(meld); else this.dropMeld();
    this.graph = g;
    this.overrides.clear();
    for (const id of [...this.states.keys()]) if (!g.nodes.some((n) => n.id === id)) this.dropState(id);
  }
  getGraph(): Graph | null { return this.graph; }
  /** The running graph has a hard-edged node (the voxel garden): it wants full size. */
  get sharp(): boolean { return !!this.graph?.nodes.some((n) => nodeDef(n.kind)?.sharp); }
  /** The size the graph renders at now, in pixels (before the copy to the canvas). */
  get renderSize(): [number, number] { return [this.w, this.h]; }

  /** Set (or clear) the picture behind a media node: an image, a video, a canvas, a camera's <video>. `live` uploads
   *  every frame (video, camera, canvas); otherwise once. */
  setMedia(nodeId: string, source: TexImageSource | null, live = false): void {
    const st = this.state(nodeId);
    st.source = source; st.live = live;
    if (source) this.upload(st);
  }

  /** Morph every param to a snapshot (node.param → value) over `seconds`. */
  morphTo(snapshot: Record<string, number>, seconds: number, now: number): void {
    if (!this.graph) return;
    // a morph still running keeps its targets: two commands in one frame both land
    const was = this.morph?.to;
    const from = new Map<string, number>(), to = new Map<string, number>();
    for (const n of this.graph.nodes) for (const [k, v] of Object.entries(n.params)) { const key = `${n.id}.${k}`, goal = snapshot[key] ?? was?.get(key) ?? v; from.set(key, nodeDef(n.kind)?.params.find((p) => p.id === k)?.options ? goal : v); to.set(key, goal); }
    this.morph = { from, to, t0: now, dur: Math.max(0.01, seconds) };
  }

  /** Render one frame. Deterministic for a given graph, time and signals (the offline renderer relies on this). */
  render(info: FrameInfo, sig: SignalFrame): void {
    const g = this.graph, gl = this.gl;
    if (!g) return;
    this.resize();
    this.stepMorph(info.t);
    // spectrum and wave textures
    for (let i = 0; i < 32; i++) this.specBytes[i] = Math.round(Math.min(1, Math.max(0, sig.spectrum[i] ?? 0)) * 255);
    for (let i = 0; i < 256; i++) this.waveBytes[i] = Math.round(Math.min(1, Math.max(0, (sig.wave[i] ?? 0) * 0.5 + 0.5)) * 255);
    gl.bindTexture(gl.TEXTURE_2D, this.specTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 32, 1, gl.RED, gl.UNSIGNED_BYTE, this.specBytes);
    gl.bindTexture(gl.TEXTURE_2D, this.waveTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RED, gl.UNSIGNED_BYTE, this.waveBytes);
    // a stutter from the mess tool: time holds and jumps at the stutter rate (capped at 3 Hz upstream)
    const t = sig.stutterHz > 0 ? Math.floor(info.t * sig.stutterHz) / sig.stutterHz : info.t;
    let last: Target | null = null;
    for (const n of renderOrder(g)) {
      const def = nodeDef(n.kind);
      if (!def) continue;
      const st = this.state(n.id);
      const dst = st.targets[st.cur ^ 1 as 0 | 1], prev = st.targets[st.cur];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, this.w, this.h);
      const prog = def.media ? this.mediaProgram() : this.programFor(n, def);
      if (!prog) { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); st.cur ^= 1; last = dst; continue; }
      gl.useProgram(prog.p);
      const ins = inputsOf(g, n.id, 4);
      const texs = ins.map((id) => (id ? this.states.get(id) : null)).map((s) => (s ? s.targets[s.cur].tex : this.black));
      for (let i = 0; i < 4; i++) this.bindTex(prog, `uIn${i}`, i, texs[i]!);
      this.bindTex(prog, 'uPrev', 4, prev.tex);
      this.bindTex(prog, 'uSpec', 5, this.specTex);
      this.bindTex(prog, 'uWave', 6, this.waveTex);
      if (def.media) {
        if (def.media === 'text') this.textSource(st, n);
        if (def.media === 'classic') this.classicSource(st);
        if (st.source && st.live) this.upload(st);
        this.bindTex(prog, 'uMedia', 7, st.media ?? this.black);
        gl.uniform2f(this.loc(prog, 'uMediaSize'), st.mediaSize[0], st.mediaSize[1]);
      }
      gl.uniform2f(this.loc(prog, 'uRes'), this.w, this.h);
      gl.uniform1f(this.loc(prog, 'uTime'), t);
      gl.uniform1f(this.loc(prog, 'uDt'), info.dt);
      gl.uniform1i(this.loc(prog, 'uFrame'), info.frame);
      gl.uniform1f(this.loc(prog, 'uLoop'), info.loop ?? (t / 8) % 1);
      gl.uniform1f(this.loc(prog, 'uStrength'), info.strength);
      gl.uniform1f(this.loc(prog, 'uReduce'), info.reduce ? 1 : 0);
      for (const [u, k] of AUDIO_UNIFORMS) gl.uniform1f(this.loc(prog, u), sig[k] as number);
      // params: base (or a lock, or a morph) plus every signal mapping, smoothed per map
      const vals: Record<string, number> | null = def.media === 'classic' ? {} : null;
      for (const p of def.params) {
        let v = this.overrides.get(`${n.id}.${p.id}`) ?? n.params[p.id] ?? p.value;
        if (p.id === 'hue' && sig.colour !== null) v = (v + sig.colour / 8) % 1;
        const mod = this.mods.get(`${n.id}.${p.id}`);
        if (mod) v = Math.min(p.max, Math.max(p.min, v + mod() * 0.5 * (p.max - p.min)));
        for (const m of n.maps ?? []) {
          if (m.param !== p.id) continue;
          const key = `${p.id}<${m.source}`;
          const target = mapValue(m, sig[m.source] as number);
          const s = smoothTo(st.smooth.get(key) ?? target, target, info.dt, m.smooth ?? 0);
          st.smooth.set(key, s);
          v = applyMap(v, p.min, p.max, m.amount, s, info.strength);
        }
        gl.uniform1f(this.loc(prog, `p_${p.id}`), p.int ? Math.round(v) : v);
        if (vals) vals[p.id] = p.int ? Math.round(v) : v;
      }
      if (vals && st.classic) this.classicSettings(st.classic, vals, sig.bpm, !!info.reduce);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      st.cur ^= 1;
      last = dst;
    }
    // to the screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.copy.p);
    gl.uniform1f(this.loc(this.copy, 'uAlpha'), this.opts.transparent ? 1 : 0);
    if (this.opts.transparent) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    this.bindTex(this.copy, 'uTex', 0, last?.tex ?? this.black);
    let mix = 0;
    if (this.meld) {
      if (this.meld.t0 === null) this.meld.t0 = info.t;
      const k = Math.min(1, Math.max(0, (info.t - this.meld.t0) / this.meld.dur));
      mix = 1 - k * k * (3 - 2 * k);
      if (k >= 1) this.dropMeld();
    }
    this.bindTex(this.copy, 'uMeld', 1, this.meld?.target.tex ?? this.black);
    gl.uniform1f(this.loc(this.copy, 'uMix'), mix);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** True while a meld is dissolving. */
  get melding(): boolean { return this.meld !== null; }

  private captureMeld(dur: number) {
    const gl = this.gl, src = this.outputTexture();
    if (!src || !this.w) { this.dropMeld(); return; }
    const target = this.meld?.target ?? this.target();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb); gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.copy.p);
    gl.uniform1f(this.loc(this.copy, 'uAlpha'), 1);
    gl.uniform1f(this.loc(this.copy, 'uMix'), 0);
    this.bindTex(this.copy, 'uTex', 0, src);
    this.bindTex(this.copy, 'uMeld', 1, this.black);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.meld = { target, t0: null, dur };
  }

  private dropMeld() {
    if (!this.meld) return;
    this.gl.deleteFramebuffer(this.meld.target.fb); this.gl.deleteTexture(this.meld.target.tex);
    this.meld = null;
  }

  /** The output node's current texture (to feed another runner sharing this context). */
  outputTexture(): WebGLTexture | null { const s = this.graph ? this.states.get(this.graph.out) : null; return s ? s.targets[s.cur].tex : null; }

  dispose(): void {
    this.offEvents();
    this.dropMeld();
    for (const id of [...this.states.keys()]) this.dropState(id);
    for (const p of this.progs.values()) this.gl.deleteProgram(p.p);
    this.progs.clear();
  }

  // ---- internals ----------------------------------------------------------------------------------------------------

  private resize() {
    const c = this.canvas, budget = this.opts.pixelBudget ?? (this.sharp ? 4_000_000 : 1_400_000);
    let w = Math.max(1, Math.round(c.width * this.scale)), h = Math.max(1, Math.round(c.height * this.scale));
    if (w * h > budget) { const k = Math.sqrt(budget / (w * h)); w = Math.round(w * k); h = Math.round(h * k); }
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.dropMeld();
    for (const id of [...this.states.keys()]) { const s = this.states.get(id)!; this.freeTargets(s); s.targets = [this.target(), this.target()]; }
  }

  private state(id: string): NodeState {
    let s = this.states.get(id);
    if (!s) { s = { targets: [this.target(), this.target()], cur: 0, media: null, mediaSize: [1, 1], source: null, live: false, smooth: new Map() }; this.states.set(id, s); }
    return s;
  }

  private dropState(id: string) {
    const s = this.states.get(id); if (!s) return;
    this.freeTargets(s); if (s.media) this.gl.deleteTexture(s.media);
    if (s.classic) { s.classic.gone = true; s.classic.handle?.dispose(); }
    this.states.delete(id);
  }

  private freeTargets(s: NodeState) { for (const t of s.targets) { this.gl.deleteFramebuffer(t.fb); this.gl.deleteTexture(t.tex); } }

  private target(): Target {
    const gl = this.gl, tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const w = Math.max(1, this.w), h = Math.max(1, this.h);
    if (this.half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { fb, tex };
  }

  private dataTex(w: number, h: number, data: Uint8Array, rgba: boolean): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (rgba) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private upload(st: NodeState) {
    const gl = this.gl, src = st.source!;
    const w = (src as HTMLVideoElement).videoWidth || (src as HTMLImageElement).naturalWidth || (src as { width: number }).width || 1;
    const h = (src as HTMLVideoElement).videoHeight || (src as HTMLImageElement).naturalHeight || (src as { height: number }).height || 1;
    if ((src as HTMLVideoElement).readyState !== undefined && (src as HTMLVideoElement).readyState < 2) return;
    if (!st.media) {
      st.media = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, st.media);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D, st.media);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src); st.mediaSize = [w, h]; } catch { /* tainted or not ready */ }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  private textSource(st: NodeState, n: GraphNode) {
    const raw = n.text ?? 'ozo', text = n.font === 'caption' ? fillCaption(raw) : raw, key = `${text}|${n.font ?? 'sans'}|${this.w}x${this.h}`;
    if (st.textKey === key || typeof document === 'undefined') return;
    const c = (st.textCanvas ??= document.createElement('canvas'));
    c.width = Math.max(64, this.w); c.height = Math.max(32, this.h);
    const g = c.getContext('2d')!;
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    if (n.font === 'serif') titleCard(g, c.width, c.height, text);
    else if (n.font === 'caption') captionCard(g, c.width, c.height, text);
    else if (n.font === 'terminal') terminalCard(g, c.width, c.height, text);
    else {
      const size = Math.min(c.height * 0.32, (c.width * 1.6) / Math.max(3, text.length));
      g.font = `800 ${size}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
      g.fillText(text, c.width / 2, c.height / 2);
    }
    st.textKey = key; st.source = c; st.live = false; this.upload(st);
  }

  private classicSource(st: NodeState) {
    if (st.classic || typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round(this.w / 2)); canvas.height = Math.max(2, Math.round(this.h / 2));
    // made first with a kept buffer, so the module's own getContext gets this one and folof can read its frames
    canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    const feed: ClassicFeed = { canvas, handle: null, key: '', still: false, gone: false };
    st.classic = feed; st.source = canvas; st.live = true;
    import('../../src/command-station/sky/classic').then(({ mountClassic }) => {
      if (feed.gone) return;
      try { feed.handle = mountClassic(canvas, { maxFps: 30, maxScale: 1, pixelBudget: 600_000 }); } catch (e) { this.opts.onError?.('classic', String(e)); }
    }).catch(() => { /* module missing: the node stays black */ });
  }

  private classicSettings(feed: ClassicFeed, v: Record<string, number>, bpm: number | null, reduce: boolean) {
    if (!feed.handle) return;
    const speed = (v.speed ?? 0.5) * (v.tempo && bpm ? Math.min(2, Math.max(0.5, bpm / 120)) : 1);
    const patch = { speed, movement: v.movement, ripple: v.ripple, hue: v.hue, comets: v.comets, bodies: v.bodies, gravity: v.gravity, mode: v.wormholes ? 'gravity' : 'calm' };
    const key = JSON.stringify(patch, (_k, x) => (typeof x === 'number' ? Math.round(x * 50) / 50 : x));
    if (key !== feed.key) { feed.key = key; feed.handle.setSettings(patch); }
    if (reduce !== feed.still) { feed.still = reduce; feed.handle.still(reduce); } // Reduce Motion: one calm still frame, as the module asks
  }

  private mediaProgram(): Prog | null {
    return this.compileCached('__media', `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uMedia; uniform vec2 uMediaSize; uniform vec2 uRes; uniform float p_zoom; uniform float p_x; uniform float p_y; uniform float p_fade;
void main() {
  float rt = uMediaSize.x / max(uMediaSize.y, 1.0), rr = uRes.x / max(uRes.y, 1.0);
  vec2 s = rt > rr ? vec2(rr / rt, 1.0) : vec2(1.0, rt / rr);
  vec2 uv = (vUv - 0.5) * s / max(p_zoom, 0.01) + 0.5 - vec2(p_x, p_y) * 0.5;
  vec3 c = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec3(0.0) : texture(uMedia, uv).rgb;
  o = vec4(c * p_fade, 1.0);
}`, 'media');
  }

  private programFor(n: GraphNode, def: NodeDef): Prog | null {
    const body = n.kind === 'shader' && n.code ? n.code : def.glsl ?? '';
    const key = `${def.kind}:${n.kind === 'shader' ? hash(body) : ''}`;
    return this.compileCached(key, () => fragmentFor(body, def.params.map((p) => p.id), noiseGlsl(def.noise ?? [])), n.id);
  }

  private compileCached(key: string, src: string | (() => string), nodeId: string): Prog | null {
    if (this.progs.has(key)) return this.progs.get(key)!;
    if (this.errors.has(key)) return null;
    try {
      const p = this.compile(key, typeof src === 'string' ? src : src())!;
      this.errors.delete(nodeId);
      return p;
    } catch (e) {
      const msg = (e as Error).message;
      this.errors.set(key, msg); this.errors.set(nodeId, msg);
      this.opts.onError?.(nodeId, msg);
      return null;
    }
  }

  private compile(key: string, fs: string): Prog {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s) ?? 'shader'; gl.deleteShader(s); throw new Error(log); }
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, QUAD_VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    const prog = { p, u: new Map() };
    this.progs.set(key, prog);
    return prog;
  }

  private loc(p: Prog, name: string): WebGLUniformLocation | null {
    if (!p.u.has(name)) p.u.set(name, this.gl.getUniformLocation(p.p, name));
    return p.u.get(name)!;
  }

  private bindTex(p: Prog, name: string, unit: number, tex: WebGLTexture) {
    const l = this.loc(p, name); if (!l) return;
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(l, unit);
  }

  private stepMorph(t: number) {
    const m = this.morph; if (!m || !this.graph) return;
    const k = Math.min(1, Math.max(0, (t - m.t0) / m.dur)), e = k * k * (3 - 2 * k);
    for (const n of this.graph.nodes) for (const key of Object.keys(n.params)) {
      const a = m.from.get(`${n.id}.${key}`), b = m.to.get(`${n.id}.${key}`);
      if (a !== undefined && b !== undefined) n.params[key] = a + (b - a) * e;
    }
    if (k >= 1) this.morph = null;
  }
}

function hash(s: string): string { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

/** ozo's own type (maia-ui's --font stack): captions use it. */
export const CAPTION_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", "Inter", system-ui, sans-serif';
/** A caption on black (the caption node keys it by brightness): a small title, then a big line and a sub line, centred.
 *  Sizes follow the short side, so 3:4, 16:9 and 9:16 all read the same. */
export function captionCard(g: CanvasRenderingContext2D, w: number, h: number, text: string): void {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  const [title, big, sub] = captionLines(text);
  const m = Math.min(w, h);
  const rows: [string, number, string, number][] = [[title, m * 0.034, '500', 0.04], [big, m * 0.085, '600', 0], [sub, m * 0.075, '600', 0]];
  const used = rows.filter((r) => r[0]);
  const total = used.reduce((a, r, i) => a + r[1] * (i === 0 ? 1 : 1.18), 0) + (title && (big || sub) ? m * 0.02 : 0);
  let y = h / 2 - total / 2;
  g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = '#fff';
  for (const [line, size, weight, track] of rows) {
    if (!line) continue;
    g.font = `${weight} ${size}px ${CAPTION_FONT}`;
    if ('letterSpacing' in g) (g as unknown as { letterSpacing: string }).letterSpacing = `${(size * track).toFixed(1)}px`;
    const fit = Math.min(1, (w * 0.88) / Math.max(1, g.measureText(line).width));
    if (fit < 1) g.font = `${weight} ${size * fit}px ${CAPTION_FONT}`;
    g.fillText(line, w / 2, y);
    y += size * fit * 1.18 + (line === title ? m * 0.02 : 0);
  }
  if ('letterSpacing' in g) (g as unknown as { letterSpacing: string }).letterSpacing = '0px';
}

/** A shell on black: the lines bottom-left in a monospace face, the newest at the bottom (the caption node keys it by
 *  brightness and inks it). Output lines are dimmer than commands. */
export const TERMINAL_FONT = '"SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
export function terminalCard(g: CanvasRenderingContext2D, w: number, h: number, text: string): void {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  // the lines are laid out in the window's own shape, then stretched to the whole feed: the window node squeezes the
  // feed back into its rectangle, so the type keeps its proportions there
  const vw = w * WINDOW_RECT.w, vh = h * WINDOW_RECT.h;
  g.save(); g.setTransform(1 / WINDOW_RECT.w, 0, 0, 1 / WINDOW_RECT.h, 0, 0);
  const m = Math.min(vw, vh), size = Math.max(8, m * 0.052), lh = size * 1.42, pad = size * 1.1;
  // title bar: three dots and the title
  const bar = size * 1.9;
  g.fillStyle = '#0d1414'; g.fillRect(0, 0, vw, bar);
  ['#ff6b6b', '#ffcf5c', '#5cff9d'].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(pad + i * size * 1.1, bar / 2, size * 0.32, 0, Math.PI * 2); g.fill(); });
  g.font = `500 ${size * 0.8}px ${TERMINAL_FONT}`; g.fillStyle = '#7d9a95'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('ozo@folof: ~ (shell)', vw / 2, bar / 2);
  const lines = text.split('\n');
  const rows = Math.max(1, Math.floor((vh - bar - pad * 1.2) / lh));
  const shown = lines.slice(-rows);
  let y = vh - pad - (shown.length - 1) * lh;
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  for (const line of shown) {
    const cmd = line.includes('$ ') || line.startsWith('ozo folof');
    g.font = `${cmd ? '600' : '400'} ${size}px ${TERMINAL_FONT}`;
    g.fillStyle = line.includes('RAVE') ? '#ff8fd6' : cmd ? '#9dffd2' : '#4fa889';
    g.fillText(line, pad, y, vw - pad * 2);
    y += lh;
  }
  g.restore();
}

/** A silent-era title card on a dark ground: a double rule frame, corner diamonds and centred lines in a period serif
 *  (the first line large, the rest smaller). Warm ivory ink, never a white ground. */
export const TITLE_SERIF = '"Bodoni Moda", "Playfair Display", Didot, "Bodoni 72", Georgia, "Times New Roman", serif';
export function titleCard(g: CanvasRenderingContext2D, w: number, h: number, text: string): void {
  const ink = '#e6dcc4';
  g.fillStyle = '#050403'; g.fillRect(0, 0, w, h);
  const m = Math.min(w, h) * 0.08, m2 = m + Math.min(w, h) * 0.018;
  g.strokeStyle = ink; g.lineWidth = Math.max(1, h * 0.004); g.strokeRect(m, m, w - 2 * m, h - 2 * m);
  g.lineWidth = Math.max(1, h * 0.0018); g.strokeRect(m2, m2, w - 2 * m2, h - 2 * m2);
  g.fillStyle = ink;
  for (const [x, y] of [[m, m], [w - m, m], [m, h - m], [w - m, h - m]] as const) {
    const d = h * 0.014; g.beginPath(); g.moveTo(x, y - d); g.lineTo(x + d, y); g.lineTo(x, y + d); g.lineTo(x - d, y); g.closePath(); g.fill();
  }
  const lines = text.split('\n');
  const big = Math.min(h * 0.16, (w * 1.3) / Math.max(4, lines[0]!.length));
  const small = big * 0.42;
  const total = big + (lines.length - 1) * small * 1.5;
  let y = h / 2 - total / 2 + big / 2;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((line, i) => {
    const size = i === 0 ? big : small;
    g.font = `${i === 0 ? '700' : 'italic 400'} ${size}px ${TITLE_SERIF}`;
    g.fillText(i === 0 ? line.toUpperCase() : line, w / 2, y);
    if (i === 0 && lines.length > 1) { g.fillRect(w / 2 - w * 0.12, y + big * 0.62, w * 0.24, Math.max(1, h * 0.003)); y += big * 0.5 + small; }
    else y += small * 1.5;
  });
}
