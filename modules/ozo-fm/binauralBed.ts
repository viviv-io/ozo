// A quiet binaural bed for the hypno station: a sine in the left ear and the same sine plus a few hertz in the
// right. The beat is only there on headphones. It follows the genre (theta, then delta) and stays off everywhere else.
import { BANDS, binauralPair, type BrainBand } from '../generate/flow/binaural';

export interface BinauralCue { band: BrainBand; carrier: number; level: number }

/** Genres that turn the bed on, and which beat they hold. */
export const BINAURAL_GENRES: Readonly<Record<string, BinauralCue>> = {
  'hypno-theta': { band: 'theta', carrier: 136, level: 0.2 },
  'hypno-drift': { band: 'delta', carrier: 108, level: 0.24 },
};

/** The bed for a blend: the heaviest hypno genre, once it is actually leading. */
export function binauralOf(blend: readonly { id: string; w: number }[]): BinauralCue | null {
  let best: BinauralCue | null = null, w = 0;
  for (const b of blend) {
    const s = BINAURAL_GENRES[b.id];
    if (s && b.w > w) { best = s; w = b.w; }
  }
  return w >= 0.4 ? best : null;
}

/** Two sines, hard left and hard right, into `dest`. Gain stays at 0 until a cue arrives. */
export class BinauralBed {
  private g: GainNode;
  private left: OscillatorNode;
  private right: OscillatorNode;
  private key = '';
  constructor(ctx: BaseAudioContext, dest: AudioNode) {
    this.g = ctx.createGain();
    this.g.gain.value = 0;
    const merge = ctx.createChannelMerger(2);
    const tone = (ch: number) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = 120;
      const p = ctx.createGain();
      p.gain.value = 0.5;
      o.connect(p).connect(merge, 0, ch);
      o.start();
      return o;
    };
    this.left = tone(0);
    this.right = tone(1);
    merge.connect(this.g).connect(dest);
  }

  /** Glide to this cue, or fade out when the phrase has none. */
  follow(cue: BinauralCue | null, t: number): void {
    if (!cue) {
      if (this.key) { this.g.gain.setTargetAtTime(0, t, 0.4); this.key = ''; }
      return;
    }
    const beat = BANDS[cue.band].beat;
    const { left, right } = binauralPair(cue.carrier, beat);
    this.left.frequency.setTargetAtTime(left, t, 0.5);
    this.right.frequency.setTargetAtTime(right, t, 0.5);
    this.g.gain.setTargetAtTime(cue.level, t, 0.6);
    this.key = cue.band;
  }

  stop(t: number): void { this.follow(null, t); }
}
