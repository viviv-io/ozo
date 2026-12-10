/**
 * Streams Session MixGraph: source → bus(+lock) → return → master(+limiter),
 * plus **cue as a bus with role** (parallel path — not a 5th track type).
 * Ported from labs ozo/1.0 MixGraph + architecture/pipeline.md cue rules.
 */
import { MIX_RAMP, MIX_RAMP_MUTE, rampGain } from '../mixRamp';

export type TrackType = 'source' | 'bus' | 'return' | 'master';

/** Documented bus roles — cue/stream/monitor are roles on `bus`, never new schema ids. */
export type BusRole = 'mix' | 'cue' | 'stream' | 'monitor';

export interface GraphNodeSpec {
  id: string;
  type: TrackType;
  /** Only meaningful when type === 'bus'. */
  lock?: boolean;
  /** Only meaningful when type === 'bus'. Default 'mix'. */
  role?: BusRole;
  label: string;
  /** Default main out target (another node id). Master / cue bus have null (cue is parallel). */
  out: string | null;
}

/** Channel strip: main out + return send + cue send (post-fader). */
export interface SourceStrip {
  readonly id: string;
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly pan: StereoPannerNode;
  readonly muteSolo: GainNode;
  readonly send: GainNode;
  /** Post-fader send into bus:cue (architecture cue path). */
  readonly cueSend: GainNode;
  readonly out: GainNode;
  muted: boolean;
  solo: boolean;
  /** When true, strip is heard on cue bus (cueSend > 0). */
  cued: boolean;
  level: number;
  panValue: number;
  sendLevel: number;
  cueLevel: number;
}

export interface BusNode {
  readonly id: string;
  readonly lock: boolean;
  readonly role: BusRole;
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly send: GainNode;
  readonly out: GainNode;
  level: number;
  sendLevel: number;
}

export interface ReturnNode {
  readonly id: string;
  readonly input: GainNode;
  readonly wet: GainNode;
  readonly out: GainNode;
  level: number;
}

export interface MasterNode {
  readonly id: 'master';
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly out: GainNode;
  readonly limiter: DynamicsCompressorNode;
  level: number;
}

/** Cue device: parallel sink off bus:cue (same quantum as master, separate destination). */
export interface CueDevice {
  readonly busId: 'bus:cue';
  readonly role: 'cue';
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly dest: MediaStreamAudioDestinationNode;
  readonly el: HTMLAudioElement;
  level: number;
  enabled: boolean;
}

/** Session topology — four track types only; cue is bus+role. */
export const SESSION_GRAPH: readonly GraphNodeSpec[] = [
  { id: 'source:drum-machine', type: 'source', label: 'drums', out: 'bus:drums' },
  { id: 'source:bassline', type: 'source', label: 'bass', out: 'bus:music' },
  { id: 'source:wavetable-synth', type: 'source', label: 'wave', out: 'bus:music' },
  { id: 'source:additive-synth', type: 'source', label: 'add', out: 'bus:music' },
  { id: 'bus:drums', type: 'bus', lock: true, role: 'mix', label: 'drums (locked)', out: 'master' },
  { id: 'bus:music', type: 'bus', lock: false, role: 'mix', label: 'music', out: 'master' },
  { id: 'bus:cue', type: 'bus', lock: false, role: 'cue', label: 'cue (device)', out: null },
  { id: 'return:reverb', type: 'return', label: 'room reverb', out: 'master' },
  { id: 'return:delay', type: 'return', label: 'tape delay', out: 'master' },
  { id: 'master', type: 'master', label: 'master', out: null },
] as const;

function ramp(g: AudioParam, v: number, ctx: AudioContext, t = MIX_RAMP): void {
  rampGain(g, v, ctx.currentTime, t);
}

function rampPan(g: AudioParam, v: number, ctx: AudioContext, t = MIX_RAMP): void {
  const x = Math.min(1, Math.max(-1, v));
  try {
    g.setTargetAtTime(x, ctx.currentTime, Math.max(0.001, t));
  } catch {
    /* */
  }
}

/**
 * Shared-context mixer graph.
 * Main: source → bus → master(+limiter) → speakers.
 * Cue:  source.cueSend → bus:cue → CueDevice (parallel; never a 5th TrackType).
 */
export class StreamMixGraph {
  readonly ctx: AudioContext;
  readonly sources = new Map<string, SourceStrip>();
  readonly buses = new Map<string, BusNode>();
  readonly returns = new Map<string, ReturnNode>();
  readonly master: MasterNode;
  readonly cue: CueDevice;
  private readonly returnFx: { stop(): void }[] = [];

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    const masterIn = ctx.createGain();
    const masterFader = ctx.createGain();
    masterFader.gain.value = 0.85;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 8;
    limiter.ratio.value = 16;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    masterIn.connect(masterFader);
    masterFader.connect(limiter);
    limiter.connect(ctx.destination);
    this.master = {
      id: 'master',
      input: masterIn,
      fader: masterFader,
      out: masterFader,
      limiter,
      level: 0.85,
    };

