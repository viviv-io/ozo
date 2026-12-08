// murum (modules/synths/nature) under the stream's music (the stream cockpit, 8 Dec 2026). Hosted in the broadcast
// page's AudioContext and fed into its mix ahead of the limiter, so it goes wherever the stream goes (the capture and
// the stream output device). Switching it on or off fades over FADE seconds, never a click; the engine loads only
// while it is on.
import { engineGain, murumParams, type StreamSound } from '../../../modules/broadcast/sound';
import { MeterTap, type Level } from '../../../modules/broadcast/meterTap';

/** Seconds murum takes to fade in or out. */
export const MURUM_FADE = 2;

/** What murum should do for a sound: its gain under the music (0 = off) and its params. */
export function murumPlan(s: StreamSound): { gain: number; params: Record<string, number> } {
  const on = s.murum.on && engineGain(s, 'murum') > 0;
  return { gain: on ? engineGain(s, 'murum') : 0, params: murumParams(s.murum) };
}

type Nature = import('../../../modules/synths/nature/engine').NatureEngine;

export class StreamMurum {
  private eng: Nature | null = null;
  private gain: GainNode | null = null;
  private tap: MeterTap | null = null;
  private loading: Promise<void> | null = null;
  /** Bumps on every on/off, so a late load or a late fade-out never acts on a newer state. */
  private gen = 0;
  private want = 0;
  constructor(private ctx: AudioContext, private dest: AudioNode, private warn: (msg: string) => void = () => {}) {}

  get on(): boolean { return this.want > 0; }
  /** Cockpit strip meter (0 while murum is not loaded). */
  meter(): Level | null { return this.tap?.read() ?? null; }

  apply(s: StreamSound): void {
    const { gain, params } = murumPlan(s);
    const was = this.want; this.want = gain;
    if (gain > 0) {
      if (this.eng) this.eng.setParams(params);
      if (was > 0 && this.gain) { this.ramp(gain, 0.05); return; }
      const g = ++this.gen;
      if (this.eng && this.gain) { this.eng.run(true); this.ramp(gain, MURUM_FADE); return; }
      this.loading ??= this.load(params).finally(() => { this.loading = null; });
      void this.loading.then(() => { if (g === this.gen && this.want > 0 && this.eng) { this.eng.setParams(params); this.eng.run(true); this.ramp(this.want, MURUM_FADE); } else if (this.want === 0) this.drop(); });
    } else if (was > 0) {
      const g = ++this.gen;
      this.ramp(0, MURUM_FADE);
      setTimeout(() => { if (g === this.gen && this.want === 0) this.drop(); }, MURUM_FADE * 1000 + 600);
    }
  }

  private async load(params: Record<string, number>): Promise<void> {
    try {
      const { NatureEngine } = await import('../../../modules/synths/nature/engine');
      const gain = this.ctx.createGain(); gain.gain.value = 0; gain.connect(this.dest);
      const eng = new NatureEngine();
      eng.hostIn(this.ctx, gain);
      eng.setParams(params);
      eng.start();
      await eng.ready;
      this.eng = eng; this.gain = gain; this.tap = new MeterTap(this.ctx, gain);
    } catch (e) { this.warn(`murum did not start: ${(e as Error).message}`); }
  }

  /** A linear glide from where the gain is now (a ramp from the current value: no step, no click). */
  private ramp(to: number, secs: number): void {
    const g = this.gain?.gain; if (!g) return;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(to, t + secs);
  }

  private drop(): void {
    const eng = this.eng, gain = this.gain, tap = this.tap;
    this.eng = null; this.gain = null; this.tap = null;
    try { tap?.dispose(); } catch { /* gone */ }
    try { eng?.dispose(); } catch { /* gone */ }
    setTimeout(() => { try { gain?.disconnect(); } catch { /* gone */ } }, 500);
  }

  dispose(): void { this.gen++; this.want = 0; this.drop(); }
}
