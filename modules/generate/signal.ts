// Holo's signal from the generator's own analyser, in the shape Holo takes (`signal: () => HoloSignal`), the same
// shape and maths as ozo's audio module (modules/audio), read from the generator's master instead of the shared player.

import type { HoloSignal } from '../holo/signal';

export class SignalReader {
  private freq: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private time: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private prev = new Float32Array(0);
  private fluxAvg = 0;
  private lastOnset = 0;
  private sig: HoloSignal = { playing: false, level: 0, bass: 0, low: 0, mid: 0, high: 0, brightness: 0, onset: 0 };

  /** Read once per animation frame. Decays to silence when not playing. */
  read(analyser: AnalyserNode | null, sampleRate: number, playing: boolean, now = performance.now()): HoloSignal {
    const s = this.sig;
    if (!analyser || !playing) {
      s.playing = false;
      for (const k of ['level', 'bass', 'low', 'mid', 'high', 'onset'] as const) s[k] *= 0.9;
      return s;
    }
    if (this.freq.length !== analyser.frequencyBinCount) {
      this.freq = new Uint8Array(analyser.frequencyBinCount);
      this.time = new Uint8Array(analyser.fftSize);
      this.prev = new Float32Array(analyser.frequencyBinCount);
    }
    analyser.getByteFrequencyData(this.freq);
    analyser.getByteTimeDomainData(this.time);
    let sq = 0;
    for (let i = 0; i < this.time.length; i++) { const v = (this.time[i] - 128) / 128; sq += v * v; }
    const rms = Math.sqrt(sq / Math.max(1, this.time.length));
    const hz = sampleRate / 2 / Math.max(1, this.freq.length);
    const band = (lo: number, hi: number) => {
      let sum = 0, c = 0;
      for (let i = Math.max(1, Math.floor(lo / hz)); i < Math.min(this.freq.length, Math.ceil(hi / hz)); i++) { sum += this.freq[i]; c++; }
      return c ? sum / c / 255 : 0;
    };
    let flux = 0, num = 0, den = 0;
    for (let i = 1; i < this.freq.length; i++) {
      const v = this.freq[i] / 255; const d = v - this.prev[i]; if (d > 0) flux += d; this.prev[i] = v;
      num += v * i; den += v;
    }
    flux /= Math.max(1, this.freq.length);
    this.fluxAvg += (flux - this.fluxAvg) * 0.08;
    let onset = 0;
    if (flux > this.fluxAvg * 1.6 + 0.004 && now - this.lastOnset > 90) { onset = Math.min(1, (flux - this.fluxAvg) * 28); this.lastOnset = now; }
    s.playing = true;
    s.level = Math.min(1, rms * 3.2);
    s.bass = band(20, 150); s.low = band(150, 500); s.mid = band(500, 3000); s.high = band(3000, 14000);
    s.brightness = den ? Math.min(1, (num / den) * hz / 5000) : 0;
    s.onset = onset;
    return s;
  }

}
