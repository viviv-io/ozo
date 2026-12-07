// The binaural-beat layer: a carrier in the left ear and the carrier plus the beat in the right, from the flow engine's
// own maths (modules/generate/flow/binaural.ts, forked from sterope: BANDS delta to gamma, binauralPair, resolveBeat).
// Used under dusud · binaural's grain cloud; the Generate page drives the flow engine's own layer (setBinaural) with
// the same settings and the same controls (BeatControls.tsx).
//
// Safety: it never starts on its own (DEFAULT_BINAURAL is off), its gain is capped at BEAT_MAX per ear, it fades in
// over a few seconds and out over one, and frequency moves glide. It is the one part that is not centred: a binaural
// beat is two different tones, one per ear, by definition. Only heard as a beat on headphones.
import { binauralPair, DEFAULT_BINAURAL, resolveBeat, type BinauralSettings } from '../generate/flow/binaural';
import { beatGain, SOFT_START } from './place';

export { BANDS, DEFAULT_BINAURAL, type BinauralSettings, type BrainBand } from '../generate/flow/binaural';

/** Settings safe to restore on open: everything kept except on (always off until pressed). */
export function restoreSettings(saved: unknown): BinauralSettings {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<BinauralSettings>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const bands = ['delta', 'theta', 'alpha', 'beta', 'gamma', 'follow'];
  return {
    on: false,
    band: typeof s.band === 'string' && bands.includes(s.band) ? s.band : DEFAULT_BINAURAL.band,
    carrier: Math.min(500, Math.max(60, num(s.carrier, DEFAULT_BINAURAL.carrier))),
    beat: Math.min(50, Math.max(0.5, num(s.beat, DEFAULT_BINAURAL.beat))),
    level: Math.min(1, Math.max(0, num(s.level, DEFAULT_BINAURAL.level))),
  };
}

export class BeatLayer {
  readonly output: GainNode;
  private osc: [OscillatorNode, OscillatorNode] | null = null;
  private merge: ChannelMergerNode | null = null;
  private settings: BinauralSettings = DEFAULT_BINAURAL;

  constructor(private readonly ctx: BaseAudioContext) {
    this.output = ctx.createGain();
    this.output.gain.value = 0;
  }

  get on(): boolean { return this.settings.on; }

  /** Apply settings; `energy` 0..1 drives the Follow band. */
  set(s: BinauralSettings, energy = 0.4): void {
    this.settings = s;
    const ctx = this.ctx, t = ctx.currentTime;
    if (!s.on) {
      if (this.osc) {
        const osc = this.osc, merge = this.merge;
        this.output.gain.cancelScheduledValues(t);
        this.output.gain.setTargetAtTime(0, t, 0.3);
        for (const o of osc) o.stop(t + 1.6);
        osc[0].onended = () => { for (const o of osc) o.disconnect(); merge?.disconnect(); };
        this.osc = null; this.merge = null;
      }
      return;
    }
    if (!this.osc) {
      const merge = ctx.createChannelMerger(2);
      const osc = [0, 1].map((side) => {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.connect(merge, 0, side);
        o.start();
        return o;
      }) as [OscillatorNode, OscillatorNode];
      merge.connect(this.output);
      this.osc = osc; this.merge = merge;
      this.output.gain.setValueAtTime(0, t);
    }
    const { left, right } = binauralPair(s.carrier, resolveBeat(s, energy));
    this.osc[0].frequency.setTargetAtTime(left, t, 0.4);
    this.osc[1].frequency.setTargetAtTime(right, t, 0.4);
    // Soft start: about three seconds to the level, which is capped (BEAT_MAX).
    this.output.gain.setTargetAtTime(beatGain(s.level), t, SOFT_START * 1.25);
  }

  dispose(): void {
    if (this.osc) for (const o of this.osc) { try { o.stop(); } catch { /* stopped */ } o.disconnect(); }
    this.merge?.disconnect();
    this.output.disconnect();
    this.osc = null; this.merge = null;
  }
}
