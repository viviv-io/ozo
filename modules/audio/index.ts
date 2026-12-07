// ozo's audio module: one shared player for the whole app (every preview, review sample and take plays through it)
// and an analyser on it (Web Audio AnalyserNode). Its read() returns the shape Holo listens to, without importing Holo.
// The FFT is the browser's own (native code), so nothing here needs WASM: per frame it is a few hundred adds.

import { busRouted } from '../bus/flag';
import { routing } from '../bus/router';

export interface AudioSignal {
  playing: boolean;
  /** RMS level 0..1 (scaled up so music sits around 0.3..0.8). */
  level: number;
  bass: number; low: number; mid: number; high: number;
  /** Spectral centroid, 0 dark .. 1 bright. */
  brightness: number;
  /** Onset strength this frame, 0..1 (spectral flux over an adaptive threshold). */
  onset: number;
}

const SILENT: AudioSignal = { playing: false, level: 0, bass: 0, low: 0, mid: 0, high: 0, brightness: 0, onset: 0 };

export class AudioBus {
  readonly el: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private freq: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private time: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private prev: Float32Array = new Float32Array(0);
  private fluxAvg = 0;
  private lastOnset = 0;
  private beat: { stop: () => void } | null = null;
  private sig: AudioSignal = { ...SILENT };
  private listeners = new Set<() => void>();
  src = '';
  title = '';

