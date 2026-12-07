// SpaceStage: the one stereo stage every ozo engine mounts between its voices (and FX rack) and its limiter. Built from
// native Web Audio nodes only (no worklet), so it costs little and runs in any context.
//
//   input ─┬─ low band (LR4 below `monoBass`) ─ summed to mono ───────────────────────────────┐  the low end stays
//          └─ high band ─ mid/side: side × width                                               │  centred and still
//                          + mid → micro-delay → side only (Haas width that cancels in mono)   │
//                          + mid → wandering delay → side only (double-track)                  │
//                          + ensemble (two slow-modulated delays, one per side)                │
//                          → auto-pan (tempo-synced LFO)                                       │
//                          ├─ dry ─────────────────────────────────────────────────────────────┤
//                          └─ 3D/4D: L and R each → Doppler delay → air low-pass → HRTF panner ┤
//                                    moving along a tempo-synced path (path.ts)                │
//   high band body ─ early reflections (shift with position) / ping-pong / room send ─────────┴─ out ─ mono check
//
// The room send goes to the bus's Reverb return when the engine plays on the routing core (modules/bus, via the
// `roomSend` callback mount.ts passes), else to a small local convolver built only while the send is up.
// HRTF runs only while 3D or 4D is on; under CPU pressure `setFallback(true)` swaps it for equal-power panning (the
// Doppler delays stay).
import type { AudioInsert } from '../synths/engine/types';
import type { Patchable, PortSpec, PortTarget } from '../synths/wasm-dsp/ports';
import { ECHO_BEATS, PAN_RATE_BEATS, PATH_BARS, ROOM_TYPES, layerPhase, profileFor, spaceSpec, type SpaceValues } from './params';
import { BASIS, type Coeffs, type PathCoeffs, pathCoeffs, positionAt, type Point3 } from './path';
import { fourDOn } from './prefs';

/** The orbit radius in metres. The panners' reference distance sits at the nearest point, so far is quieter. */
export const RADIUS = 2;
const SOUND = 343;
/** Base Doppler delay: room for the delay to swing both ways. The dry path gets the same, so the two never comb. */
const DOP_BASE = 0.008;
/** Doppler exaggeration: physical speeds on slow orbits are inaudible, so moves are scaled up a little. */
const DOP_SCALE = 3;
/** Air damping: the low-pass at the orbit's mean distance, and how far it falls per metre farther away. */
const AIR_HZ = 19000;
const AIR_HZ_PER_M = 5000;
/** ER taps (s) and which side each lands on. */
const ER_TAPS: readonly [number, 0 | 1][] = [[0.0071, 0], [0.0113, 1], [0.0167, 0], [0.0229, 1], [0.0311, 0], [0.0373, 1]];

