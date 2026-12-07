// Types for processor.js (plain JavaScript because it runs as an AudioWorklet module).

/** A sample as the audio thread keeps it: per channel, mip levels (level 0 is the sample itself). */
export interface StoredSample { id: string; rate: number; mips: Float32Array[][] }
/** Where a voice plays, in level-0 frames. */
export interface VoicePoints { id: string; start: number; end: number; loop: boolean; loopStart: number; loopEnd: number; xfade: number }

export declare function hermite(d: Float32Array, i: number, f: number): number;
export declare class SamplerCore {
  constructor(sampleRate: number);
  static store(s: StoredSample): void;
  static has(id: string): boolean;
  static drop(id: string): void;
  pos: number;
  ended: boolean;
  begin(o: VoicePoints): void;
  /** Fills each output channel; returns false once the sound has ended. */
  render(outs: Float32Array[], rate: number): boolean;
}
