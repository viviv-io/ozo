// kepek in the browser: one shared scheduler (tikit's) on the audio clock, the coins' engines from the instruments
// registry, tumut's break as sixteen slices, and the Playground ports (pitch and gate per voice, velocity, depth and
// spin as mod). Audio is scheduled ahead on the AudioContext's clock by the scheduler's own timer; the animation frame
// only draws.
import { routing } from '../bus/router';
import { getEngine, instrumentById } from '../instruments/registry';
import type { Playable } from '../instruments/types';
import { InternalClock, type NoteTarget, Scheduler, engineTarget } from '../sequencer';
import type { Patchable, PortSpec, PortTarget } from '../synths/wasm-dsp/ports';
import { publishMotion } from './motion';
import { type KepekFlash, KepekSource } from './source';
import { MOTION_TARGET } from './well';
import { type Coin, type KepekState, normalise } from './well';

export const SLICES = 'slices';

/** An engine whose AudioContext is not the reference one: times are moved onto its clock (offset measured, kept). */
function alignedTarget(engine: Playable, ref: BaseAudioContext): NoteTarget {
  const ctx = engine.context ?? null;
  if (!ctx || ctx === ref) return engineTarget(engine);
  let offset = ctx.currentTime - ref.currentTime, at = performance.now();
  const map = (t: number) => {
    const now = performance.now();
    if (now - at > 5000) { const o = ctx.currentTime - ref.currentTime; if (Math.abs(o - offset) > 0.002) offset = o; at = now; }
    return t + offset;
  };
  return {
    noteOn: (n, v, t) => engine.noteOn(n, v, map(t)),
    noteOff: (n, t) => engine.noteOff(n, map(t)),
    allOff: () => engine.allOff(),
  };
}

/** tumut's break, cut in sixteen: note 36 + i plays slice i (mod 16). Uses the break the break builder last sent
 *  (Send to lupul), else renders tumut's default jungle break in a worker-free pass. */
export class SliceTarget implements NoteTarget {
  private buf: AudioBuffer | null = null;
  private starts: number[] = [];
  private voices = new Map<number, { src: AudioBufferSourceNode; g: GainNode }>();
  label = 'tumut break';
  constructor(private ctx: AudioContext, private out: AudioNode) {}

  async load(): Promise<void> {
    if (this.buf) return;
    try {
      const { takeBreak } = await import('../synths/drums/handoff');
      const h = await takeBreak();
      if (h && h.channels.length) {
        const b = this.ctx.createBuffer(h.channels.length, h.channels[0]!.length, h.rate);
        h.channels.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i));
        this.buf = b; this.starts = h.slices.slice(0, 16); this.label = `the break builder's break (${h.bpm} BPM)`;
        return;
      }
    } catch { /* no handoff: render one */ }
    const { initialBreak, renderBreak, slicePoints } = await import('../synths/drums/breaks');
    const s = renderBreak(initialBreak('jungle'), this.ctx.sampleRate);
    const b = this.ctx.createBuffer(2, s.left.length, s.sampleRate);
    b.copyToChannel(s.left as Float32Array<ArrayBuffer>, 0); b.copyToChannel(s.right as Float32Array<ArrayBuffer>, 1);
    this.buf = b; this.starts = slicePoints(s.left.length); this.label = "tumut's jungle break";
  }

  noteOn(note: number, velocity: number, at: number): void {
    if (!this.buf) return;
    const i = (((note - 36) % 16) + 16) % 16;
    const from = this.starts[i]! / this.buf.sampleRate, to = (this.starts[i + 1] ?? this.buf.length) / this.buf.sampleRate;
    const src = this.ctx.createBufferSource(), g = this.ctx.createGain();
    src.buffer = this.buf;
    const t = Math.max(at, this.ctx.currentTime);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(velocity, t + 0.002);
    src.connect(g).connect(this.out);
    src.start(t, from, to - from + 0.01);
    this.voices.get(note)?.g.gain.setTargetAtTime(0, t, 0.004);
    this.voices.set(note, { src, g });
    src.onended = () => { g.disconnect(); if (this.voices.get(note)?.src === src) this.voices.delete(note); };
  }

  noteOff(note: number, at: number): void {
    const v = this.voices.get(note);
    if (!v) return;
    const t = Math.max(at, this.ctx.currentTime);
    v.g.gain.setTargetAtTime(0, t, 0.006);
    try { v.src.stop(t + 0.05); } catch { /* already stopped */ }
  }

  allOff(): void { for (const n of [...this.voices.keys()]) this.noteOff(n, this.ctx.currentTime); }
}