export const SPACE_PORTS: readonly PortSpec[] = [
  { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
  { id: 'width', label: 'Width', dir: 'in', signal: 'mod', param: 'space.width' },
  { id: 'pan', label: 'Auto-pan', dir: 'in', signal: 'mod', param: 'space.panDepth' },
  { id: 'room', label: 'Room', dir: 'in', signal: 'mod', param: 'space.room' },
  { id: 'x', label: 'Left / right', dir: 'in', signal: 'mod', param: 'space.x' },
  { id: 'z', label: 'Front / back', dir: 'in', signal: 'mod', param: 'space.z' },
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
];

export interface StageOptions {
  engineId: string;
  values?: SpaceValues;
  bpm?: number;
  /** Send `amount` (0..1) to a shared reverb; return true when handled (then no local convolver is built). */
  roomSend?: (amount: number, type: number) => boolean;
  /** Overrides the global 4D switch (offline checks render both ways). */
  fourD?: boolean;
}

/** Where the 3D/4D section is: off, binaural (HRTF) or the cheaper equal-power fallback. */
export type SpatialState = 'off' | 'hrtf' | 'equalpower';

interface Spatial {
  osc: OscillatorNode[];
  nodes: AudioNode[];
  panners: [PannerNode, PannerNode];
  coeffs: [PathCoeffs, PathCoeffs] | null;
  dop: [DelayNode, DelayNode];
  air: [BiquadFilterNode, BiquadFilterNode];
  /** Gains from the oscillators into each param, so a path change only re-sets values. */
  taps: { gains: GainNode[]; key: string }[];
}

const mono = (ctx: BaseAudioContext, gain = 1): GainNode => {
  const g = ctx.createGain();
  g.gain.value = gain;
  g.channelCount = 1;
  g.channelCountMode = 'explicit';
  g.channelInterpretation = 'speakers';
  return g;
};
const gainNode = (ctx: BaseAudioContext, v = 1): GainNode => { const g = ctx.createGain(); g.gain.value = v; return g; };
const biquad = (ctx: BaseAudioContext, type: BiquadFilterType, f: number, q = Math.SQRT1_2): BiquadFilterNode => {
  const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b;
};

/** A stereo impulse response for the local room: decorrelated noise under an exponential tail. Pure enough to test. */
export function roomImpulse(sampleRate: number, type: number, seed = 1): Float32Array[] {
  const [secs, pre, bright] = type === 2 ? [2.6, 0.022, 0.55] : type === 1 ? [1.4, 0.004, 0.85] : [0.6, 0.008, 0.6];
  const n = Math.round(sampleRate * secs), p = Math.round(sampleRate * pre);
  let s = seed >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 * 2 - 1; };
  return [0, 1].map(() => {
    const ch = new Float32Array(n);
    let lp = 0;
    for (let i = p; i < n; i++) {
      const t = (i - p) / sampleRate;
      const x = rnd() * Math.exp((-6.9 * t) / secs);
      lp += (x - lp) * (bright - 0.4 * (t / secs)); // darker as it decays
      ch[i] = lp;
    }
    return ch;
  });
}

export class SpaceStage implements AudioInsert, Patchable {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly ports = SPACE_PORTS;
  readonly engineId: string;
  private v: SpaceValues;
  private bpm: number;
  private readonly lowLp: BiquadFilterNode[];
  private readonly hiHp: BiquadFilterNode[];
  private readonly width: GainNode;
  private readonly haas: DelayNode;
  private readonly haasAmt: GainNode;
  private readonly dbl: DelayNode;
  private readonly dblAmt: GainNode;
  private readonly chorusAmt: GainNode;
  private readonly autopan: StereoPannerNode;
  private readonly panDepth: GainNode;
  private readonly panLfo: OscillatorNode;
  private readonly stereo: GainNode;
  private readonly dryDelay: DelayNode;
  private readonly dry: GainNode;
  private readonly wet: GainNode;
  private readonly hiBody: GainNode;
  private readonly erAmt: GainNode;
  private readonly erTaps: DelayNode[] = [];
  private readonly echoAmt: GainNode;
  private readonly echoL: DelayNode;
  private readonly echoR: DelayNode;
  private readonly roomAmt: GainNode;
  private room: ConvolverNode | null = null;
  private roomBuilt = -1;
  private readonly sum: GainNode;
  private readonly normal: GainNode;
  private readonly monoOut: GainNode;
  private readonly mods: Record<string, GainNode> = {};
  private readonly lfos: OscillatorNode[] = [];
  private sp: Spatial | null = null;
  private fallback = false;
  private monoCheck = false;
  /** Angle bookkeeping for the view: θ at `at`, turning at `omega` rad/s. */
  private clock = { at: 0, theta: 0, omega: 0 };
  private onState: ((s: SpatialState) => void) | null = null;

