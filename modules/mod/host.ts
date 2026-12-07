// cosoc's audio-thread side as a plain class: a bank of LFOs, one output channel each, rendered sample by sample, on
// a beat clock (synced free-running LFOs sit on the bar grid). worklet.ts only wraps it, so the protocol is tested in
// bun. Inputs (optional): one gate per LFO; a rising edge retriggers it.
import { EdgeDetector } from './cv';
import { type LfoSpec, LfoVoice } from './lfo';

export type LfoHostMessage =
  | { t: 'set'; i: number; spec: Partial<LfoSpec> }
  | { t: 'trigger'; i: number }
  /** Tempo and a beat anchor: `beat` falls at audio frame `frame` (omit both to keep the phase). */
  | { t: 'clock'; bpm: number; beat?: number; frame?: number };

export class LfoBankHost {
  readonly voices: LfoVoice[];
  private readonly edges: EdgeDetector[];
  private bpm = 120;
  private anchorBeat = 0;
  private anchorFrame = 0;
  private readonly one = new Float32Array(1);

  constructor(readonly sampleRate: number, specs: readonly Partial<LfoSpec>[]) {
    this.voices = specs.map((s) => new LfoVoice(s, sampleRate));
    this.edges = specs.map(() => new EdgeDetector());
  }

  beatAt(frame: number): number { return this.anchorBeat + ((frame - this.anchorFrame) / this.sampleRate) * (this.bpm / 60); }

  handle(m: LfoHostMessage, frame: number): void {
    switch (m.t) {
      case 'set': this.voices[m.i]?.set(m.spec); break;
      case 'trigger': this.voices[m.i]?.trigger(); break;
      case 'clock': {
        const beat = m.beat ?? this.beatAt(frame);
        this.anchorFrame = m.frame ?? frame; this.anchorBeat = beat;
        this.bpm = Math.max(1, m.bpm);
        for (const v of this.voices) v.setTempo(this.bpm);
        break;
      }
    }
  }

  /**
   * Render one block: `outs[i]` gets LFO i. `gates[i]` (optional, per sample) retriggers on a rising edge, at the
   * sample it rises.
   */
  process(outs: (Float32Array | undefined)[], n: number, frame: number, gates?: (Float32Array | undefined)[]): void {
    const b0 = this.beatAt(frame), bps = this.bpm / 60 / this.sampleRate;
    this.voices.forEach((v, i) => {
      const out = outs[i];
      const g = gates?.[i];
      if (!out) return;
      if (!g) { v.render(out, n, b0, bps); return; }
      // With a gate cable: sample by sample, so a retrigger lands on its sample.
      const one = this.one;
      for (let k = 0; k < n; k++) {
        if (this.edges[i]!.rise(g[k]!)) v.trigger();
        v.render(one, 1, b0 + k * bps, bps);
        out[k] = one[0]!;
      }
    });
  }
}
