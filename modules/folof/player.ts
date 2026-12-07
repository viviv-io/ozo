// A FolofRunner on a page: the frame loop, the signal feed and the comfort rules in one place, so every surface (the
// folof page, the fm stage, Holo, a stream card, the Playground node) runs a graph the same way.
import { comfortState, PERFORMANCE_FPS, subscribeComfort } from 'maia-ui';
import { SignalFeed, type AudioSource, type FeedOptions } from './feed';
import { addNode, connect, disconnect, type Graph } from './graph';
import { modReader, visualPorts, type VisualPatchable, type VideoFeed } from './ports';
import { FolofRunner, type RunnerOptions } from './runner';
import type { SignalFrame } from './signals';
import type { Director } from './director';

export interface PlayerOptions extends RunnerOptions, FeedOptions {
  graph: Graph;
  /** Audio reaction amount, 0..1. Every preset has one. */
  strength?: number;
  source?: AudioSource | null;
  /** Clock for signals and events (an AudioContext's currentTime, say). Default performance.now() in seconds. */
  clock?: () => number;
  /** Called after each frame with the signals (meters, readouts). */
  onFrame?: (sig: SignalFrame) => void;
  /** Step the render size down when frames run slow, and back up when there is room (default on). */
  autoQuality?: boolean;
  /** A terminal director that types commands and steers the graph (presets with `director`). */
  director?: Director | null;
}

/** Automatic quality: a slow-frame watcher that steps the runner's render scale down (to a floor) and back up.
 *  When a step back up runs slow again it holds for `holdFor` seconds, then tries again (a busy machine calms down;
 *  the picture should not stay soft for good). Pure, so the tests can drive it with made-up frame times. */
export class QualityGovernor {
  private avg = 1 / 60;
  private slow = 0;
  private fast = 0;
  private sinceUp = Infinity;
  private holdLeft = 0;
  constructor(public base: number, public floor = 0.2, readonly target = 1 / 55, readonly holdFor = 30) {}
  /** A step back up ran slow, so it waits before trying again. */
  get held(): boolean { return this.holdLeft > 0; }
  /** New limits (a graph with hard edges wants a higher base and floor); starts judging afresh. */
  retune(base: number, floor: number): void { this.base = base; this.floor = Math.min(floor, base); this.reset(); }
  /** Forget the trend (back from a hidden tab, a new graph). */
  reset(): void { this.avg = 1 / 60; this.slow = 0; this.fast = 0; this.sinceUp = Infinity; this.holdLeft = 0; }
  /** Feed one frame's gap in seconds; returns the scale to use (the same as before unless it steps). */
  step(dt: number, scale: number): number {
    if (dt <= 0 || dt > 0.25) return scale; // a hidden tab or a hitch, not a trend
    if (scale < this.floor) return this.floor;
    if (scale > this.base) return this.base;
    this.avg += (dt - this.avg) * 0.08;
    this.sinceUp += dt;
    this.holdLeft = Math.max(0, this.holdLeft - dt);
    if (this.avg > this.target && dt > this.target) { this.slow += dt; this.fast = 0; } else if (dt <= this.target) { this.fast += dt; this.slow = 0; }
    if (this.slow > 0.75 && scale > this.floor) {
      this.slow = 0; this.avg = this.target; // judge the new size on its own frames
      if (this.sinceUp < 3) this.holdLeft = this.holdFor;
      return Math.max(this.floor, +(scale * 0.8).toFixed(3));
    }
    if (!this.held && this.fast > 8 && scale < this.base) { this.fast = 0; this.sinceUp = 0; return Math.min(this.base, +(scale * 1.12).toFixed(3)); }
    return scale;
  }
}

/** Render scale limits: soft looks render at half size and may drop to a fifth; hard-edged ones (the voxel garden)
 *  render at full size and never drop below 0.6, where blur starts to show on block edges. */
export const SOFT_SCALE = { base: 0.5, floor: 0.2 };
export const SHARP_SCALE = { base: 1, floor: 0.6 };

const SHARP_KEY = 'ozo.folof.sharp';
/** The Sharp override: full size always, no automatic step-down (this machine's choice). */
export function loadSharp(): boolean { try { return globalThis.localStorage?.getItem(SHARP_KEY) === '1'; } catch { return false; } }
export function saveSharp(on: boolean): void { try { globalThis.localStorage?.setItem(SHARP_KEY, on ? '1' : '0'); } catch { /* private mode */ } }

export class FolofPlayer {
  readonly runner: FolofRunner;
  readonly feed: SignalFeed;
  strength: number;
  private raf = 0;
  private last = 0;
  private t = 0;
  private frameNo = 0;
  private held = false;
  private offComfort: () => void;
  private running = false;
  private governor: QualityGovernor | null;
  private sharpOn = false;
  private sharpGraph = false;
  private offVisible: () => void = () => {};

  constructor(readonly canvas: HTMLCanvasElement, private opts: PlayerOptions) {
    this.runner = new FolofRunner(canvas, opts);
    this.runner.setGraph(opts.graph);
    this.strength = opts.strength ?? 0.7;
    this.governor = opts.autoQuality === false ? null : new QualityGovernor(this.runner.scale);
    this.tune();
    if (typeof document !== 'undefined') {
      const vis = () => { if (!document.hidden) this.governor?.reset(); };
      document.addEventListener('visibilitychange', vis);
      this.offVisible = () => document.removeEventListener('visibilitychange', vis);
    }
    this.feed = new SignalFeed(opts.source ?? null, { transport: opts.transport, comfort: () => { const s = comfortState(); return { reduceMotion: s.reduceMotion, noFlashing: s.noFlashing }; } });
    this.offComfort = subscribeComfort(() => { this.held = false; this.fit(); });
    this.fit();
  }