  constructor(private readonly ctx: BaseAudioContext, opts: StageOptions) {
    this.engineId = opts.engineId;
    this.v = { ...profileFor(opts.engineId), ...(opts.values ?? {}) };
    this.bpm = opts.bpm ?? 120;
    this.roomSendHook = opts.roomSend ?? null;
    this.force4d = opts.fourD;
    const c = ctx;
    this.input = gainNode(c);
    this.output = gainNode(c);
    this.sum = gainNode(c);

    // Low band: Linkwitz-Riley (two Butterworths) both ways, so the bands sum flat; the low band is summed to mono.
    this.lowLp = [biquad(c, 'lowpass', 120), biquad(c, 'lowpass', 120)];
    this.hiHp = [biquad(c, 'highpass', 120), biquad(c, 'highpass', 120)];
    const lowMono = mono(c);
    this.input.connect(this.lowLp[0]!).connect(this.lowLp[1]!).connect(lowMono).connect(this.sum);
    const hi = gainNode(c);
    this.input.connect(this.hiHp[0]!).connect(this.hiHp[1]!).connect(hi);

    // Mid/side.
    const split = c.createChannelSplitter(2);
    hi.connect(split);
    const mid = mono(c), side = mono(c);
    split.connect(gainNode(c, 0.5), 0).connect(mid);
    split.connect(gainNode(c, 0.5), 1).connect(mid);
    split.connect(gainNode(c, 0.5), 0).connect(side);
    split.connect(gainNode(c, -0.5), 1).connect(side);
    this.width = gainNode(c, 1);
    const sideBus = mono(c);
    side.connect(this.width).connect(sideBus);
    this.mods.width = gainNode(c, 2);
    this.mods.width.connect(this.width.gain);
    // Haas on the side only: L gets +d, R gets -d, so mono (L+R) cancels it exactly.
    this.haas = c.createDelay(0.05);
    this.haasAmt = gainNode(c, 0);
    mid.connect(this.haas).connect(this.haasAmt).connect(sideBus);
    // Double-track: a second, wandering take (18-26 ms) also in the side only.
    this.dbl = c.createDelay(0.05);
    this.dbl.delayTime.value = 0.022;
    this.dblAmt = gainNode(c, 0);
    this.lfo(0.23, 0.0035, this.dbl.delayTime);
    const dblTone = biquad(c, 'highpass', 220);
    mid.connect(this.dbl).connect(dblTone).connect(this.dblAmt).connect(sideBus);
    // Ensemble: two delays swinging out of step, one per side.
    const merge = c.createChannelMerger(2);
    this.chorusAmt = gainNode(c, 0);
    const chA = c.createDelay(0.05), chB = c.createDelay(0.05);
    chA.delayTime.value = 0.014; chB.delayTime.value = 0.019;
    this.lfo(0.41, 0.003, chA.delayTime);
    this.lfo(0.53, 0.003, chB.delayTime, Math.PI / 2);
    const chL = gainNode(c, 0.5), chR = gainNode(c, 0.5);
    mid.connect(this.chorusAmt);
    this.chorusAmt.connect(chA).connect(chL).connect(merge, 0, 0);
    this.chorusAmt.connect(chB).connect(chR).connect(merge, 0, 1);
    // Rebuild L = M + S, R = M - S.
    mid.connect(merge, 0, 0);
    mid.connect(merge, 0, 1);
    sideBus.connect(merge, 0, 0);
    sideBus.connect(gainNode(c, -1)).connect(merge, 0, 1);
    // Auto-pan, tempo-synced.
    this.autopan = c.createStereoPanner();
    this.panDepth = gainNode(c, 0);
    this.panLfo = this.lfo(0.5, 1, this.panDepth);
    this.panDepth.connect(this.autopan.pan);
    this.mods.pan = gainNode(c, 1);
    this.mods.pan.connect(this.panDepth.gain);
    this.stereo = gainNode(c);
    merge.connect(this.autopan).connect(this.stereo);

    // Dry and the 3D/4D wet, and the high band's body for the sends.
    this.dryDelay = c.createDelay(0.05);
    this.dry = gainNode(c, 1);
    this.wet = gainNode(c, 0);
    this.hiBody = gainNode(c);
    this.stereo.connect(this.dryDelay).connect(this.dry).connect(this.hiBody);
    this.wet.connect(this.hiBody);
    this.hiBody.connect(this.sum);

    // Early reflections: alternate sides; in 3D/4D their times follow the source's left/right position.
    this.erAmt = gainNode(c, 0);
    const erMerge = c.createChannelMerger(2);
    const erIn = mono(c);
    this.hiBody.connect(erIn).connect(this.erAmt);
    ER_TAPS.forEach(([t, side], i) => {
      const d = c.createDelay(0.1);
      d.delayTime.value = t;
      this.erTaps.push(d);
      this.erAmt.connect(d).connect(gainNode(c, 0.42 * 0.82 ** i)).connect(erMerge, 0, side);
    });
    const erTone = biquad(c, 'lowpass', 7000);
    erMerge.connect(erTone).connect(this.sum);

    // Ping-pong.
    this.echoAmt = gainNode(c, 0);
    this.echoL = c.createDelay(2);
    this.echoR = c.createDelay(2);
    const fb = gainNode(c, 0.42), tone = biquad(c, 'lowpass', 4200);
    const echoMerge = c.createChannelMerger(2);
    this.hiBody.connect(mono(c)).connect(this.echoAmt).connect(this.echoL);
    this.echoL.connect(this.echoR).connect(tone).connect(fb).connect(this.echoL);
    this.echoL.connect(gainNode(c, 0.6)).connect(echoMerge, 0, 0);
    this.echoR.connect(gainNode(c, 0.6)).connect(echoMerge, 0, 1);
    echoMerge.connect(this.sum);

    // Room send (local fallback built on demand).
    this.roomAmt = gainNode(c, 0);
    this.hiBody.connect(this.roomAmt);
    this.mods.room = gainNode(c, 1);
    this.mods.room.connect(this.roomAmt.gain);
    this.mods.x = gainNode(c, RADIUS);
    this.mods.z = gainNode(c, RADIUS);

    // Out, with the mono check.
    this.normal = gainNode(c, 1);
    this.monoOut = mono(c, 0);
    this.sum.connect(this.normal).connect(this.output);
    this.sum.connect(this.monoOut).connect(this.output);

    this.applyAll();
  }

