// Types for processor.js (plain JavaScript because it runs as an AudioWorklet module).
export interface Shape { t: number; s: number; p: number; pw: number }
export declare const TAU: number;
export declare const OS: number;
export declare const K_MAX: number;
export declare const RES_MAKEUP: number;
export declare const SLOPES: readonly string[];
export declare const LFO_SHAPES: readonly string[];
export declare const SYNC_DIVS: readonly string[];
export declare const SYNC_BEATS: readonly number[];
export declare const MOD_SOURCES: readonly string[];
export declare const MOD_DESTS: readonly string[];
export declare const MOD_SCALE: readonly number[];
export declare const GLIDE_TYPES: readonly string[];
export declare const PRIORITIES: readonly string[];
export declare const CORE_DEFAULTS: Readonly<Record<string, number>>;
export declare function midiHz(n: number): number;
export declare function softClip(y: number): number;
export declare function shapeOf(wave: number, pwm?: number): Shape;
export declare function naive(ph: number, sh: Shape): number;
export declare function halfband(K?: number, beta?: number): Float64Array;
export declare function multidrive(x: number, amt: number): number;
export declare class Rng { constructor(seed?: number); next(): number }
export declare class OscBank {
  p1: number; p2: number; o1: number; o2: number; os: number;
  step(inc1: number, inc2: number, sh1: Shape, sh2: Shape, sync: boolean, subDiv: number): void;
}
export declare class Upsampler { a: number; b: number; push(v: number): void }
export declare class Downsampler { push(a: number, b: number): number }
export declare class Ladder {
  constructor(sr: number);
  k: number;
  set(hz: number, res: number, slope: number): void;
  tick(x: number): number;
  reset(): void;
}
export declare class Env {
  constructor(sr: number);
  level: number;
  stage: number;
  set(delay: number, attack: number, hold: number, decay: number, sustain: number, release: number, loop?: boolean): void;
  gateOn(): void;
  gateOff(): void;
  kill(): void;
  readonly active: boolean;
  next(): number;
}
export declare class Lfo {
  constructor(sr: number, seed: number);
  value: number;
  reset(): void;
  next(hz: number, shape: number): number;
}
export declare class Sub37Core {
  constructor(sr: number, values?: Record<string, number>, seed?: number);
  v: Record<string, number>;
  held: number[];
  pitch1: number; pitch2: number; note1: number; note2: number;
  fenv: Env; aenv: Env; lfo1: Lfo; lfo2: Lfo; ladder: Ladder;
  set(id: string, value: number): void;
  setAll(values: Record<string, number>): void;
  noteOn(note: number, vel?: number): void;
  noteOff(note: number): void;
  allOff(): void;
  bend(semis: number): void;
  readonly silent: boolean;
  render(buf: Float32Array, from?: number, to?: number): void;
}