  /** Switch graphs; `meld` seconds dissolve from the old picture (0 cuts). */
  setGraph(g: Graph, meld = 0): void { this.runner.setGraph(g, meld); this.held = false; this.tune(); }

  /** Sharp: render at full size always, with no automatic step-down. */
  get sharp(): boolean { return this.sharpOn; }
  set sharp(on: boolean) { this.sharpOn = on; this.tune(true); }

  /** Set the render scale limits for the graph: a hard-edged one renders at full size (unless the host fixed a scale). */
  private tune(force = false): void {
    if (!this.governor) return;
    const sharpGraph = this.runner.sharp;
    if (!force && sharpGraph === this.sharpGraph) return;
    this.sharpGraph = sharpGraph;
    const fixed = this.opts.scale; // a host's own scale (the broadcast station's 0.6) stays: its cost is the host's call
    const lim = this.sharpOn ? { base: 1, floor: 1 }
      : fixed !== undefined ? { base: fixed, floor: Math.min(fixed, sharpGraph ? SHARP_SCALE.floor : SOFT_SCALE.floor) }
      : sharpGraph ? SHARP_SCALE : SOFT_SCALE;
    this.governor.retune(lim.base, lim.floor);
    this.runner.scale = lim.base;
  }
  setDirector(d: Director | null): void { this.opts.director = d; }
  get director(): Director | null { return this.opts.director ?? null; }
  /** The picture's own time (seconds; slowed under Reduce Motion). Morphs run on it. */
  get time(): number { return this.t; }
  /** The render scale now (after any automatic step-down), as a fraction of the base. */
  get quality(): number { return this.governor ? this.runner.scale / this.governor.base : 1; }
  /** What the picture renders at against the canvas: [render width, render height, canvas width, canvas height]. */
  get resolution(): [number, number, number, number] { const [w, h] = this.runner.renderSize; return [w, h, this.canvas.width, this.canvas.height]; }
  /** The clock signals and events run on (an AudioContext's currentTime once sound plays). */
  setClock(f: (() => number) | undefined): void { this.opts.clock = f; }
  setSource(s: AudioSource | null): void { this.feed.source?.dispose?.(); this.feed.source = s; }

  start(): void { if (this.running) return; this.running = true; this.last = 0; this.raf = requestAnimationFrame(this.loop); }
  stop(): void { this.running = false; cancelAnimationFrame(this.raf); }

  /** Match the canvas to its CSS size (device pixels capped at 2x; half in Performance mode). */
  fit(): void {
    const c = this.canvas, dpr = Math.min(2, globalThis.devicePixelRatio || 1) * (comfortState().performance ? 0.5 : 1);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }

  private loop = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    if (typeof document !== 'undefined' && document.hidden) { this.last = 0; return; }
    this.tick(now);
  };

  /** Draw one frame at `now` (ms, a rAF time). start() calls it every frame; a host with its own frame loop (the
   *  broadcast station, which draws folof into its output canvas in the same task) calls it instead of start(). */
  tick(now: number): void {
    const s = comfortState();
    const minGap = s.performance ? 1000 / PERFORMANCE_FPS : 0;
    if (this.last && now - this.last < minGap) return;
    if (s.calm && this.held) return; // Calm visuals: one frame drawn, then held
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    if (this.governor && !s.performance) this.runner.scale = this.governor.step(dt, this.runner.scale);
    this.t += dt * (s.reduceMotion ? 0.25 : 1);
    this.fit();
    const clock = this.opts.clock ? this.opts.clock() : now / 1000;
    const sig = this.feed.step(clock, dt);
    const g = this.runner.getGraph();
    if (this.opts.director && g) this.opts.director.step(this.t, g, (snap, sec, now) => this.runner.morphTo(snap, sec, now), s.reduceMotion);
    this.runner.render({ t: this.t, dt, frame: this.frameNo++, strength: this.strength * (s.reduceMotion ? 0.5 : 1), reduce: s.reduceMotion }, sig);
    this.held = s.calm;
    this.opts.onFrame?.(sig);
  }

  dispose(): void { this.stop(); this.offComfort(); this.offVisible(); this.feed.source?.dispose?.(); this.runner.dispose(); }
}


/** One node of a running player as a Playground node: its video ins and out, and a mod in per param. */
export function folofPatchable(player: FolofPlayer, nodeId: string, ctx?: BaseAudioContext): VisualPatchable {
  const g0 = player.runner.getGraph();
  const node = g0?.nodes.find((n) => n.id === nodeId);
  const ports = node ? visualPorts(node.kind) : [];
  const readers = new Map<string, ReturnType<typeof modReader>>();
  return {
    ports,
    feed: (id) => (id === 'out' ? { canvas: player.canvas, label: nodeId } : null),
    patch(id, feed: VideoFeed | null) {
      const port = Number(id.replace('in', ''));
      let g = player.runner.getGraph(); if (!g || !Number.isFinite(port)) return;
      g = disconnect(g, nodeId, port);
      if (feed) {
        const r = addNode(g, 'canvas'); g = connect(r.graph, r.id, nodeId, port);
        player.setGraph(g);
        player.runner.setMedia(r.id, feed.canvas as TexImageSource, true);
      } else player.setGraph(g);
    },
    modInput(id) {
      if (!ctx || !id.startsWith('mod:')) return null;
      const param = id.slice(4);
      let r = readers.get(param);
      if (!r) { r = modReader(ctx); readers.set(param, r); player.runner.mods.set(`${nodeId}.${param}`, r.value); }
      return r.node;
    },
  };
}