  private roomSendHook: ((amount: number, type: number) => boolean) | null;
  private readonly force4d: boolean | undefined;

  private lfo(hz: number, depth: number, target: AudioParam | AudioNode, phase = 0): OscillatorNode {
    const o = this.ctx.createOscillator();
    if (phase) o.setPeriodicWave(this.ctx.createPeriodicWave(new Float32Array([0, Math.sin(phase)]), new Float32Array([0, Math.cos(phase)])));
    o.frequency.value = hz;
    const g = gainNode(this.ctx, depth);
    o.connect(g);
    if (typeof (target as AudioNode).connect === 'function') g.connect(target as AudioNode);
    else g.connect(target as AudioParam);
    o.start();
    this.lfos.push(o);
    return o;
  }

  private ramp(p: AudioParam, v: number, tc = 0.03): void { p.setTargetAtTime(v, this.ctx.currentTime, tc); }

  get values(): Readonly<SpaceValues> { return this.v; }
  get(id: string): number { return this.v[id] ?? spaceSpec(id)?.default ?? 0; }
  get tempo(): number { return this.bpm; }
  get context(): BaseAudioContext { return this.ctx; }

  set(id: string, value: number): void {
    const spec = spaceSpec(id);
    if (!spec) throw new Error(`space: no param ${id}`);
    this.v[id] = Math.min(spec.max, Math.max(spec.min, value));
    this.apply(id);
  }

  setTempo(bpm: number): void {
    if (!(bpm > 0) || bpm === this.bpm) return;
    this.markClock();
    this.bpm = bpm;
    this.apply('space.panRate');
    this.apply('space.echoTime');
    this.retime();
  }

  setMonoCheck(on: boolean): void {
    this.monoCheck = on;
    this.ramp(this.normal.gain, on ? 0 : 1, 0.01);
    this.ramp(this.monoOut.gain, on ? 1 : 0, 0.01);
  }
  get mono(): boolean { return this.monoCheck; }

  /** CPU pressure: equal-power panning instead of HRTF (Doppler delays stay). */
  setFallback(on: boolean): void {
    this.fallback = on;
    if (this.sp) for (const p of this.sp.panners) p.panningModel = on ? 'equalpower' : 'HRTF';
    this.onState?.(this.spatialState);
  }
  get spatialState(): SpatialState { return this.sp ? (this.fallback ? 'equalpower' : 'hrtf') : 'off'; }
  onSpatial(f: ((s: SpatialState) => void) | null): void { this.onState = f; }

  /** 4D's depth as heard: zero when the global switch is off. */
  get fourDDepth(): number { return (this.force4d ?? fourDOn()) ? this.get('space.4d') : 0; }
  get threeD(): boolean { return this.get('space.3d') >= 0.5; }

  /** The global 4D switch changed (mount.ts listens and calls this on every stage). */
  refreshSpatial(): void { this.apply('space.4d'); }

  private applyAll(): void { for (const id of Object.keys(this.v)) this.apply(id); }