export const KEPEK_VOICES = 4;

/** The Playground ports: pitch and gate as poly cables (four voices), velocity, depth and spin as mod. */
export const KEPEK_PORTS: readonly PortSpec[] = [
  { id: 'pitch', label: 'Pitch', dir: 'out', signal: 'pitch', poly: true },
  { id: 'gate', label: 'Gate', dir: 'out', signal: 'gate', poly: true },
  { id: 'vel', label: 'Velocity', dir: 'out', signal: 'mod' },
  { id: 'depth', label: 'Depth', dir: 'out', signal: 'mod' },
  { id: 'spin', label: 'Spin', dir: 'out', signal: 'mod' },
];

/** The ports' signals, written on the audio clock from each scheduled note. */
export class KepekPorts implements Patchable {
  readonly ports = KEPEK_PORTS;
  private outs: Record<string, AudioNode> = {};
  private pitch: ConstantSourceNode[] = [];
  private gate: ConstantSourceNode[] = [];
  private mod: Record<'vel' | 'depth' | 'spin', ConstantSourceNode>;
  private next = 0;

  constructor(ctx: AudioContext) {
    const cs = () => { const c = ctx.createConstantSource(); c.offset.value = 0; c.start(); return c; };
    const merge = (list: ConstantSourceNode[]) => { const m = ctx.createChannelMerger(KEPEK_VOICES); list.forEach((c, i) => c.connect(m, 0, i)); return m; };
    this.pitch = Array.from({ length: KEPEK_VOICES }, cs);
    this.gate = Array.from({ length: KEPEK_VOICES }, cs);
    this.mod = { vel: cs(), depth: cs(), spin: cs() };
    this.outs = { pitch: merge(this.pitch), gate: merge(this.gate), vel: this.mod.vel, depth: this.mod.depth, spin: this.mod.spin };
  }

  port(id: string): PortTarget | null { const n = this.outs[id]; return n ? { node: n, index: 0 } : null; }

  /** One scheduled note: a voice's pitch and gate, and the mod outputs, at the note's own time. */
  write(f: KepekFlash, depth: number, spin: number): void {
    const v = this.next++ % KEPEK_VOICES;
    this.pitch[v]!.offset.setValueAtTime((f.note - 60) / 12, f.at);
    const g = this.gate[v]!.offset;
    g.setValueAtTime(0, Math.max(0, f.at - 0.0005)); g.setValueAtTime(1, f.at); g.setValueAtTime(0, Math.max(f.at + 0.001, f.off));
    this.mod.vel.offset.setValueAtTime(f.velocity, f.at);
    this.mod.depth.offset.setValueAtTime(depth, f.at);
    this.mod.spin.offset.setValueAtTime(Math.min(1, Math.log2(Math.max(1, spin)) / 5), f.at);
  }

  stop(): void { for (const c of [...this.pitch, ...this.gate, ...Object.values(this.mod)]) try { c.stop(); } catch { /* stopped */ } }
}

export interface KepekRuntimeEvents {
  flash?: (f: KepekFlash) => void;
  status?: (text: string) => void;
}

/** One kepek: state, the scheduler, its targets and ports. Make it from a click (audio needs a gesture). */
export class KepekRuntime {
  readonly ctx: AudioContext;
  readonly clock: InternalClock;
  readonly scheduler: Scheduler;
  readonly source: KepekSource;
  readonly ports: KepekPorts;
  private slices: SliceTarget | null = null;
  private loaded = new Map<string, Promise<void>>();
  private engines = new Map<string, Playable>();
  private unsub: (() => void)[] = [];

  constructor(state: KepekState, private ev: KepekRuntimeEvents = {}) {
    const r = routing();
    this.ctx = r.ctx as AudioContext;
    const st = normalise(state);
    this.clock = new InternalClock(st.bpm, this.ctx.currentTime, 0);
    this.source = new KepekSource(st);
    this.scheduler = new Scheduler({ now: () => this.ctx.currentTime, clock: this.clock, target: { noteOn() {}, noteOff() {} } });
    this.scheduler.add(this.source);
    this.ports = new KepekPorts(this.ctx);
    this.unsub.push(this.source.onFlash((f) => {
      const due = performance.now() + (f.at - this.ctx.currentTime) * 1000;
      if (f.target === MOTION_TARGET) {
        // the motion lane: visual events on the motion bus, landing with the notes
        if (f.motion) publishMotion({ ...f.motion, due, from: 'kepek', beat: f.beat });
      } else {
        const p = this.source.engine.positions(f.beat).find((x) => x.id === f.coin);
        this.ports.write(f, p ? 1 - p.r : 0, p?.spin ?? 1);
        if (f.locks) this.lock(f.target, f.locks, due, performance.now() + (f.off - this.ctx.currentTime) * 1000);
      }
      this.ev.flash?.(f);
    }));
  }

