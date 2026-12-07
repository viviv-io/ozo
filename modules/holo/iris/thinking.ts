// Iris's made-up signal (adapted from Maia's ThinkingSource): driven by a SignalProfile that eases between emotions.
import { createEmptyFrame, SPECTRUM_SIZE, WAVEFORM_SIZE, type AudioFrame, type AudioSource } from './audio/types';
import { bandLevels, blendSignal, levelAt, nextPulseGap } from './emotions';
import type { SignalProfile } from './types';

export class ThinkingSource implements AudioSource {
  readonly id = 'iris-lab';
  readonly label = 'Iris lab signal';
  private frame = createEmptyFrame();
  private from: SignalProfile;
  private to: SignalProfile;
  private profile: SignalProfile;
  private blendT = 1;
  private blendDur = 1;
  private energy: number;
  private lastBeat = 0;
  private nextGap = 1;
  private pulse = 0;
  private last = 0;
  private activity = 0;
  /** Reduce motion: slower, softer everything. */
  reduced = false;

  constructor(start: SignalProfile) {
    this.from = this.to = this.profile = { ...start, bands: { ...start.bands } };
    this.energy = start.energy;
  }

  /** Ease the signal toward a new profile over `seconds`. */
  setProfile(p: SignalProfile, seconds: number) {
    this.from = { ...this.profile, bands: { ...this.profile.bands } };
    this.to = p; this.blendT = 0; this.blendDur = Math.max(0.05, seconds);
  }
  /** Live tweak of the target profile (sliders). */
  patchTarget(patch: Partial<SignalProfile>) {
    this.to = { ...this.to, ...patch, bands: { ...this.to.bands, ...patch.bands } };
    if (this.blendT >= 1) this.profile = this.to;
  }
  /** Call on pointer movement (0..1 amount). */
  poke(amount = 1) { this.activity = Math.min(1, this.activity + 0.25 * amount); }
  /** Trigger a pulse now (e.g. entering Done). */
  kick(strength = 1) { this.pulse = Math.max(this.pulse, strength); this.lastBeat = this.last; }
  async play() {}
  pause() {}
  setSeed() {}
  dispose() {}

  getFrame(nowMs = performance.now()): AudioFrame {
    const t = nowMs / 1000, dt = this.last ? Math.min(0.1, t - this.last) : 0.016;
    this.last = t;
    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / this.blendDur);
      this.profile = blendSignal(this.from, this.to, this.blendT);
    }
    const p = this.profile, calm = this.reduced ? 0.5 : 1;
    this.activity *= Math.exp(-dt * 1.8);
    const target = levelAt(p, t) * calm;
    this.energy += (target - this.energy) * (1 - Math.exp(-(target > this.energy ? 2 : 0.8) * dt));
    const e = this.energy;

    let since = t - this.lastBeat;
    if (since > this.nextGap) {
      this.lastBeat = t; since = 0;
      this.nextGap = nextPulseGap(p, Math.random());
      this.pulse = p.pulseStrength * calm * (0.75 + 0.25 * Math.random());
    }
    this.pulse *= Math.exp(-dt * p.pulseDecay);

    const f = this.frame;
    const b = bandLevels(p, e, t);
    const sh = p.shimmer * this.activity;
    f.time = t;
    f.bands.bass = Math.min(1, b.bass + this.pulse * 0.4);
    f.bands.low = b.low;
    f.bands.mid = Math.min(1, b.mid + sh * 0.4);
    f.bands.high = Math.min(1, b.high + sh * 0.7);
    f.level = Math.min(1, 0.6 * e + 0.3 * this.pulse + 0.2 * sh);
    f.peak = Math.min(1, f.level * 1.3);
    for (let i = 0; i < SPECTRUM_SIZE; i++) {
      const x = i / SPECTRUM_SIZE;
      const shape = Math.exp(-x * 3.2) + 0.25 * Math.exp(-((x - 0.35) ** 2) / 0.01) * (0.5 + 0.5 * Math.sin(t * 1.9 + i * 0.05));
      const hi = sh * x * (0.5 + 0.5 * Math.sin(t * 9 + i * 0.7));
      f.spectrum[i] = Math.min(1, e * shape * (0.75 + 0.25 * Math.sin(t * 4 + i * 0.3)) + this.pulse * shape * 0.5 + hi * 0.6);
    }
    for (let i = 0; i < WAVEFORM_SIZE; i++) {
      const x = i / WAVEFORM_SIZE;
      f.waveform[i] = e * (0.6 * Math.sin(6.283 * (x * 3 + t * 0.8)) + 0.3 * Math.sin(6.283 * (x * 7.3 - t * 1.9)) * (0.3 + 0.7 * Math.min(1, e * 1.6)));
    }
    f.beat.active = since === 0;
    f.beat.strength = this.pulse;
    f.beat.since = since;
    return f;
  }
}
