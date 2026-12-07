// dusud · binaural: dusud's grain cloud split into grain streams, each placed at its own point around the listener with
// an HRTF PannerNode (the binaural panner modules/space uses for 3D and 4D), turning as a ring at the Orbit rate. An
// optional binaural-beat layer sits under it (beats.ts). One controller per page, on the shared routing core's
// AudioContext, into its own mixer channel (`pop:binaural`), so the capture pop and the master chain hear it.
//
//   stream k (dusud voice, stereo) ─┬─ high-pass ×2 (LR4 at MONO_BELOW) ─ HRTF panner k (mono in) ─┐
//                                   └─ low sum ─ low-pass ×2 ─ mono (centred, still) ─────────────────┼─ level (soft start, capped)
//   sin θ, cos θ oscillators (orbit rate) ─ 4 gains per stream ─ panner k positionX / positionZ        │   ─ safety limiter ─ out
//   beat layer (L carrier, R carrier + beat; capped, soft start) ─────────────────────────────────────┘
//
// Sources are dusud's own: a hosted engine feeding the ring (default: sasas Night wind, quiet and soft), the live
// input (only after a visible button), a captured buffer (the capture pop's look-back, decoded in memory), or any
// signal patched into the `in` port. Nothing is recorded, saved or sent.
//
// A portable Playground node (Patchable): `in` (audio into the grains), `out`, and mod inputs for level, left/right
// and height that add to the panners. Under CPU pressure setFallback(true) swaps HRTF for equal-power panning.
import type { Patchable, PortSpec, PortTarget } from '../synths/wasm-dsp/ports';
import { FEED_ENGINES, GranularEngine } from '../synths/granular/engine';
import { BeatLayer, DEFAULT_BINAURAL, type BinauralSettings } from './beats';
import { cloudGain, DEFAULT_SHAPE, MONO_BELOW, orbitGains, orbitHz, RING, SOFT_START, STREAMS, streamAngle, streamAt, streamGain, streamHeight, type CloudShape, type Point3 } from './place';

/** dusud's voice level before its shared tail (engine.ts GRAIN_GAIN), so the cloud sits with the other engines. */
const GRAIN_GAIN = 3.5;

export const CLOUD_PORTS: readonly PortSpec[] = [
  { id: 'in', label: 'In (into the grains)', dir: 'in', signal: 'audio' },
  { id: 'level', label: 'Level', dir: 'in', signal: 'mod', param: 'level' },
  { id: 'x', label: 'Left / right', dir: 'in', signal: 'mod', param: 'x' },
  { id: 'y', label: 'Height', dir: 'in', signal: 'mod', param: 'height' },
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
];

export type CloudSource = { kind: 'off' } | { kind: 'engine'; index: number } | { kind: 'live' } | { kind: 'buffer'; name: string } | { kind: 'input' };

interface Stream { stop(): void; hp: BiquadFilterNode[]; panner: PannerNode; trim: GainNode; taps: GainNode[] }

const biquad = (ctx: BaseAudioContext, type: BiquadFilterType, f: number) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = Math.SQRT1_2; return b; };

export class BinauralCloud implements Patchable {
  readonly ports = CLOUD_PORTS;
  readonly engine = new GranularEngine(1);
  readonly beats: BeatLayer;
  readonly output: GainNode;
  private readonly level: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly lowSum: GainNode;
  private readonly lowMono: GainNode;
  private readonly wet: GainNode;
  private readonly mods: Record<'level' | 'x' | 'y', GainNode>;
  private readonly orbit: [OscillatorNode, OscillatorNode];
  private streams: Stream[] = [];
  private shape: CloudShape = { ...DEFAULT_SHAPE };
  private levelValue = 0.5;
  private beatSettings: BinauralSettings = DEFAULT_BINAURAL;
  private clock = { at: 0, theta: 0, hz: 0 };
  private fallback = false;
  private started = false;
  source: CloudSource = { kind: 'off' };
  /** Something changed that the panel shows (source, running). */
  onChange: (() => void) | null = null;

