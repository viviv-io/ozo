// folof as Playground nodes: the shared port idea (synths/wasm-dsp/ports.ts) with one more signal, `video`, a feed.
// A visual node has video ins and outs (patchable like audio cables) and mod ins: any audio-rate cable from the
// Playground (an LFO, an envelope, an engine's output) can drive any param, read once a frame from an analyser.
// Each node also runs on its own (the folof page, a FolofLayer), and on the bus core (wiriw): its audio analysis comes
// from a bus tap, never a private context.
import type { PortSpec } from '../synths/wasm-dsp/ports';
import { nodeDef } from './nodes';

export type VisualSignal = 'video' | 'mod';

export interface VisualPortSpec { id: string; label: string; dir: 'in' | 'out'; signal: VisualSignal; param?: string }

/** A feed on a cable: the canvas that shows it (another runner reads it as a canvas source). */
export interface VideoFeed { canvas: HTMLCanvasElement | OffscreenCanvas; label: string }

export interface VisualPatchable {
  readonly ports: readonly VisualPortSpec[];
  /** The feed behind a video out. */
  feed(id: string): VideoFeed | null;
  /** Patch a feed into a video in (null unpatches). */
  patch(id: string, feed: VideoFeed | null): void;
  /** The AudioNode a mod cable connects to for a mod in (an analyser read once a frame). */
  modInput(id: string): AudioNode | null;
}

/** Ports for a node kind: its inputs as video ins, one video out, and a mod in per param. */
export function visualPorts(kind: string): VisualPortSpec[] {
  const def = nodeDef(kind);
  if (!def) return [];
  return [
    ...def.inputs.map((label, i): VisualPortSpec => ({ id: `in${i}`, label, dir: 'in', signal: 'video' })),
    { id: 'out', label: 'Out', dir: 'out', signal: 'video' },
    ...def.params.map((p): VisualPortSpec => ({ id: `mod:${p.id}`, label: p.label, dir: 'in', signal: 'mod', param: p.id })),
  ];
}

/** The audio-side ports a visual node offers the existing audio Playground (mod ins only, as PortSpec 'mod'). */
export function audioSidePorts(kind: string): PortSpec[] {
  return visualPorts(kind).filter((p) => p.signal === 'mod').map((p) => ({ id: p.id, label: p.label, dir: 'in', signal: 'mod', param: p.param }));
}

/** Reads a mod cable: connect a cable to `node`, read `value()` once a frame (the cable's latest sample, -1..1). */
export function modReader(ctx: BaseAudioContext): { node: AnalyserNode; value(): number } {
  const an = ctx.createAnalyser(); an.fftSize = 32;
  const buf = new Float32Array(32);
  return { node: an, value: () => { an.getFloatTimeDomainData(buf); return buf[buf.length - 1] ?? 0; } };
}
