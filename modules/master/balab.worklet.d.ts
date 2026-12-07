// Types for balab.worklet.js (plain JS so it loads as an AudioWorklet module untouched by any bundler).
export const BALAB_VERSION: string;
export const TP_PHASES: Float64Array[];
export const TP_BOUND: number;
export const TP_DELAY: number;
export function dbToLin(db: number): number;
export function linToDb(x: number): number;
export function lufsOf(meanSquare: number): number;
export function softClip(x: number, start: number, ceil: number): number;
export const DEFAULTS: { target: number; ceiling: number; trim: number; glue: boolean; follow: boolean; minGain: number; maxGain: number; lookMs: number };
export interface Report { tp: number; tpWin: number; peak: number; overs: number; clicks: number; m: number; s: number; i: number; seconds: number }
export class MeterDsp { constructor(fs: number, channels?: number); process(chans: Float32Array[], n: number): void; report(): Report; reset(): void }
export class BalabDsp {
  constructor(fs: number, o?: Record<string, unknown>);
  metering: boolean; gainDb: number; readonly latency: number;
  set(p: Record<string, unknown>): void;
  process(inp: Float32Array[], out: Float32Array[], n: number): void;
  report(): Report & { inPeak: number; inOvers: number; gain: number; pre: number; gr: number; grMax: number; glue: number; clips: number; latency: number };
  resetMeters(): void;
}