  constructor(readonly ctx: AudioContext, dest?: AudioNode) {
    const c = ctx;
    this.output = c.createGain();
    this.level = c.createGain(); this.level.gain.value = 0;
    this.limiter = c.createDynamicsCompressor();
    // A safety limiter, not a sound: fast, hard, -3 dBFS.
    this.limiter.threshold.value = -3; this.limiter.knee.value = 0; this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002; this.limiter.release.value = 0.2;
    this.lowSum = c.createGain();
    const lp1 = biquad(c, 'lowpass', MONO_BELOW), lp2 = biquad(c, 'lowpass', MONO_BELOW);
    this.lowMono = c.createGain(); this.lowMono.channelCount = 1; this.lowMono.channelCountMode = 'explicit'; this.lowMono.channelInterpretation = 'speakers';
    this.lowSum.connect(lp1).connect(lp2).connect(this.lowMono).connect(this.level);
    this.wet = c.createGain();
    this.wet.connect(this.level);
    this.beats = new BeatLayer(c);
    this.level.connect(this.limiter);
    this.beats.output.connect(this.limiter);
    this.limiter.connect(this.output);
    if (dest) this.output.connect(dest);
    this.mods = { level: c.createGain(), x: c.createGain(), y: c.createGain() };
    this.mods.level.gain.value = 0.3;
    this.mods.level.connect(this.level.gain);
    this.mods.x.gain.value = RING; this.mods.y.gain.value = RING * 0.75;
    // sin θ and cos θ, phase-locked: they start together; a frequency change keeps the phase, 0 Hz holds it.
    const t0 = c.currentTime + 0.02;
    this.orbit = [c.createOscillator(), c.createOscillator()];
    this.orbit[1].setPeriodicWave(c.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0])));
    for (const o of this.orbit) { o.frequency.value = 0; o.start(t0); }
    this.clock = { at: t0, theta: 0, hz: 0 };
    this.engine.hostIn(c, this.wet); // the engine's own voices are never played; only its streams sound
    this.engine.loadPreset('Cloud Pad');
  }

  get running(): boolean { return this.started; }
  get spatial(): 'hrtf' | 'equalpower' { return this.fallback ? 'equalpower' : 'hrtf'; }

  /** Start the streams (call from a click). Fades in from silence. */
  async start(): Promise<void> {
    if (this.started) return;
    this.engine.start();
    await this.engine.ready;
    await this.ctx.resume().catch(() => undefined);
    this.started = true;
    this.build();
    if (this.source.kind === 'off') await this.useEngine(3);
    const t = this.ctx.currentTime;
    this.level.gain.cancelScheduledValues(t);
    this.level.gain.setValueAtTime(0, t);
    this.level.gain.setTargetAtTime(this.gain(), t, SOFT_START);
    this.beats.set(this.beatSettings);
    this.onChange?.();
  }

  /** Fade out and stop the streams and the beat (the pop closing). Sources are released. */
  stop(): void {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    this.level.gain.cancelScheduledValues(t);
    this.level.gain.setTargetAtTime(0, t, 0.15);
    this.beats.set({ ...this.beatSettings, on: false });
    this.beatSettings = { ...this.beatSettings, on: false };
    const old = this.streams;
    this.streams = [];
    this.started = false;
    setTimeout(() => { for (const s of old) this.drop(s); this.engine.liveOff(); this.engine.stopFeed(); }, 900);
    this.onChange?.();
  }

  private gain(): number { return (cloudGain(this.levelValue) * GRAIN_GAIN * streamGain(STREAMS)); }

  private build(): void {
    const c = this.ctx;
    for (let k = 0; k < STREAMS; k++) {
      const trim = c.createGain(); trim.gain.value = 1;
      const hp = [biquad(c, 'highpass', MONO_BELOW), biquad(c, 'highpass', MONO_BELOW)];
      const p = c.createPanner();
      p.panningModel = this.fallback ? 'equalpower' : 'HRTF';
      p.distanceModel = 'inverse'; p.refDistance = RING; p.rolloffFactor = 0;
      p.channelCount = 1; p.channelCountMode = 'explicit';
      p.positionX.value = 0; p.positionY.value = 0; p.positionZ.value = 0;
      trim.connect(hp[0]!).connect(hp[1]!).connect(p).connect(this.wet);
      trim.connect(this.lowSum);
      // two taps from each oscillator: sin θ → x, z; cos θ → x, z
      const taps = [0, 1, 2, 3].map(() => c.createGain());
      this.orbit[0].connect(taps[0]!).connect(p.positionX);
      this.orbit[1].connect(taps[1]!).connect(p.positionX);
      this.orbit[0].connect(taps[2]!).connect(p.positionZ);
      this.orbit[1].connect(taps[3]!).connect(p.positionZ);
      this.mods.x.connect(p.positionX);
      this.mods.y.connect(p.positionY);
      const s = this.engine.stream(trim, 1 / STREAMS);
      this.streams.push({ stop: s.stop, hp, panner: p, trim, taps });
    }
    this.place();
  }

  private drop(s: Stream): void {
    s.stop();
    for (const g of s.taps) g.disconnect();
    try { this.mods.x.disconnect(s.panner.positionX); this.mods.y.disconnect(s.panner.positionY); } catch { /* gone */ }
    s.trim.disconnect(); for (const b of s.hp) b.disconnect(); s.panner.disconnect();
  }

  /** Set each stream's orbit taps and height from the shape (glided, so moves never jump). */
  private place(): void {
    const t = this.ctx.currentTime;
    this.streams.forEach((s, k) => {
      const g = orbitGains(streamAngle(k, STREAMS, this.shape.spread));
      [g.xs, g.xc, g.zs, g.zc].forEach((v, i) => s.taps[i]!.gain.setTargetAtTime(v, t, 0.12));
      s.panner.positionY.setTargetAtTime(streamHeight(k, STREAMS, this.shape.height), t, 0.12);
    });
    const hz = orbitHz(this.shape.orbit);
    if (hz !== this.clock.hz) {
      this.clock = { at: t, theta: this.thetaNow(t), hz };
      for (const o of this.orbit) o.frequency.setValueAtTime(hz, t);
    }
  }

  thetaNow(t = this.ctx.currentTime): number { return this.clock.theta + Math.max(0, t - this.clock.at) * this.clock.hz * Math.PI * 2; }

  setShape(p: Partial<CloudShape>): void { this.shape = { ...this.shape, ...p }; this.place(); }
  getShape(): CloudShape { return { ...this.shape }; }

  /** Grains a second over the whole cloud (dusud's Density; each stream gets its share). */
  setDensity(perSecond: number): void { this.engine.setParam('density', perSecond); }
  setParam(id: string, v: number): void { this.engine.setParam(id, v); }

  /** Output level 0..1 (capped; glides). */
  setLevel(v: number): void {
    this.levelValue = Math.min(1, Math.max(0, v));
    if (this.started) this.level.gain.setTargetAtTime(this.gain(), this.ctx.currentTime, 0.1);
  }
  getLevel(): number { return this.levelValue; }

  setBeats(s: BinauralSettings): void { this.beatSettings = s; if (this.started || !s.on) this.beats.set(s); }
  getBeats(): BinauralSettings { return this.beatSettings; }

  /** Where every stream is now (for the orbit view): -1..1 around the head. */
  dots(): (Point3 & { id: string })[] {
    const th = this.thetaNow();
    return Array.from({ length: STREAMS }, (_, k) => {
      const p = streamAt(k, STREAMS, this.shape, th);
      return { id: `s${k}`, x: p.x / RING, y: p.y / RING, z: p.z / RING };
    });
  }

  // ---------- sources ----------
  async useEngine(index: number): Promise<void> {
    await this.engine.startFeed(index);
    this.source = { kind: 'engine', index };
    this.onChange?.();
  }
  async useLive(): Promise<void> { await this.engine.liveOn(); this.source = { kind: 'live' }; this.onChange?.(); }
  /** A decoded buffer (a capture, a dropped file) as the grains' sound. Memory only. */
  useBuffer(name: string, channels: Float32Array[], rate: number): void {
    const id = `buffer:${name}`;
    this.engine.addSound(id, channels, rate);
    this.engine.usePool(id);
    this.source = { kind: 'buffer', name };
    this.onChange?.();
  }
  get feedNames(): readonly string[] { return FEED_ENGINES.map((f) => f.label); }

  setFallback(on: boolean): void {
    this.fallback = on;
    for (const s of this.streams) s.panner.panningModel = on ? 'equalpower' : 'HRTF';
    this.onChange?.();
  }

  port(id: string): PortTarget | null {
    if (id === 'out') return { node: this.output, index: 0 };
    if (id === 'in') {
      // A patched signal feeds dusud's live ring (the engine's feed input).
      const n = this.engine.feedInput();
      if (n && this.source.kind !== 'input') { this.engine.useInput(); this.source = { kind: 'input' }; this.onChange?.(); }
      return n ? { node: n, index: 0 } : null;
    }
    if (id === 'level' || id === 'x' || id === 'y') return { node: this.mods[id], index: 0 };
    return null;
  }

  dispose(): void {
    for (const s of this.streams) this.drop(s);
    this.streams = [];
    this.engine.dispose();
    this.beats.dispose();
    for (const o of this.orbit) { try { o.stop(); } catch { /* stopped */ } o.disconnect(); }
    this.output.disconnect();
  }
}