  constructor() {
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.crossOrigin = 'anonymous';
    for (const e of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'emptied']) this.el.addEventListener(e, () => this.emit());
  }

  private ensure() {
    if (this.ctx) return;
    // With the bus flag on (modules/bus) the player is the routing core's `player` channel, in its shared context.
    const onBus = busRouted();
    this.ctx = onBus ? routing().ctx : new AudioContext();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.55;
    this.ctx.createMediaElementSource(this.el).connect(this.analyser);
    this.analyser.connect(onBus ? routing().channel('player', { name: 'Player', source: 'player' }).input : this.ctx.destination);
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    this.time = new Uint8Array(this.analyser.fftSize);
    this.prev = new Float32Array(this.analyser.frequencyBinCount);
  }

  /** Must start from a click (autoplay rules). */
  async play(src: string, title = '') {
    this.ensure();
    this.stopBeat();
    if (this.src !== src) { this.el.src = src; this.src = src; this.title = title; }
    await this.ctx!.resume();
    await this.el.play();
  }
  toggle() { if (this.el.paused) { if (this.src) { this.ensure(); this.ctx!.resume(); this.el.play(); } } else this.el.pause(); }
  pause() { this.el.pause(); this.stopBeat(); }
  seek(frac: number) { if (this.el.duration) this.el.currentTime = frac * this.el.duration; }
  get playing() { return !this.el.paused || Boolean(this.beat); }
  /** The analyser itself (null until the first play), for visualisers that read the full spectrum (Holo's library). */
  get analyserNode(): AnalyserNode | null { return this.analyser; }
  get progress() { return this.el.duration ? this.el.currentTime / this.el.duration : 0; }

  /** A generated test beat for the lab: kick, hats and a zappy saw stab, at 140. */
  startBeat(bpm = 140) {
    this.ensure();
    this.el.pause();
    this.stopBeat();
    const ctx = this.ctx!, out = ctx.createGain(); out.gain.value = 0.5; out.connect(this.analyser!);
    let next = ctx.currentTime + 0.05, step = 0, alive = true;
    const noise = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate); const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const sched = () => {
      if (!alive) return;
      while (next < ctx.currentTime + 0.2) {
        const s = step % 16;
        if (s === 0 || s === 10) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(120, next); o.frequency.exponentialRampToValueAtTime(40, next + 0.25); g.gain.setValueAtTime(1, next); g.gain.exponentialRampToValueAtTime(0.001, next + 0.4); o.connect(g).connect(out); o.start(next); o.stop(next + 0.4); }
        if (s === 8) { const n = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter(); n.buffer = noise; f.type = 'bandpass'; f.frequency.value = 1800; g.gain.setValueAtTime(0.9, next); g.gain.exponentialRampToValueAtTime(0.001, next + 0.18); n.connect(f).connect(g).connect(out); n.start(next); }
        if (s % 2 === 1) { const n = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter(); n.buffer = noise; f.type = 'highpass'; f.frequency.value = 7000; g.gain.setValueAtTime(0.25, next); g.gain.exponentialRampToValueAtTime(0.001, next + 0.05); n.connect(f).connect(g).connect(out); n.start(next); }
        if (s === 6 || s === 14) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(880, next); o.frequency.exponentialRampToValueAtTime(110, next + 0.12); g.gain.setValueAtTime(0.3, next); g.gain.exponentialRampToValueAtTime(0.001, next + 0.14); o.connect(g).connect(out); o.start(next); o.stop(next + 0.15); }
        next += 60 / bpm / 4; step++;
      }
      setTimeout(sched, 50);
    };
    ctx.resume(); sched();
    this.beat = { stop: () => { alive = false; out.disconnect(); } };
    this.title = 'Test beat'; this.emit();
  }
  stopBeat() { if (this.beat) { this.beat.stop(); this.beat = null; this.emit(); } }

  /** Read once per animation frame. */
  read(now = performance.now()): AudioSignal {
    if (!this.analyser || !this.playing) {
      this.sig.playing = false;
      for (const k of ['level', 'bass', 'low', 'mid', 'high', 'onset'] as const) this.sig[k] *= 0.9;
      return this.sig;
    }
    const a = this.analyser;
    a.getByteFrequencyData(this.freq);
    a.getByteTimeDomainData(this.time);
    let sq = 0;
    for (let i = 0; i < this.time.length; i++) { const v = (this.time[i] - 128) / 128; sq += v * v; }
    const rms = Math.sqrt(sq / this.time.length);
    const hz = this.ctx!.sampleRate / 2 / this.freq.length;
    const band = (lo: number, hi: number) => { let s = 0, c = 0; for (let i = Math.max(1, Math.floor(lo / hz)); i < Math.min(this.freq.length, Math.ceil(hi / hz)); i++) { s += this.freq[i]; c++; } return c ? s / c / 255 : 0; };
    let flux = 0, num = 0, den = 0;
    for (let i = 1; i < this.freq.length; i++) {
      const v = this.freq[i] / 255; const dlt = v - this.prev[i]; if (dlt > 0) flux += dlt; this.prev[i] = v;
      num += v * i; den += v;
    }
    flux /= this.freq.length;
    this.fluxAvg += (flux - this.fluxAvg) * 0.08;
    let onset = 0;
    if (flux > this.fluxAvg * 1.6 + 0.004 && now - this.lastOnset > 90) { onset = Math.min(1, (flux - this.fluxAvg) * 28); this.lastOnset = now; }
    const s = this.sig;
    s.playing = true; s.level = Math.min(1, rms * 3.2);
    s.bass = band(20, 150); s.low = band(150, 500); s.mid = band(500, 3000); s.high = band(3000, 14000);
    s.brightness = den ? Math.min(1, (num / den) * hz / 5000) : 0;
    s.onset = onset;
    return s;
  }

  subscribe(f: () => void) { this.listeners.add(f); return () => this.listeners.delete(f); }
  private emit() { this.listeners.forEach((f) => f()); }
}

/** The one bus, kept on globalThis so a hot update of this file (or of anything importing it) never makes a second player
 *  or cuts what is playing. A newer copy of this file marks an update as waiting; the page reloads into it at the next stop. */
const G = globalThis as unknown as { __ozoBus?: AudioBus; __ozoUpdate?: (why: string) => void };
export const bus: AudioBus = (G.__ozoBus ??= new AudioBus());

if (import.meta.hot) {
  import.meta.hot.accept(() => G.__ozoUpdate?.('audio engine'));
}
