// Meters beyond a node's level: loudness on the master (an approximate momentary and short-term LUFS: the BS.1770
// K-weighting as two biquads, then mean square over the analyser's window) and a CPU meter for the audio thread.
import { MASTER } from './graph';
import type { Router } from './router';

export interface Loudness { momentary: number; shortTerm: number }

/** LUFS from a mean square (BS.1770: -0.691 + 10 log10). Pure. */
export const lufs = (meanSquare: number): number => (meanSquare > 1e-12 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity);

export class LoudnessMeter {
  private an: AnalyserNode;
  private buf: Float32Array<ArrayBuffer>;
  private hist: { t: number; ms: number }[] = [];
  constructor(router: Router, id = MASTER) {
    const c = router.ctx;
    const shelf = c.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 1681; shelf.gain.value = 4;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;
    this.an = c.createAnalyser(); this.an.fftSize = 16384; // about 0.37 s at 44.1 kHz: near the 400 ms momentary window
    // An analyser downmixes stereo to (L+R)/2; BS.1770 sums the channels' powers, so add back 3 dB below.
    router.postOf(id)?.connect(shelf); shelf.connect(hp).connect(this.an);
    this.buf = new Float32Array(this.an.fftSize);
  }
  read(now = performance.now()): Loudness {
    this.an.getFloatTimeDomainData(this.buf);
    let ss = 0; for (let i = 0; i < this.buf.length; i++) ss += this.buf[i]! * this.buf[i]!;
    const ms = (ss / this.buf.length) * 2;
    this.hist.push({ t: now, ms });
    while (this.hist.length && now - this.hist[0]!.t > 3000) this.hist.shift();
    const st = this.hist.reduce((s, h) => s + h.ms, 0) / this.hist.length;
    return { momentary: lufs(ms), shortTerm: lufs(st) };
  }
}

export interface CpuReading {
  /** 0..1 share of the render budget, when the browser reports it (AudioContext.renderCapacity); else null. */
  load: number | null;
  /** Audio-clock drift against the wall clock over the last second (0 is healthy; dropouts make it negative). */
  drift: number;
  /** 'capacity' when the load is the browser's own figure, 'drift' when only the clock estimate is available. */
  source: 'capacity' | 'drift';
}

/** Watches the audio thread. Chrome's renderCapacity gives a real load; elsewhere the audio clock falling behind the
 *  wall clock is the honest signal of an overloaded thread (glitches). */
export class CpuMeter {
  private last = { wall: 0, audio: 0 };
  private value: CpuReading = { load: null, drift: 0, source: 'drift' };
  private stopCap: (() => void) | null = null;
  constructor(private ctx: AudioContext) {
    const rc = (ctx as unknown as { renderCapacity?: EventTarget & { start(o: { updateInterval: number }): void; stop(): void } }).renderCapacity;
    if (rc?.start) {
      const on = (e: Event) => { this.value = { ...this.value, load: (e as unknown as { averageLoad: number }).averageLoad, source: 'capacity' }; };
      rc.addEventListener('update', on);
      try { rc.start({ updateInterval: 1 }); this.stopCap = () => { rc.stop(); rc.removeEventListener('update', on); }; } catch { /* unsupported */ }
    }
  }
  read(wall = performance.now() / 1000): CpuReading {
    const audio = this.ctx.currentTime;
    if (this.last.wall && wall - this.last.wall >= 1 && this.ctx.state === 'running') {
      this.value = { ...this.value, drift: (audio - this.last.audio) - (wall - this.last.wall) };
      this.last = { wall, audio };
    } else if (!this.last.wall) this.last = { wall, audio };
    return this.value;
  }
  dispose(): void { this.stopCap?.(); }
}
