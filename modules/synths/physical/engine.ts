// gonog, the physical modelling synth (code name physical). Each note is one AudioWorklet voice (processor.js) running
// a plucked string, a modal bank or a bowed / blown waveguide, then a GainNode carrying the shared ADSR, so the
// release is the same click-free curve every engine uses (cancelAndHoldAtTime, see engine/adsr.ts).
// Why a worklet: every model is a feedback loop at the sample level (a delay line, resonators, a bow or jet curve);
// Web Audio's nodes can't close a loop shorter than a 128-sample block, so high notes would be impossible.
import { releaseTail, scheduleAttack, scheduleRelease } from '../engine/adsr';
import { PolyEngine, type Voice } from '../engine/poly';
import { midiToHz } from '../engine/types';
import { PARAMS, PRESETS } from './params';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);

/** Headroom per voice (the core peaks near 0.4 to 0.9 depending on model): chords stay under the limiter's knee. */
export const VOICE_PEAK = 0.3;

export class PhysicalSynth extends PolyEngine {
  readonly id = 'physical';
  readonly name = 'gonog';
  readonly params = PARAMS;
  readonly presets = PRESETS;
  private seed = 1;

  constructor(voices = 10) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  protected async prepare(ctx: AudioContext): Promise<void> {
    await ctx.audioWorklet.addModule(PROCESSOR_URL.href);
  }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const node = new AudioWorkletNode(ctx, 'physical-voice', {
      numberOfInputs: 0, outputChannelCount: [1],
      processorOptions: { freq: midiToHz(note), velocity, values: { ...this.values }, seed: this.seed++ },
    });
    const amp = ctx.createGain();
    amp.gain.value = 0;
    node.connect(amp).connect(dest);
    const env = this.env('amp');
    const peak = VOICE_PEAK * (0.45 + 0.55 * velocity);
    scheduleAttack(amp.gain, env, t, peak);
    let done = false;
    const finish = (at: number) => {
      if (done) return;
      done = true;
      const ms = Math.max(0, (at - ctx.currentTime) * 1000) + 30;
      setTimeout(() => { node.port.postMessage({ type: 'end' }); node.disconnect(); amp.disconnect(); }, ms);
    };
    return {
      release: (at) => {
        node.port.postMessage({ type: 'release', seconds: env.release });
        scheduleRelease(amp.gain, env, t, at, peak);
        finish(at + releaseTail(env));
      },
      kill: (at) => {
        amp.gain.cancelScheduledValues(at);
        amp.gain.setTargetAtTime(0, at, 0.0015);
        finish(at + 0.012);
      },
      update: (id, value) => {
        if (id.startsWith('amp.')) return;
        node.port.postMessage({ type: 'set', id, value });
      },
    };
  }
}
