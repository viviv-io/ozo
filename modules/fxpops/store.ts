// One store per effect pop (globalThis, so a hot update keeps the sound): where the effect sits and its settings.
//   - On a mixer node: the master, or any channel or bus (the selected track), as a one-slot kerek rack (insert type
//     'fx.rack'). It processes whatever plays through that node.
//   - On a captured buffer: the capture pop's look-back (or a dropped file), looped on the pop's own channel through
//     the same one-slot rack. Memory only.
// Meters read the rack's input and output. Settings changes go straight to the live rack, and the graph slot's saved
// state is kept in step so a rebuilt chain starts where the pop is.
import { MASTER, routing, routingStarted } from '../bus';
import { pullSpeakersOntoBus } from '../bus/pull';
import type { RackNode } from '../fx/node';
import { createRackNode } from '../fx/node';
import { decodeAudio, takeCapture, type Taken } from '../pops/capture';
import { fxPopSpec, soloRack, type FxPopSpec } from './catalog';

export type FxWhere = 'bus' | 'buffer';

export interface FxSnapshot {
  where: FxWhere;
  target: string;
  attached: boolean;
  on: boolean;
  mix: number;
  values: Record<string, number>;
  source: string;
  problem: string | null;
  busy: boolean;
  bpm: number;
}

interface Meter { a: AnalyserNode; b: Float32Array<ArrayBuffer> }
const meter = (ctx: BaseAudioContext, from: AudioNode): Meter => { const a = ctx.createAnalyser(); a.fftSize = 2048; from.connect(a); return { a, b: new Float32Array(a.fftSize) }; };
const read = (m: Meter | null): { rms: number; peak: number } => {
  if (!m) return { rms: 0, peak: 0 };
  m.a.getFloatTimeDomainData(m.b);
  let s = 0, p = 0; for (const y of m.b) { s += y * y; p = Math.max(p, Math.abs(y)); }
  return { rms: Math.sqrt(s / m.b.length), peak: p };
};

export class FxPopStore {
  readonly spec: FxPopSpec;
  private snap: FxSnapshot;
  private subs = new Set<() => void>();
  private live: { node: RackNode; target: string; slot: string } | null = null;
  private player: { node: RackNode; src: AudioBufferSourceNode; remove(): void } | null = null;
  private meters: [Meter, Meter] | null = null;

  constructor(readonly type: string) {
    this.spec = fxPopSpec(type)!;
    const values = Object.fromEntries(this.spec.def.params.map((p) => [p.id, p.default]));
    this.snap = { where: 'bus', target: MASTER, attached: false, on: true, mix: 1, values, source: 'nothing yet', problem: null, busy: false, bpm: 120 };
  }

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  get = () => this.snap;
  private set(p: Partial<FxSnapshot>): void { this.snap = { ...this.snap, ...p }; for (const f of this.subs) f(); }
  private node(): RackNode | null { return this.live?.node ?? this.player?.node ?? null; }
  private rack() { return soloRack(this.type, this.snap.values, this.snap.on, this.snap.mix); }

  /** Mixer nodes it can sit on: the master first, then buses, then channels. */
  targets(): { id: string; name: string }[] {
    if (!routingStarted()) return [{ id: MASTER, name: 'Master' }];
    return [...routing().graph.nodes]
      .filter((n) => !n.id.startsWith('pop:'))
      .sort((a, b) => (a.kind === 'master' ? -1 : b.kind === 'master' ? 1 : a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'channel' ? 1 : -1))
      .map((n) => ({ id: n.id, name: n.kind === 'master' ? 'Master' : n.name }));
  }

  /** Choose the mixer node before putting it on (no audio yet). */
  setTarget(target: string): void { this.set({ target }); }

  /** Put the effect on a mixer node. Starts audio, so call from a click. */
  attach(target = this.snap.target): void {
    this.stopBuffer();
    const r = routing();
    void (r.ctx as AudioContext).resume?.();
    try { pullSpeakersOntoBus(); } catch { /* the insert still goes on; the note below covers an empty bus */ }
    if (this.live && this.live.target === target && r.inserts(target).some((s) => s.slot === this.live!.slot)) {
      const heard = r.graph.nodes.some((n) => n.kind === 'channel' && !n.id.startsWith('pop:'));
      if (heard) this.set({ problem: null });
      return;
    }
    this.detach();
    let slot = '';
    r.update((g) => { slot = g.addInsert(target, 'fx.rack', this.rack()).id; });
    const node = r.inserts(target).find((s) => s.slot === slot)?.ins as RackNode | undefined;
    if (!node) { this.set({ problem: 'The mixer could not put the effect there.' }); return; }
    node.clock?.(this.snap.bpm);
    this.live = { node, target, slot };
    this.meters = [meter(r.ctx, node.input), meter(r.ctx, node.output)];
    const name = this.targets().find((t) => t.id === target)?.name ?? target;
    const heard = r.graph.nodes.some((n) => n.kind === 'channel' && !n.id.startsWith('pop:'));
    this.set({ where: 'bus', target, attached: true, problem: heard ? null : 'Nothing plays through the mixer yet. Turn on "Route sources through the bus" (Mixer, Routing), or use a capture.', source: name });
  }