    // Cue bus: unlocked, role=cue, does NOT feed master.
    const cueBus = this.makeBus('bus:cue', false, 'cue', null);
    this.buses.set('bus:cue', cueBus);

    const cueFader = ctx.createGain();
    cueFader.gain.value = 0; // off until owner enables cue listen
    const cueDest = ctx.createMediaStreamDestination();
    cueBus.out.connect(cueFader);
    cueFader.connect(cueDest);
    const el = new Audio();
    el.autoplay = true;
    el.srcObject = cueDest.stream;
    this.cue = {
      busId: 'bus:cue',
      role: 'cue',
      input: cueBus.input,
      fader: cueFader,
      dest: cueDest,
      el,
      level: 0,
      enabled: false,
    };

    this.buses.set('bus:drums', this.makeBus('bus:drums', true, 'mix', masterIn));
    this.buses.set('bus:music', this.makeBus('bus:music', false, 'mix', masterIn));

    this.returns.set('return:reverb', this.makeReturn('return:reverb', masterIn, 'reverb'));
    this.returns.set('return:delay', this.makeReturn('return:delay', masterIn, 'delay'));

    for (const spec of SESSION_GRAPH) {
      if (spec.type !== 'source') continue;
      const busId = spec.out!;
      const bus = this.buses.get(busId);
      if (!bus) throw new Error(`missing bus ${busId}`);
      const sendTarget =
        spec.id === 'source:drum-machine'
          ? this.returns.get('return:reverb')!.input
          : this.returns.get('return:delay')!.input;
      this.sources.set(
        spec.id,
        this.makeSource(spec.id, bus.input, sendTarget, cueBus.input),
      );
    }