  private apply(id: string): void {
    const v = this.get(id), c = this.ctx;
    switch (id) {
      case 'space.width': this.ramp(this.width.gain, v); break;
      case 'space.haas': this.ramp(this.haasAmt.gain, v * 0.6); break;
      case 'space.haasMs': this.ramp(this.haas.delayTime, v / 1000); break;
      case 'space.chorus': this.ramp(this.chorusAmt.gain, v * 0.9); break;
      case 'space.double': this.ramp(this.dblAmt.gain, v * 0.8); break;
      case 'space.panDepth': this.ramp(this.panDepth.gain, v * 0.8); break;
      case 'space.panRate': this.panLfo.frequency.setTargetAtTime(this.bpm / 60 / PAN_RATE_BEATS[Math.round(v)]!, c.currentTime, 0.05); break;
      case 'space.er': this.ramp(this.erAmt.gain, v * 0.5); break;
      case 'space.echo': this.ramp(this.echoAmt.gain, v * 0.5); break;
      case 'space.echoTime': {
        const t = Math.min(1.9, (60 / this.bpm) * ECHO_BEATS[Math.round(v)]!);
        this.ramp(this.echoL.delayTime, t, 0.05); this.ramp(this.echoR.delayTime, t, 0.05);
        break;
      }
      case 'space.room': case 'space.roomType': this.applyRoom(); break;
      case 'space.monoBass': for (const b of [...this.lowLp, ...this.hiHp]) this.ramp(b.frequency, v, 0.05); break;
      case 'space.3d': case 'space.4d': case 'space.path': case 'space.pathBars':
      case 'space.x': case 'space.y': case 'space.z': this.applySpatial(); break;
      default: break; // spread, spreadMode, kit, tracker: per-voice and engine-side (mount.ts)
    }
  }

  private applyRoom(): void {
    const amt = this.get('space.room'), type = Math.round(this.get('space.roomType'));
    if (this.roomSendHook?.(amt, type)) { this.ramp(this.roomAmt.gain, 0); return; }
    if (amt > 0 && this.roomBuilt !== type) {
      const conv = this.ctx.createConvolver();
      const ir = roomImpulse(this.ctx.sampleRate, type);
      const buf = this.ctx.createBuffer(2, ir[0]!.length, this.ctx.sampleRate);
      buf.copyToChannel(ir[0]! as Float32Array<ArrayBuffer>, 0); buf.copyToChannel(ir[1]! as Float32Array<ArrayBuffer>, 1);
      conv.buffer = buf;
      const ret = gainNode(this.ctx, type === 2 ? 0.55 : 0.7);
      this.roomAmt.connect(conv).connect(ret).connect(this.sum);
      const old = this.room;
      this.room = conv;
      this.roomBuilt = type;
      if (old) setTimeout(() => old.disconnect(), 3000);
    }
    this.ramp(this.roomAmt.gain, amt * 0.6);
  }

  // ---- 3D / 4D -------------------------------------------------------------------------------------------------

  private applySpatial(): void {
    const depth = this.fourDDepth, three = this.threeD;
    const want = three || depth > 0;
    if (want && !this.sp) this.buildSpatial();
    if (!want && this.sp) { this.ramp(this.wet.gain, 0, 0.05); this.ramp(this.dry.gain, 1, 0.05); this.ramp(this.dryDelay.delayTime, 0); const sp = this.sp; this.sp = null; setTimeout(() => this.tearDown(sp), 400); this.onState?.('off'); return; }
    if (!this.sp) return;
    const mix = three ? 1 : depth;
    // Equal-power crossfade; the dry path waits the same base delay so the two line up.
    this.ramp(this.dry.gain, Math.cos((mix * Math.PI) / 2), 0.05);
    this.ramp(this.wet.gain, Math.sin((mix * Math.PI) / 2), 0.05);
    this.ramp(this.dryDelay.delayTime, DOP_BASE);
    this.placeSpatial();
  }

