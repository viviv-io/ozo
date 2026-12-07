// Types for processor.js (plain JavaScript because it runs as an AudioWorklet module).
export declare const PORTS_IN: readonly string[];
export declare const PORTS_OUT: readonly string[];
export declare const MODELS: readonly string[];
export declare const ENV_MODES: readonly string[];
export declare const SLOTS: Readonly<Record<string, number>>;
export declare const CORE_DEFAULTS: Readonly<Record<string, number>>;
export declare class MacroCore {
  constructor(wasm: WebAssembly.Module | WebAssembly.Instance, sampleRate: number, values?: Record<string, number>);
  readonly Q: number;
  readonly maxVoices: number;
  readonly poly: number;
  v: Record<string, number>;
  x: Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory };
  set(id: string, value: number): void;
  setAll(values: Record<string, number>): void;
  noteOn(note: number, vel?: number): void;
  noteOff(note: number): void;
  allOff(): void;
  bend(semis: number): void;
  loadCv(inputs: Float32Array[][] | null): void;
  render(mix: Float32Array | null, out: Float32Array | null, aux: Float32Array | null, from?: number, to?: number): void;
}
