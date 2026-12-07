// The colour pass's sound (loaded only when a phrase first wants it, so the first Play stays small):
//   - Breaks: loops rendered by a worker from tumut's break builder modules, started on phrase starts at the phrase's
//     level, then a gentle top (high shelf -8 dB at 5 kHz, low-pass 8 kHz), an atmosphere low-pass and a warp
//     auto-pan, into the drum bus's Space.
//   - The atmosphere return: the FX rack (modules/fx) with cloud (granular smear, mixed in by warp) into a long
//     reverb, high-passed and low-passed (150 Hz to 5.5 kHz, so it never adds hiss), fed by sends from the buses.
import { createRackNode, type RackNode } from '../fx/node';
import type { BreakPlan } from './colour';
import { planKey } from './breakRender';

export class BreaksLayer {
  readonly input: GainNode;
  private worker: Worker;
  private nextId = 1;
  private waiting = new Map<number, { key: string; done: (b: AudioBuffer | null) => void }>();
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private ready = new Map<string, AudioBuffer>();
  private playing: AudioBufferSourceNode[] = [];
  private level: GainNode;
  private lp: BiquadFilterNode;
  private pan: StereoPannerNode;
  private lfo: OscillatorNode;
  private lfoDepth: GainNode;

  constructor(private ctx: AudioContext, dest: AudioNode) {
    const f = (type: BiquadFilterType, hz: number, q = 0.707, gain = 0) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = hz; b.Q.value = q; b.gain.value = gain; return b; };
    this.input = ctx.createGain();
    this.level = ctx.createGain(); this.level.gain.value = 0;
    this.lp = f('lowpass', 9000, 0.6);
    this.pan = ctx.createStereoPanner();
    this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 0.25;
    this.lfoDepth = ctx.createGain(); this.lfoDepth.gain.value = 0;
    this.lfo.connect(this.lfoDepth).connect(this.pan.pan); this.lfo.start();
    const shelf = f('highshelf', 5000, 0.707, -8), top = f('lowpass', 8000, 0.5);
    this.input.connect(this.level).connect(shelf).connect(top).connect(this.lp).connect(this.pan).connect(dest);
    this.worker = new Worker(new URL('./breaks.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<{ id: number; left: Float32Array; right: Float32Array; sampleRate: number }>) => {
      const w = this.waiting.get(e.data.id);
      if (!w) return;
      this.waiting.delete(e.data.id);
      const b = ctx.createBuffer(2, e.data.left.length, e.data.sampleRate);
      b.copyToChannel(e.data.left as Float32Array<ArrayBuffer>, 0); b.copyToChannel(e.data.right as Float32Array<ArrayBuffer>, 1);
      this.ready.set(w.key, b);
      if (this.ready.size > 8) this.ready.delete(this.ready.keys().next().value!);
      w.done(b);
    };
  }

  /** Start rendering a plan (call a phrase ahead). */
  prepare(plan: BreakPlan): void {
    const key = planKey(plan);
    if (this.buffers.has(key)) return;
    const p = new Promise<AudioBuffer | null>((done) => {
      const id = this.nextId++;
      this.waiting.set(id, { key, done });
      this.worker.postMessage({ id, plan, sr: this.ctx.sampleRate });
    });
    this.buffers.set(key, p);
    if (this.buffers.size > 12) this.buffers.delete(this.buffers.keys().next().value!);
  }

  /** A phrase starts at `at` (lasting `dur`): play its loop if rendered, at its level; nothing if not ready yet. */
  phrase(plan: BreakPlan | null, at: number, dur: number, warp: number, filtered: boolean): void {
    const t = Math.max(at, this.ctx.currentTime);
    this.level.gain.setTargetAtTime(plan ? plan.w * (plan.mode === 'drop' ? 0.8 : 1) : 0, t, 0.35);
    this.lp.frequency.setTargetAtTime(filtered ? 900 : 9000, t, filtered ? 0.6 : 0.3);
    this.lfoDepth.gain.setTargetAtTime(Math.min(0.7, warp * 0.8), t, 1);
    if (!plan) return;
    this.prepare(plan);
    const b = this.ready.get(planKey(plan));
    if (!b) return;
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    s.connect(this.input);
    s.start(at, Math.max(0, this.ctx.currentTime - at));
    s.stop(at + Math.min(dur, b.duration) + 0.005);
    s.onended = () => { this.playing = this.playing.filter((x) => x !== s); };
    this.playing.push(s);
  }

  stop(): void {
    for (const s of this.playing) { try { s.stop(); } catch { /* already stopped */ } }
    this.playing = [];
    this.level.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
  }
}

/** The atmosphere return: sends in, granular smear (warp) and a long reverb, band-limited, out. */
export class AtmosReturn {
  readonly input: GainNode;
  private rack: RackNode;
  private ret: GainNode;
  constructor(private ctx: AudioContext, dest: AudioNode) {
    this.input = ctx.createGain();
    this.rack = createRackNode(ctx, { rack: { version: 1, slots: [
      { id: 'cloud', type: 'cloud', on: true, mix: 0, params: { time: 420, feedback: 0.55, size: 0.85, diffusion: 0.8, mod: 0.45, tone: 4500 } },
      { id: 'verb', type: 'reverb', on: true, mix: 1, params: { predelay: 35, size: 1.7, decay: 7.5, damp: 0.65, diffusion: 0.85, mod: 0.35, width: 1 } },
    ] } });
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 150;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5500; lp.Q.value = 0.5;
    this.ret = ctx.createGain(); this.ret.gain.value = 0.9;
    this.input.connect(this.rack.input); this.rack.output.connect(hp).connect(lp).connect(this.ret).connect(dest);
  }
  /** How much granular smear goes into the reverb (0..1). */
  setWarp(w: number): void { this.rack.setMix('cloud', Math.min(0.85, w)); }
  dispose(): void { this.rack.dispose(); }
}
