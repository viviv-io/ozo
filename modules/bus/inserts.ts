// Insert slots: what a channel's or bus's FX chain is made of. An insert is the synth engines' AudioInsert
// ({ input, output }) plus optional latency (for compensation), a sidechain key input and dispose. Types come from a
// registry, so the FX rack (modules/fx, its own owner) registers `fx.rack` when its Web Audio wrapper exists, and every
// slot offers it. The built-ins below are native nodes only (no worklets), enough for the default returns and ducking.
import type { AudioInsert } from '../synths/engine/types';

export interface LiveInsert extends AudioInsert {
  /** Seconds of delay the insert adds (lookahead, buffering). Default 0. */
  readonly latency?: number;
  /** Seconds it rings after input stops. */
  readonly tail?: number;
  /** A sidechain key input (the router connects another node's signal; null unplugs). */
  setKey?(node: AudioNode | null): void;
  dispose?(): void;
}

export interface InsertDef {
  name: string;
  /** Takes a key (offered as a sidechain target in the UI). */
  keyed?: boolean;
  create(ctx: BaseAudioContext, state?: unknown): LiveInsert;
}

const G = globalThis as unknown as { __ozoInserts?: Map<string, InsertDef> };
const defs = (G.__ozoInserts ??= new Map());

export function registerInsert(type: string, def: InsertDef): void { defs.set(type, def); }
export function insertDef(type: string): InsertDef | undefined { return defs.get(type); }
export function insertTypes(): { type: string; name: string; keyed: boolean }[] {
  return [...defs].map(([type, d]) => ({ type, name: d.name, keyed: !!d.keyed }));
}

/** Gain of the native ducker for an envelope level: 1 - depth x min(1, env x sensitivity). Pure, for the tests and
 *  the curve the WaveShaper is drawn from. */
export function duckGain(env: number, depth: number, sensitivity = 4): number {
  const e = Math.min(1, Math.max(0, env * sensitivity));
  return 1 - Math.max(0, Math.min(1, depth)) * e;
}

function curve(n: number, f: (x: number) => number): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = f((i / (n - 1)) * 2 - 1);
  return c;
}

/** Ducker keyed by another signal: key -> |x| -> 10 Hz low-pass (the envelope) -> sensitivity -> clamp to depth ->
 *  subtracted from a VCA's unity gain. All native nodes, so it runs in any context with no worklet. */
export function makeDucker(ctx: BaseAudioContext, opts: { depth?: number; sensitivity?: number } = {}): LiveInsert & { readonly vca: GainNode; readonly keyIn: AudioNode } {
  const depth = opts.depth ?? 0.7, sens = opts.sensitivity ?? 4;
  const input = ctx.createGain(), vca = ctx.createGain(), output = ctx.createGain();
  input.connect(vca).connect(output);
  vca.gain.value = 1;
  const keyIn = ctx.createGain();
  const abs = ctx.createWaveShaper(); abs.curve = curve(1025, Math.abs);
  const env = ctx.createBiquadFilter(); env.type = 'lowpass'; env.frequency.value = 10; env.Q.value = 0.5;
  const s = ctx.createGain(); s.gain.value = sens;
  const clampDepth = ctx.createWaveShaper(); clampDepth.curve = curve(1025, (x) => Math.max(0, x) * depth);
  const inv = ctx.createGain(); inv.gain.value = -1;
  keyIn.connect(abs).connect(env).connect(s).connect(clampDepth).connect(inv).connect(vca.gain);
  let key: AudioNode | null = null;
  return {
    input, output, vca, keyIn,
    setKey(node) { if (key) { try { key.disconnect(keyIn); } catch { /* gone */ } } key = node; if (node) node.connect(keyIn); },
    dispose() { this.setKey!(null); input.disconnect(); vca.disconnect(); keyIn.disconnect(); inv.disconnect(); },
  };
}

function impulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const b = ctx.createBuffer(2, len, ctx.sampleRate);
  let seed = 0x2f6b;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = rnd() * (1 - i / len) ** decay; }
  return b;
}

registerInsert('trim', { name: 'Trim', create(ctx, st) { const g = ctx.createGain(); g.gain.value = Number((st as { gain?: number })?.gain ?? 1); return { input: g, output: g, dispose: () => g.disconnect() }; } });

registerInsert('reverb', {
  name: 'Reverb (return)',
  create(ctx, st) {
    const seconds = Number((st as { seconds?: number })?.seconds ?? 2.8);
    const input = ctx.createGain(), output = ctx.createGain();
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 180;
    const conv = ctx.createConvolver(); conv.buffer = impulse(ctx, seconds, 3);
    input.connect(hp).connect(conv).connect(output);
    return { input, output, tail: seconds, dispose: () => { input.disconnect(); conv.disconnect(); } };
  },
});

registerInsert('delay', {
  name: 'Delay (return)',
  create(ctx, st) {
    const o = (st ?? {}) as { time?: number; feedback?: number; tone?: number };
    const input = ctx.createGain(), output = ctx.createGain();
    const d = ctx.createDelay(2); d.delayTime.value = o.time ?? 0.375;
    const fb = ctx.createGain(); fb.gain.value = Math.min(0.92, o.feedback ?? 0.4);
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = o.tone ?? 3200;
    input.connect(d).connect(tone).connect(fb).connect(d);
    tone.connect(output);
    return { input, output, tail: 4, dispose: () => { input.disconnect(); d.disconnect(); tone.disconnect(); fb.disconnect(); } };
  },
});

registerInsert('comp', {
  name: 'Compressor',
  create(ctx) { const c = ctx.createDynamicsCompressor(); c.threshold.value = -18; c.ratio.value = 3; c.attack.value = 0.01; c.release.value = 0.2; return { input: c, output: c, dispose: () => c.disconnect() }; },
});

registerInsert('duck', {
  name: 'Duck (sidechain)',
  keyed: true,
  create(ctx, st) { const o = (st ?? {}) as { depth?: number; sensitivity?: number }; return makeDucker(ctx, o); },
});
