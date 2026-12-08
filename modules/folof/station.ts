// folof on the broadcast station: one preset as the stream's picture, steered on air through folof's control channel.
// The broadcast engine (src/pages/broadcast/engine.ts) loads this only when a stream asks for folof (?folof=<preset>,
// or "folof" on a virtual stream), and draws the layer into its 1920×1080 output canvas in the same frame it draws
// Holo, so the capture never sees a half-drawn picture and never stops.
//  - Opaque presets replace Holo (Holo stops drawing, so the GPU runs one picture). See-through presets (a node with
//    ground 1, such as voxel-overlay) lie over Holo, and Holo's look credit stays on screen.
//  - Turning the layer on or off fades it over MELD_SECONDS; `preset <id>` (from the shell, a chat session's curl, the
//    starfield dashboard, or the Streams page) melds the old picture into the new one. Nothing ever cuts.
//  - Following the channel is on unless the stream says control=0 (folofControl: false), since a station's folof layer
//    is there to be steered.
//  - Drift (drift.ts) works as on the overlay: a stream's `drift` (`voxel-shell:3,prism-drift:1 hold=90 meld=4`, or the
//    overlay's own URL options on the page) moves between looks on its own; `drift …` lines change it live.
//  - Comfort follows the app's settings (Reduce Motion gives the shader's still frame and holds the shell's script).
import { driftFromQuery, driftSpecParams, type DriftPatch, type DriftSettings } from './drift';
import { analyserSource } from './feed';
import type { Graph } from './graph';
import { FolofPlayer } from './player';
import { directorFor, presetById, presetGraph, PRESETS } from './presets';
import { MELD_SECONDS, steerPlayer, type Steering } from './remote';

export interface StationFolofOpts {
  preset: string; control: boolean;
  /** A drift in one line (`voxel-shell:3,prism-drift:1 hold=90`), or null: no drift until a `drift` line. */
  drift?: string | null;
}

/** A one-line drift as a patch that replaces the running set (null or empty: drift off; not a drift: null). */
export function stationDrift(spec: string | null | undefined): DriftPatch | null {
  if (!spec) return { on: false };
  const q = driftSpecParams(spec);
  return q ? driftFromQuery(new URLSearchParams(q), knownPreset) : null;
}

/** A folof preset this station can show. */
export const knownPreset = (id: string): boolean => !!presetById(id);

/** A preset is see-through on the station when one of its nodes drops its ground (ground ≥ 0.5): it lies over Holo
 *  instead of replacing it. Pure (tested). */
export const seeThrough = (g: Graph | null): boolean => !!g?.nodes.some((n) => (n.params.ground ?? 0) >= 0.5);

/** One step of the layer's fade toward `want` (0 off, 1 on) over `seconds`. Pure (tested). */
export const fadeStep = (mix: number, want: 0 | 1, dt: number, seconds = MELD_SECONDS): number =>
  want === 1 ? Math.min(1, mix + dt / seconds) : Math.max(0, mix - dt / seconds);

export class StationFolof {
  readonly canvas: HTMLCanvasElement;
  private host: HTMLDivElement;
  private player: FolofPlayer;
  private steer: Steering;
  /** 0..1: how much of the output the layer covers (it fades in and out). */
  mix = 0;
  private want: 0 | 1 = 1;
  preset: string;
  /** The last lines the channel sent here (for the station log). */
  onLine: ((line: string, from: string) => void) | null = null;
  onPreset: ((id: string) => void) | null = null;

  constructor(o: StationFolofOpts, analyser: AnalyserNode, size: { w: number; h: number }) {
    this.preset = o.preset;
    // its own canvas, off screen like Holo's; its CSS size makes the canvas about the output's pixel size
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.host = document.createElement('div');
    Object.assign(this.host.style, { position: 'fixed', left: '-30000px', top: '0', width: `${size.w / dpr}px`, height: `${size.h / dpr}px`, pointerEvents: 'none' });
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { width: '100%', height: '100%' });
    this.host.append(this.canvas); document.body.append(this.host);
    // preserve: the canvas keeps its picture between frames (Calm holds a frame; the picture check reads it later)
    this.player = new FolofPlayer(this.canvas, { graph: presetGraph(o.preset)!, strength: presetById(o.preset)?.strength ?? 0.7, transparent: true, preserve: true, scale: 0.6, source: analyserSource(analyser), director: directorFor(o.preset) });
    this.steer = steerPlayer(this.player, (id) => presetGraph(id), {
      preset: o.preset,
      follow: o.control,
      drift: o.drift ? stationDrift(o.drift) : null,
      onPreset: (id) => { this.preset = id; this.onPreset?.(id); },
      onLine: (line, from) => this.onLine?.(line, from),
    });
  }
  /** A host's own ask (the Streams page's pickers): the same meld as a shell line. */
  ask(a: { preset?: string; strength?: number; drift?: DriftPatch }): void { this.steer.ask(a); }
  /** The stream card's drift changed: replace the running set (null: drift off). False when it isn't a drift. */
  setDrift(spec: string | null): boolean { const d = stationDrift(spec); if (!d) return false; this.steer.ask({ drift: d }); return true; }
  /** The drift's state, for reports. */
  get drifting(): boolean { return this.steer.drift.settings.on; }
  /** The loved, settled presets (the autopilot drifts between them when the stream has no drift set of its own). */
  static loved(): string[] { return PRESETS.filter((x) => x.loved && !x.experimental).map((x) => x.id); }
  /** The drift's settings now (the stream's autopilot keeps them, to put them back when it hands over). */
  get driftSettings(): DriftSettings { return this.steer.drift.settings; }

  get name(): string { return presetById(this.preset)?.name ?? this.preset; }
  /** Holo stays drawn under the running graph (it drops its ground; `set ground 1` from the shell counts too). */
  get seeThrough(): boolean { return seeThrough(this.player.runner.getGraph()); }
  /** Fully on and opaque: Holo needn't draw at all. */
  get covers(): boolean { return this.mix >= 1 && !this.seeThrough; }
  /** Fading out (and gone once mix reaches 0). */
  get leaving(): boolean { return this.want === 0; }
  get gone(): boolean { return this.want === 0 && this.mix <= 0; }
  show(): void { this.want = 1; }
  hide(): void { this.want = 0; }

  /** One frame: step the fade and draw the preset (now in ms, dt in seconds). */
  frame(now: number, dt: number): void {
    this.mix = fadeStep(this.mix, this.want, dt);
    if (this.mix > 0) this.player.tick(now);
  }

  dispose(): void {
    this.steer.stop();
    const gl = this.player.runner.gl; this.player.dispose();
    try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* gone */ }
    this.host.remove();
  }
}