  /** Parameter locks: the engine's params take the step's values for that note, then go back. setParam has no
   *  time argument, so this rides a timer aimed at the note's time (a few ms either way; the note itself is exact). */
  private lock(target: string, locks: Record<string, number>, onAt: number, offAt: number): void {
    const e = this.engines.get(target);
    if (!e) return;
    const later = (at: number, fn: () => void) => { const ms = at - performance.now(); if (ms <= 1) { fn(); return; } const id = setTimeout(() => { this.timers.delete(id); fn(); }, ms); this.timers.add(id); };
    later(onAt, () => {
      const was: Record<string, number> = {};
      for (const [k, v] of Object.entries(locks)) { if (!e.params.some((p) => p.id === k)) continue; was[k] = this.lockBase.get(`${target}:${k}`) ?? e.getParam(k); this.lockBase.set(`${target}:${k}`, was[k]!); e.setParam(k, v); }
      later(offAt, () => { for (const [k, v] of Object.entries(was)) { if (e.getParam(k) === locks[k]) e.setParam(k, v); this.lockBase.delete(`${target}:${k}`); } });
    });
  }
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private lockBase = new Map<string, number>();

  get running(): boolean { return this.scheduler.running; }
  get state(): KepekState { return this.source.current; }
  /** The beat sounding now (for drawing). */
  beatNow(): number { return this.clock.beatAt(this.ctx.currentTime); }
  /** Engines in use, by registry id. */
  engine(id: string): Playable | undefined { return this.engines.get(id); }
  sliceLabel(): string | null { return this.slices?.label ?? null; }

  /** Load (and start) every engine the state's coins and wells play on. */
  async prepare(state = this.state): Promise<void> {
    const ids = new Set<string>();
    for (const c of state.coins) ids.add(c.target);
    for (const w of state.wells) if (w.target) ids.add(w.target);
    await Promise.all([...ids].map((id) => this.target(id)));
  }

  private target(id: string): Promise<void> {
    let p = this.loaded.get(id);
    if (p) return p;
    p = (async () => {
      if (id === SLICES) {
        const ch = routing().channel('kepek:slices', { name: 'kepek break slices', source: 'other' });
        this.slices = new SliceTarget(this.ctx, ch.input);
        await this.slices.load();
        this.scheduler.setTarget(SLICES, this.slices);
        return;
      }
      if (!instrumentById(id)) return;
      this.ev.status?.(`Loading ${instrumentById(id)!.name}…`);
      const e = await getEngine(id);
      e.start();
      await e.ready;
      this.engines.set(id, e);
      this.scheduler.setTarget(id, alignedTarget(e, this.ctx));
      this.ev.status?.('');
    })();
    this.loaded.set(id, p);
    return p;
  }

  /** From a click. */
  async start(): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    await this.prepare();
    if (this.scheduler.running) return;
    this.clock.setBeat(0, this.ctx.currentTime + 0.08, this.state.bpm);
    this.scheduler.start(0);
  }

  stop(): void { this.scheduler.stop(); }
  panic(): void { this.scheduler.panic(); }

  setTempo(bpm: number): void {
    this.clock.setTempo(bpm, this.scheduler.horizon);
    this.source.update({ ...this.state, bpm });
  }

  /** A preset or loaded state: restarts the well from the next beat. */
  load(state: KepekState): void {
    const st = normalise(state);
    this.scheduler.release(this.source.id);
    if (st.bpm !== this.clock.bpm) this.clock.setTempo(st.bpm, this.scheduler.horizon);
    this.source.load(st, this.running ? Math.ceil(this.clock.beatAt(this.scheduler.horizon)) : 0);
    void this.prepare(st);
  }

  update(state: KepekState): void { this.source.update(state); void this.prepare(state); }

  async drop(coin: Coin): Promise<void> {
    await this.target(coin.target);
    const beat = this.running ? this.clock.beatAt(this.scheduler.horizon) : 0;
    this.source.drop(coin, beat);
  }

  remove(id: string): void { this.source.remove(id); }

  dispose(): void {
    this.scheduler.stop();
    for (const t of this.timers) clearTimeout(t);
    for (const u of this.unsub) u();
    this.ports.stop();
    this.slices?.allOff();
  }
}
