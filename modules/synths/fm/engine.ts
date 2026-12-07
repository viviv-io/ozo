// The FM synth: four sine operators in phase modulation, eight algorithms, feedback on op 4, ratio or fixed
// frequency, an envelope, level, velocity and key scale per operator, and envelope rate scaling across the keys.
// Why a worklet: FM needs every operator's output feeding the next one's phase sample by sample, with feedback a
// single sample late. Web Audio nodes can modulate frequency but can't feed back within a sample or run four
// per-sample envelopes per voice cheaply; one small worklet per voice does it all (processor.js).
import { PolyEngine, type Voice } from '../engine/poly';
import { carrierEnv, compilePatch } from './patch';
import { PARAMS, PRESETS } from './params';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);
/** Headroom per voice: the core's output peaks at 1, so a full chord stays near the limiter's knee. */
export const VOICE_PEAK = 0.24;

export class FmSynth extends PolyEngine {
  readonly id = 'fm';
  readonly name = 'ziriz';
  readonly params = PARAMS;
  readonly presets = PRESETS;

  constructor(voices = 12) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return carrierEnv(this.values); }

  protected async prepare(ctx: AudioContext): Promise<void> {
    await ctx.audioWorklet.addModule(PROCESSOR_URL.href);
  }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const node = new AudioWorkletNode(ctx, 'fm-voice', {
      numberOfInputs: 0, outputChannelCount: [1], processorOptions: { patch: compilePatch(this.values, note, velocity), start: t },
    });
    const amp = ctx.createGain();
    amp.gain.value = VOICE_PEAK;
    node.connect(amp).connect(dest);
    const gate = node.parameters.get('gate')!;
    let done = false;
    const finish = (at: number) => {
      if (done) return;
      done = true;
      setTimeout(() => { node.port.postMessage({ type: 'end' }); node.disconnect(); amp.disconnect(); }, Math.max(0, (at - ctx.currentTime) * 1000) + 30);
    };
    return {
      release: (at) => {
        gate.setValueAtTime(0, at);
        finish(at + carrierEnv(this.values).release * 2 + 0.05);
      },
      kill: (at) => {
        amp.gain.cancelScheduledValues(at);
        amp.gain.setTargetAtTime(0, at, 0.0015);
        finish(at + 0.012);
      },
      update: () => {
        node.port.postMessage({ type: 'patch', patch: compilePatch(this.values, note, velocity) });
      },
    };
  }
}