  private buildSpatial(): void {
    const c = this.ctx;
    const split = c.createChannelSplitter(2);
    this.stereo.connect(split);
    const makeup = gainNode(c, 1.15);
    // HRTF off-axis and the air low-pass darken the top a little; a gentle shelf puts most of it back.
    const lift = c.createBiquadFilter();
    lift.type = 'highshelf'; lift.frequency.value = 4500; lift.gain.value = 4.5;
    makeup.connect(lift).connect(this.wet);
    const sides = [0, 1].map((ch) => {
      const m = mono(c), dop = c.createDelay(0.1), air = biquad(c, 'lowpass', 16000, 0.5);
      dop.delayTime.value = DOP_BASE;
      const p = c.createPanner();
      p.panningModel = this.fallback ? 'equalpower' : 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = RADIUS * 0.6;
      p.rolloffFactor = 0.8;
      p.positionZ.value = -RADIUS;
      split.connect(m, ch).connect(dop).connect(air).connect(p).connect(makeup);
      return { m, dop, air, p };
    });
    const osc: OscillatorNode[] = [];
    const t0 = c.currentTime + 0.02;
    // sin θ, cos θ, sin 2θ, cos 2θ, sin θ/2, cos θ/2, phase-locked: all start together.
    for (let i = 0; i < BASIS; i++) {
      const o = c.createOscillator();
      if (i % 2 === 1) o.setPeriodicWave(c.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0])));
      o.start(t0);
      osc.push(o);
    }
    this.sp = {
      osc, nodes: [split, makeup, lift, ...sides.flatMap((s) => [s.m, s.dop, s.air])],
      panners: [sides[0]!.p, sides[1]!.p], coeffs: null,
      dop: [sides[0]!.dop, sides[1]!.dop], air: [sides[0]!.air, sides[1]!.air], taps: [],
    };
    // Patch inputs: x and z move both panners.
    for (const p of this.sp.panners) { this.mods.x!.connect(p.positionX); this.mods.z!.connect(p.positionZ); }
    this.clock = { at: t0, theta: 0, omega: 0 };
    this.retime();
    this.onState?.(this.spatialState);
  }

  private tearDown(sp: Spatial): void {
    for (const o of sp.osc) { try { o.stop(); } catch { /* stopped */ } o.disconnect(); }
    for (const t of sp.taps) for (const g of t.gains) g.disconnect();
    for (const p of sp.panners) { try { this.mods.x!.disconnect(p.positionX); this.mods.z!.disconnect(p.positionZ); } catch { /* not connected */ } p.disconnect(); }
    for (const n of sp.nodes) n.disconnect();
    try { this.stereo.disconnect(sp.nodes[0]!); } catch { /* gone */ }
  }

  /** The cycle's angular speed for the current tempo and cycle length. */
  private omega(): number {
    const bars = PATH_BARS[Math.round(this.get('space.pathBars'))] ?? 8;
    return (this.bpm / 60 / (bars * 4)) * Math.PI * 2;
  }

  private markClock(): void { this.clock = { at: this.ctx.currentTime, theta: this.thetaNow(), omega: this.clock.omega }; }
  thetaNow(t = this.ctx.currentTime): number { return this.clock.theta + Math.max(0, t - this.clock.at) * this.clock.omega; }

  private retime(): void {
    if (!this.sp) return;
    this.markClock();
    const w = this.omega();
    this.clock.omega = w;
    const f = w / (Math.PI * 2);
    const mult = [1, 1, 2, 2, 0.5, 0.5];
    this.sp.osc.forEach((o, i) => o.frequency.setValueAtTime(f * mult[i]!, this.ctx.currentTime));
    this.placeSpatial();
  }

  /** The path coefficients for left and right, from the params (pure: the view and tests use it). */
  pathPair(): [PathCoeffs, PathCoeffs] {
    const path = Math.round(this.get('space.path'));
    const ph = layerPhase(this.engineId);
    const gap = path === 3 ? Math.PI : 0.6;
    return [pathCoeffs(path, RADIUS, ph - gap / 2), pathCoeffs(path, RADIUS, ph + gap / 2)];
  }

  private placeSpatial(): void {
    const sp = this.sp;
    if (!sp) return;
    const moving = !this.threeD && this.fourDDepth > 0;
    if (moving) {
      const pair = this.pathPair();
      sp.coeffs = pair;
      pair.forEach((pc, i) => {
        const p = sp.panners[i]!;
        this.drive(`x${i}`, p.positionX, pc.x, 1, pc.x[0]);
        this.drive(`y${i}`, p.positionY, pc.y, 1, pc.y[0]);
        this.drive(`z${i}`, p.positionZ, pc.z, 1, pc.z[0]);
        // Doppler: the delay follows the distance (exaggerated a little); air: the farther, the darker.
        this.drive(`d${i}`, sp.dop[i]!.delayTime, pc.d, DOP_SCALE / SOUND, DOP_BASE);
        this.drive(`a${i}`, sp.air[i]!.frequency, pc.d, -AIR_HZ_PER_M, AIR_HZ);
      });
      // ER: right-side taps come earlier as the source moves right.
      this.erTaps.forEach((d, k) => this.drive(`e${k}`, d.delayTime, pair[0]!.x, (ER_TAPS[k]![1] === 1 ? -1 : 1) * 0.0012, ER_TAPS[k]![0]));
    } else {
      sp.coeffs = null;
      const x = this.get('space.x') * RADIUS, y = this.get('space.y') * RADIUS * 0.6, z = this.get('space.z') * RADIUS;
      [-0.35, 0.35].forEach((off, i) => {
        const p = sp.panners[i]!;
        this.hold(`x${i}`, p.positionX, x + off * RADIUS * 0.5);
        this.hold(`y${i}`, p.positionY, y);
        this.hold(`z${i}`, p.positionZ, z === 0 && x === 0 ? -0.3 : z);
        this.hold(`d${i}`, sp.dop[i]!.delayTime, DOP_BASE);
        this.hold(`a${i}`, sp.air[i]!.frequency, Math.max(4000, AIR_HZ - AIR_HZ_PER_M * (Math.hypot(x, y, z) - RADIUS)));
      });
      this.erTaps.forEach((d, k) => this.hold(`e${k}`, d.delayTime, ER_TAPS[k]![0] + (ER_TAPS[k]![1] === 1 ? -1 : 1) * 0.0012 * x));
    }
  }

  /** Drive a param from the oscillators: param = base + scale·(Σ kᵢ·oscᵢ). */
  private drive(key: string, param: AudioParam, [, k]: Coeffs, scale: number, base: number): void {
    const sp = this.sp!;
    let tap = sp.taps.find((x) => x.key === key);
    if (!tap) {
      const gains = sp.osc.map((o) => { const g = gainNode(this.ctx, 0); o.connect(g).connect(param); return g; });
      tap = { key, gains };
      sp.taps.push(tap);
    }
    const now = this.ctx.currentTime;
    tap.gains.forEach((g, i) => g.gain.setTargetAtTime((k[i] ?? 0) * scale, now, 0.15));
    param.setTargetAtTime(base, now, 0.15);
  }

  private hold(key: string, param: AudioParam, value: number): void {
    const sp = this.sp!;
    const tap = sp.taps.find((x) => x.key === key);
    const now = this.ctx.currentTime;
    if (tap) for (const g of tap.gains) g.gain.setTargetAtTime(0, now, 0.1);
    param.setTargetAtTime(value, now, 0.1);
  }

  /** Where the left and right sources are now (metres), for the orbit view; null when 3D/4D is off. */
  sources(t = this.ctx.currentTime): [Point3, Point3] | null {
    if (!this.sp) return null;
    if (this.sp.coeffs) {
      const th = this.thetaNow(t);
      return [positionAt(this.sp.coeffs[0], th), positionAt(this.sp.coeffs[1], th)];
    }
    const x = this.get('space.x') * RADIUS, y = this.get('space.y') * RADIUS * 0.6, z = this.get('space.z') * RADIUS;
    return [{ x: x - 0.35 * RADIUS * 0.5, y, z }, { x: x + 0.35 * RADIUS * 0.5, y, z }];
  }

  port(id: string): PortTarget | null {
    if (id === 'in') return { node: this.input, index: 0 };
    if (id === 'out') return { node: this.output, index: 0 };
    const m = this.mods[id];
    return m ? { node: m, index: 0 } : null;
  }

  dispose(): void {
    if (this.sp) this.tearDown(this.sp);
    this.sp = null;
    for (const o of this.lfos) { try { o.stop(); } catch { /* stopped */ } }
    this.input.disconnect();
    this.output.disconnect();
  }
}