    const music = this.buses.get('bus:music')!;
    const delayIn = this.returns.get('return:delay')!.input;
    music.send.connect(delayIn);
    music.send.gain.value = 0.15;
    music.sendLevel = 0.15;
  }

  private makeBus(
    id: string,
    lock: boolean,
    role: BusRole,
    masterIn: GainNode | null,
  ): BusNode {
    const input = this.ctx.createGain();
    const fader = this.ctx.createGain();
    const send = this.ctx.createGain();
    const out = this.ctx.createGain();
    fader.gain.value = role === 'cue' ? 1 : 0.9;
    send.gain.value = 0;
    input.connect(fader);
    fader.connect(out);
    fader.connect(send);
    if (masterIn) out.connect(masterIn);
    return { id, lock, role, input, fader, send, out, level: fader.gain.value, sendLevel: 0 };
  }

  private makeReturn(
    id: string,
    masterIn: GainNode,
    kind: 'reverb' | 'delay',
  ): ReturnNode {
    const input = this.ctx.createGain();
    const wet = this.ctx.createGain();
    const out = this.ctx.createGain();
    wet.gain.value = 0.55;
    out.gain.value = 0.7;

    if (kind === 'delay') {
      const delay = this.ctx.createDelay(1.5);
      delay.delayTime.value = 0.28;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.35;
      input.connect(delay);
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
    } else {
      const taps = [0.029, 0.053, 0.079, 0.107];
      for (const t of taps) {
        const d = this.ctx.createDelay(0.5);
        d.delayTime.value = t;
        const g = this.ctx.createGain();
        g.gain.value = 0.28;
        input.connect(d);
        d.connect(g);
        g.connect(wet);
      }
      const fbDelay = this.ctx.createDelay(0.5);
      fbDelay.delayTime.value = 0.09;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.25;
      input.connect(fbDelay);
      fbDelay.connect(fb);
      fb.connect(fbDelay);
      fb.connect(wet);
    }

    wet.connect(out);
    out.connect(masterIn);
    return { id, input, wet, out, level: 0.7 };
  }

  private makeSource(
    id: string,
    busIn: AudioNode,
    sendTarget: AudioNode,
    cueIn: AudioNode,
  ): SourceStrip {
    const input = this.ctx.createGain();
    const muteSolo = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();
    const fader = this.ctx.createGain();
    const send = this.ctx.createGain();
    const cueSend = this.ctx.createGain();
    const out = this.ctx.createGain();
    muteSolo.gain.value = 1;
    fader.gain.value = 0.75;
    send.gain.value = id === 'source:drum-machine' ? 0.25 : 0.2;
    cueSend.gain.value = 0; // cue off until owner cues the strip
    pan.pan.value = 0;

    input.connect(muteSolo);
    muteSolo.connect(pan);
    pan.connect(fader);
    fader.connect(out);
    fader.connect(send);
    fader.connect(cueSend);
    out.connect(busIn);
    send.connect(sendTarget);
    cueSend.connect(cueIn);

    return {
      id,
      input,
      fader,
      pan,
      muteSolo,
      send,
      cueSend,
      out,
      muted: false,
      solo: false,
      cued: false,
      level: 0.75,
      panValue: 0,
      sendLevel: send.gain.value,
      cueLevel: 0,
    };
  }

  sourceInput(id: string): GainNode {
    const s = this.sources.get(id);
    if (!s) throw new Error(`unknown source ${id}`);
    return s.input;
  }

  /** Enable cue listen device (opens parallel path to cue MediaStream). */
  setCueEnabled(on: boolean): void {
    this.cue.enabled = on;
    ramp(this.cue.fader.gain, on ? Math.max(0.001, this.cue.level || 0.85) : 0, this.ctx, MIX_RAMP_MUTE);
    if (on) {
      this.cue.level = this.cue.level || 0.85;
      void this.cue.el.play().catch(() => {});
    }
  }

  setCueDeviceLevel(level: number): void {
    const v = Math.min(1, Math.max(0, level));
    this.cue.level = v;
    if (this.cue.enabled) ramp(this.cue.fader.gain, v, this.ctx);
  }

  /**
   * Cue a source onto bus:cue (post-fader send). Master path unchanged.
   * When any strip is cued, cue device turns on if it was off.
   */
  setCue(id: string, on: boolean, level = 0.85): void {
    const src = this.sources.get(id);
    if (!src) return;
    src.cued = on;
    src.cueLevel = on ? Math.min(1, Math.max(0, level)) : 0;
    ramp(src.cueSend.gain, src.cueLevel, this.ctx, MIX_RAMP_MUTE);
    if (on && !this.cue.enabled) this.setCueEnabled(true);
    if (!on && ![...this.sources.values()].some((s) => s.cued) && this.cue.enabled) {
      this.setCueEnabled(false);
    }
  }

  setLevel(id: string, level: number): void {
    const v = Math.min(1, Math.max(0, level));
    const src = this.sources.get(id);
    if (src) {
      src.level = v;
      ramp(src.fader.gain, v, this.ctx);
      return;
    }
    const bus = this.buses.get(id);
    if (bus) {
      bus.level = v;
      ramp(bus.fader.gain, v, this.ctx);
      return;
    }
    const ret = this.returns.get(id);
    if (ret) {
      ret.level = v;
      ramp(ret.out.gain, v, this.ctx);
      return;
    }
    if (id === 'master') {
      this.master.level = v;
      ramp(this.master.fader.gain, v, this.ctx);
    }
    if (id === 'bus:cue' || id === 'cue') this.setCueDeviceLevel(v);
  }

  setPan(id: string, pan: number): void {
    const src = this.sources.get(id);
    if (!src) return;
    const v = Math.min(1, Math.max(-1, pan));
    src.panValue = v;
    rampPan(src.pan.pan, v, this.ctx);
  }

  setSend(id: string, level: number): void {
    const v = Math.min(1, Math.max(0, level));
    const src = this.sources.get(id);
    if (src) {
      src.sendLevel = v;
      ramp(src.send.gain, v, this.ctx);
      return;
    }
    const bus = this.buses.get(id);
    if (bus) {
      bus.sendLevel = v;
      ramp(bus.send.gain, v, this.ctx);
    }
  }

  setMute(id: string, muted: boolean): void {
    const src = this.sources.get(id);
    if (!src) return;
    src.muted = muted;
    this.applySoloMute();
  }

  setSolo(id: string, solo: boolean): void {
    const src = this.sources.get(id);
    if (!src) return;
    src.solo = solo;
    this.applySoloMute();
  }

  /** Any soloed source → others silent on main path; mute still wins. Cue sends follow muteSolo. */
  applySoloMute(): void {
    const list = [...this.sources.values()];
    const anySolo = list.some((s) => s.solo);
    for (const s of list) {
      const audible = !s.muted && (!anySolo || s.solo);
      ramp(s.muteSolo.gain, audible ? 1 : 0, this.ctx, MIX_RAMP_MUTE);
    }
  }

  dispose(): void {
    for (const fx of this.returnFx) fx.stop();
    this.returnFx.length = 0;
    try {
      this.cue.el.pause();
      this.cue.el.srcObject = null;
    } catch {
      /* */
    }
    try {
      this.master.fader.disconnect();
      this.master.limiter.disconnect();
    } catch {
      /* */
    }
  }
}
