// A FolofRunner on a page: the frame loop, the signal feed and the comfort rules in one place, so every surface (the
// folof page, the fm stage, Holo, a stream card, the Playground node) runs a graph the same way.
import { comfortState, PERFORMANCE_FPS, subscribeComfort } from 'maia-ui';
import { SignalFeed, type AudioSource, type FeedOptions } from './feed';
import { addNode, connect, disconnect, type Graph } from './graph';
import { modReader, visualPorts, type VisualPatchable, type VideoFeed } from './ports';
import { FolofRunner, type RunnerOptions } from './runner';
import type { SignalFrame } from './signals';

export interface PlayerOptions extends RunnerOptions, FeedOptions {
  graph: Graph;
  /** Audio reaction amount, 0..1. Every preset has one. */
  strength?: number;
  source?: AudioSource | null;
  /** Clock for signals and events (an AudioContext's currentTime, say). Default performance.now() in seconds. */
  clock?: () => number;
  /** Called after each frame with the signals (meters, readouts). */
  onFrame?: (sig: SignalFrame) => void;
}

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

  constructor(readonly canvas: HTMLCanvasElement, private opts: PlayerOptions) {
    this.runner = new FolofRunner(canvas, opts);
    this.runner.setGraph(opts.graph);
    this.strength = opts.strength ?? 0.7;
    this.feed = new SignalFeed(opts.source ?? null, { transport: opts.transport, comfort: () => { const s = comfortState(); return { reduceMotion: s.reduceMotion, noFlashing: s.noFlashing }; } });
    this.offComfort = subscribeComfort(() => { this.held = false; this.fit(); });
    this.fit();
  }

  setGraph(g: Graph): void { this.runner.setGraph(g); this.held = false; }
  /** The picture's own time (seconds; slowed under Reduce Motion). Morphs run on it. */
  get time(): number { return this.t; }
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
    const s = comfortState();
    const minGap = s.performance ? 1000 / PERFORMANCE_FPS : 0;
    if (this.last && now - this.last < minGap) return;
    if (s.calm && this.held) return; // Calm visuals: one frame drawn, then held
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    this.t += dt * (s.reduceMotion ? 0.25 : 1);
    this.fit();
    const clock = this.opts.clock ? this.opts.clock() : now / 1000;
    const sig = this.feed.step(clock, dt);
    this.runner.render({ t: this.t, dt, frame: this.frameNo++, strength: this.strength * (s.reduceMotion ? 0.5 : 1), reduce: s.reduceMotion }, sig);
    this.held = s.calm;
    this.opts.onFrame?.(sig);
  };

  dispose(): void { this.stop(); this.offComfort(); this.feed.source?.dispose?.(); this.runner.dispose(); }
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