  detach(): void {
    if (this.live && routingStarted()) {
      const { target, slot } = this.live;
      try { routing().update((g) => { if (g.has(target)) g.removeInsert(target, slot); }); } catch { /* gone */ }
    }
    this.live = null;
    this.dropMeters();
    if (this.snap.where === 'bus') this.set({ attached: false });
  }

  /** Pick where it works; nothing starts until a button. */
  choose(where: FxWhere): void {
    if (where === this.snap.where) return;
    if (where === 'buffer') this.detach(); else this.stopBuffer();
    this.set({ where, attached: false, problem: null, source: 'nothing yet' });
  }

  async fromCapture(): Promise<void> { await this.take(() => takeCapture(routing().ctx, this.spec.id)); }
  async fromFile(f: File): Promise<void> { await this.take(() => decodeAudio(routing().ctx, f.name, f)); }

  private async take(get: () => Promise<Taken>): Promise<void> {
    this.set({ busy: true, problem: null });
    try {
      const t = await get();
      if (!t.ok) { this.set({ problem: t.problem }); return; }
      this.playBuffer(`${t.name} (${t.seconds.toFixed(1)} s)`, t.channels, t.rate);
    } finally { this.set({ busy: false }); }
  }

  /** Loop decoded audio through the effect on the pop's own channel, about 7 dB under its saved level, faded in. */
  playBuffer(name: string, channels: Float32Array[], rate: number): void {
    this.detach(); this.stopBuffer();
    const r = routing(), ctx = r.ctx;
    void (ctx as AudioContext).resume?.();
    const buf = ctx.createBuffer(2, channels[0]!.length, rate);
    buf.copyToChannel(channels[0]!.slice() as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel((channels[1] ?? channels[0]!).slice() as Float32Array<ArrayBuffer>, 1);
    const ch = r.channel(`pop:${this.spec.id}`, { name: this.spec.title, source: 'other' });
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const trim = ctx.createGain(); trim.gain.value = 0;
    trim.gain.setTargetAtTime(0.45, ctx.currentTime, 0.3);
    const node = createRackNode(ctx, { rack: this.rack() });
    node.clock(this.snap.bpm);
    src.connect(trim).connect(node.input); node.output.connect(ch.input);
    src.start();
    this.meters = [meter(ctx, node.input), meter(ctx, node.output)];
    this.player = { node, src, remove: () => { try { src.stop(); } catch { /* stopped */ } src.disconnect(); trim.disconnect(); node.dispose(); ch.remove(); } };
    this.set({ where: 'buffer', attached: true, source: name });
  }

  stopBuffer(): void {
    this.player?.remove(); this.player = null;
    if (this.snap.where === 'buffer') { this.dropMeters(); this.set({ attached: false }); }
  }

  private dropMeters(): void { for (const m of this.meters ?? []) m.a.disconnect(); this.meters = null; }

  /** Input and output levels now (linear rms and peak), for the meters. */
  levels(): { input: { rms: number; peak: number }; output: { rms: number; peak: number } } {
    return { input: read(this.meters?.[0] ?? null), output: read(this.meters?.[1] ?? null) };
  }

  // --- settings
  private keepSaved(): void {
    if (!this.live || !routingStarted()) return;
    const slot = routing().graph.nodes.find((n) => n.id === this.live!.target)?.inserts.find((i) => i.id === this.live!.slot);
    if (slot) slot.state = this.rack();
  }
  setParam(id: string, v: number): void {
    this.set({ values: { ...this.snap.values, [id]: v } });
    this.node()?.setParam('s1', id, v);
    this.keepSaved();
  }
  setOn(on: boolean): void { this.set({ on }); this.node()?.setOn('s1', on); this.keepSaved(); }
  setMix(mix: number): void { this.set({ mix }); this.node()?.setMix('s1', mix); this.keepSaved(); }
  setTempo(bpm: number): void { const b = Math.min(300, Math.max(40, Math.round(bpm))); this.set({ bpm: b }); this.node()?.clock(b); }
  preset(name: string): void {
    const p = this.spec.presets.find((x) => x.name === name);
    if (!p) return;
    const values = { ...Object.fromEntries(this.spec.def.params.map((q) => [q.id, q.default])), ...p.values };
    this.set({ values });
    const n = this.node();
    if (n) for (const [id, v] of Object.entries(values)) n.setParam('s1', id, v);
    this.keepSaved();
  }
  /** Back to the effect's defaults. */
  reset(): void { const values = Object.fromEntries(this.spec.def.params.map((q) => [q.id, q.default])); this.set({ values }); const n = this.node(); if (n) for (const [id, v] of Object.entries(values)) n.setParam('s1', id, v); this.keepSaved(); }

  /** The pop closing: off the mixer, buffer stopped. */
  close(): void { this.detach(); this.stopBuffer(); this.set({ attached: false, problem: null }); }
}

const G = globalThis as unknown as { __ozoFxPops?: Map<string, FxPopStore> };
const stores = (G.__ozoFxPops ??= new Map());
export const fxStore = (type: string): FxPopStore => { let s = stores.get(type); if (!s) stores.set(type, s = new FxPopStore(type)); return s; };
