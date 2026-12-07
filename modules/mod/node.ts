// The page side of cosoc: a bank of LFOs as one AudioWorkletNode (output i is LFO i, sample-accurate), plus safe
// audio-rate cables into any AudioParam. Works before the worklet loads: calls queue and replay on load, and cables
// wait for the node.
//
//   const lfo = createLfoNode(ctx, [{ shape: 'triangle', sync: '1/8' }]);
//   const cable = lfo.toParam(0, filter.frequency, { min: 80, max: 8000, amount: 0.3 });   // fades in
//   cable.set({ amount: -0.5 }); cable.dispose();                                          // fades out
//
// Safety: a cable's gain is cut so the param never leaves min..max (audioSpan in cv.ts); a `level` param only goes
// down from where it is; every gain change ramps over FADE_S (switching on, changing depth, switching off).
import type { Patchable, PortSpec, PortTarget } from '../synths/wasm-dsp/ports';
import { FADE_S, audioSpan } from './cv';
import type { LfoHostMessage } from './host';
import { type LfoSpec, lfoSpec } from './lfo';
import workletUrl from './worklet.ts?worker&url';

export interface ParamCable {
  /** Change depth or range; the gain glides there. */
  set(o: Partial<{ amount: number; base: number; min: number; max: number }>): void;
  /** Fade out, then disconnect. */
  dispose(): void;
}

export interface LfoNode extends Patchable {
  readonly ready: Promise<void>;
  readonly node: AudioWorkletNode | null;
  readonly specs: readonly LfoSpec[];
  set(i: number, spec: Partial<LfoSpec>): void;
  trigger(i: number): void;
  /** Tempo, and which beat falls at AudioContext time `at` (default now). */
  clock(bpm: number, beat?: number, at?: number): void;
  /** An audio-rate cable from LFO i into `param`, around `base` (default the param's value now). */
  toParam(i: number, param: AudioParam, o: { min: number; max: number; amount: number; base?: number; level?: boolean; fade?: number }): ParamCable;
  dispose(): void;
}

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

export function createLfoNode(ctx: BaseAudioContext, specs: readonly Partial<LfoSpec>[]): LfoNode {
  const full = specs.map((s) => lfoSpec(s));
  let node: AudioWorkletNode | null = null;
  let disposed = false;
  const queue: LfoHostMessage[] = [];
  const send = (m: LfoHostMessage) => { if (node) node.port.postMessage(m); else queue.push(m); };
  const waiting: ((n: AudioWorkletNode) => void)[] = [];

  let p = loaded.get(ctx);
  if (!p) { p = ctx.audioWorklet.addModule(workletUrl); loaded.set(ctx, p); }
  const ready = p.then(() => {
    if (disposed) return;
    node = new AudioWorkletNode(ctx, 'cosoc-lfo', {
      numberOfInputs: full.length, numberOfOutputs: full.length, outputChannelCount: full.map(() => 1),
      processorOptions: { specs: full, messages: queue.splice(0) },
    });
    for (const f of waiting.splice(0)) f(node);
  });

  const ports: PortSpec[] = full.flatMap((_, i) => [
    { id: `lfo${i + 1}`, label: `LFO ${i + 1}`, dir: 'out' as const, signal: 'mod' as const },
    { id: `retrig${i + 1}`, label: `LFO ${i + 1} retrigger`, dir: 'in' as const, signal: 'gate' as const },
  ]);

  const api: LfoNode = {
    ready, ports,
    get node() { return node; },
    get specs() { return full; },
    port(id): PortTarget | null {
      if (!node) return null;
      const m = /^(lfo|retrig)(\d+)$/.exec(id);
      const i = m ? Number(m[2]) - 1 : -1;
      return i >= 0 && i < full.length ? { node, index: i } : null;
    },
    set(i, spec) { if (!full[i]) return; full[i] = lfoSpec({ ...full[i], ...spec }); send({ t: 'set', i, spec }); },
    trigger(i) { send({ t: 'trigger', i }); },
    clock(bpm, beat, at) {
      send(beat === undefined ? { t: 'clock', bpm } : { t: 'clock', bpm, beat, frame: Math.round((at ?? ctx.currentTime) * ctx.sampleRate) });
    },
    toParam(i, param, o) {
      const fade = o.fade ?? FADE_S;
      const st = { min: o.min, max: o.max, amount: o.amount, base: o.base ?? param.value };
      const gain = ctx.createGain(); gain.gain.value = 0;
      const shift = ctx.createConstantSource(); shift.offset.value = 0; shift.start();
      shift.connect(param);
      gain.connect(param);
      let src: AudioWorkletNode | null = null;
      const apply = (secs: number) => {
        const range = full[i]?.polarity === 'unipolar' && (full[i]?.offset ?? 0) >= 0 ? 'unipolar' : 'bipolar';
        const s = audioSpan({ ...st, range, level: o.level });
        const t = ctx.currentTime;
        for (const [p, v] of [[gain.gain, s.gain], [shift.offset, s.shift]] as const) {
          p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(v, t + secs);
        }
      };
      const hook = (n: AudioWorkletNode) => { if (gone) return; src = n; n.connect(gain, i); apply(fade); };
      let gone = false;
      if (node) hook(node); else waiting.push(hook);
      return {
        set(x) { Object.assign(st, x); if (src) apply(Math.min(fade, 0.05)); },
        dispose() {
          if (gone) return;
          gone = true;
          const t = ctx.currentTime;
          for (const p of [gain.gain, shift.offset]) { p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(0, t + fade); }
          setTimeout(() => { try { src?.disconnect(gain); gain.disconnect(); shift.stop(); shift.disconnect(); } catch { /* gone */ } }, (fade + 0.05) * 1000);
        },
      };
    },
    dispose() { disposed = true; try { node?.disconnect(); } catch { /* gone */ } node?.port.close(); },
  };
  return api;
}

/** A control-rate value as an audio-rate cable (a ConstantSource that glides to each new value): nobon's CV out. */
export function cvOutNode(ctx: BaseAudioContext, glide = 0.02): { node: ConstantSourceNode; write(v: number): void; dispose(): void } {
  const node = ctx.createConstantSource(); node.offset.value = 0; node.start();
  return {
    node,
    write(v) { if (Number.isFinite(v)) node.offset.setTargetAtTime(v, ctx.currentTime, glide / 5); },
    dispose() { try { node.stop(); node.disconnect(); } catch { /* gone */ } },
  };
}
