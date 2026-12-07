// The router: realises a RouteGraph on Web Audio nodes in ONE shared AudioContext, and keeps them in step with the
// graph. Every change goes through update(), which diffs the graph against what is built:
//   - levels, pan, mute/solo and send amounts ramp (RAMP_S), never jump;
//   - a re-route (a new out, a send moved, an insert chain changed) builds the new path beside the old and crossfades
//     (XFADE_S), then drops the old one, so nothing clicks and nothing drops out;
//   - where inserts report latency, faster paths into a bus get a compensating delay.
// Per node: input -> [insert chain] -> mute -> pre (pre-fader sends) -> fader -> pan -> [master: limiter] -> post
// (post-fader sends, out, meters, keys, taps). Master's post goes to the device; any bus with a device plays to it too.
import { compensate } from './compensate';
import { defaultGraph, MASTER, parseGraph, type RouteGraph, type SourceKind } from './graph';
import { insertDef, type LiveInsert } from './inserts';
import { audible, dbToGain, RAMP_S, XFADE_S } from './laws';
import { notifyTaps, externalTaps, type TapInfo } from './taps';

/** An output device sink: plays a MediaStream to a device (HTMLAudioElement.setSinkId in the browser). */
export interface DeviceSink { setDevice(id: string): Promise<void>; stop(): void }
export interface RouterEnv {
  /** Run later (setTimeout); tests run it at once. */
  later(f: () => void, ms: number): void;
  /** A sink that plays `stream` to a device. */
  sink(stream: MediaStream): DeviceSink;
  /** Save the graph (this machine). */
  save?(json: string): void;
}

type Ctx = AudioContext;

interface Edge { sig: string; gain: GainNode; delay: DelayNode | null; from: AudioNode; target: string }
interface Chain { sig: string; inGain: GainNode; outGain: GainNode; live: { slot: string; ins: LiveInsert }[] }
interface Rt {
  id: string;
  input: GainNode;
  chain: Chain;
  mute: GainNode; pre: GainNode; fader: GainNode; pan: StereoPannerNode; limiter: DynamicsCompressorNode | null; post: GainNode;
  meter: AnalyserNode;
  edges: Map<string, Edge>;
  keyLinks: Map<string, GainNode>;
  sink: { device: string; s: DeviceSink; dest: MediaStreamAudioDestinationNode } | null;
  toSpeakers: boolean;
}

export interface Level { rms: number; peak: number }

const defaultEnv = (): RouterEnv => ({
  later: (f, ms) => { setTimeout(f, ms); },
  sink(stream) {
    const el = new Audio() as HTMLAudioElement & { setSinkId?(id: string): Promise<void> };
    el.srcObject = stream;
    return {
      async setDevice(id) { if (!el.setSinkId) throw new Error('this browser cannot pick an output device'); await el.setSinkId(id); await el.play(); },
      stop() { el.pause(); el.srcObject = null; },
    };
  },
  save(json) { try { localStorage.setItem(ROUTING_KEY, json); } catch { /* private mode */ } },
});

export const ROUTING_KEY = 'ozo.routing.v1';

export class Router {
  readonly graph: RouteGraph;
  private rt = new Map<string, Rt>();
  private subs = new Set<() => void>();
  private buf = new Float32Array(1024);
  private deviceErrors = new Map<string, string>();
  rev = 0;

  constructor(readonly ctx: Ctx, graph: RouteGraph = defaultGraph(), private env: RouterEnv = defaultEnv()) {
    this.graph = graph;
    this.apply();
  }

  /** Browsers start contexts suspended until a click: call from one. */
  async resume(): Promise<void> { if (this.ctx.state !== 'running') await this.ctx.resume(); }

  // ---------- sources ----------
  /** Mount a source: the channel's input, to connect a source's output to. Keeps its settings across remounts. */
  channel(id: string, opts: { name: string; source?: SourceKind }): { id: string; input: AudioNode; remove(): void } {
    if (!this.graph.has(id)) { this.graph.ensureChannel(id, opts.name, opts.source); this.changed(); }
    const r = this.rt.get(id)!;
    return { id, input: r.input, remove: () => this.remove(id) };
  }
  remove(id: string): void { if (this.graph.has(id)) { this.graph.remove(id); this.changed(); } }
  /** A node's input (sources and Playground cables plug in here). */
  inputOf(id: string): AudioNode | null { return this.rt.get(id)?.input ?? null; }
  /** A bus's post-fader return, as a source to patch elsewhere (a Playground input port). */
  returnOf(id: string): AudioNode | null { return this.keyNode(id, `return:${id}`); }

  /** A node's post-fader signal for a sidechain key (a fresh gain per caller; disconnect it to unplug). */
  key(id: string): AudioNode | null { return this.keyNode(id, `ext:${Math.random().toString(36).slice(2)}`); }
  private keyNode(id: string, tag: string): GainNode | null {
    const r = this.rt.get(id);
    if (!r) return null;
    let g = r.keyLinks.get(tag);
    if (!g) { g = this.ctx.createGain(); r.post.connect(g); r.keyLinks.set(tag, g); }
    return g;
  }

  /** A tap for capture or recording: the node's pre- or post-fader signal as a node in this context and a MediaStream. */
  tap(id: string, point: 'pre' | 'post' = 'post'): { node: AudioNode; stream: MediaStream; release(): void } | null {
    const r = this.rt.get(id);
    if (!r) return null;
    const from = point === 'pre' ? r.pre : r.post;
    const dest = this.ctx.createMediaStreamDestination();
    from.connect(dest);
    return { node: from, stream: dest.stream, release: () => { try { from.disconnect(dest); } catch { /* gone */ } } };
  }
  /** Every tap on offer: each channel and bus (post-fader) and the external ones (broadcast). */
  listTaps(): TapInfo[] {
    const own = this.graph.nodes.map((n): TapInfo => ({ id: n.id, label: n.name, kind: n.kind === 'channel' ? 'channel' : 'bus', stream: () => this.tap(n.id)!.stream }));
    return [...own, ...externalTaps()];
  }

  // ---------- changes ----------
  /** Change the graph and rebuild what changed. A refused route throws (RouteError) and changes nothing. */
  update(f: (g: RouteGraph) => void): void {
    const before = this.graph.toJSON();
    try { f(this.graph); } catch (e) { this.restore(before); throw e; }
    this.changed();
  }
  /** Replace the whole graph (load a project's routing). Sources keep their inputs; the paths crossfade. */
  load(json: unknown): void {
    const next = parseGraph(json);
    for (const ch of this.graph.channels) if (!next.has(ch.id)) next.ensureChannel(ch.id, ch.name, ch.source); // live sources stay mounted
    this.restore(next.toJSON());
    this.changed();
  }
  private restore(j: ReturnType<RouteGraph['toJSON']>) {
    const g = parseGraph(j);
    for (const n of this.graph.nodes) if (n.id !== MASTER) this.graph.remove(n.id);
    const m = this.graph.get(MASTER)!; Object.assign(m, g.get(MASTER));
    for (const n of g.nodes) if (n.id !== MASTER) this.graph.add({ ...n, out: null, sends: [], keys: [] });
    for (const n of g.nodes) { const t = this.graph.get(n.id)!; t.out = n.out; t.sends = n.sends; t.keys = n.keys; }
  }
  private changed() { this.apply(); this.rev++; this.env.save?.(JSON.stringify(this.graph.toJSON())); this.subs.forEach((f) => f()); }
  subscribe(f: () => void): () => void { this.subs.add(f); return () => { this.subs.delete(f); }; }

  // ---------- the diff ----------
  private ramp(p: AudioParam, v: number, s = RAMP_S) {
    const t = this.ctx.currentTime;
    // Interrupting a ramp mid-way: cancelAndHoldAtTime keeps the exact value it had reached (plain cancel would drop
    // the ramp and jump back). Firefox lacks it, so it falls back to holding .value, which lags by at most one block.
    const h = p as AudioParam & { cancelAndHoldAtTime?(t: number): AudioParam };
    if (h.cancelAndHoldAtTime) h.cancelAndHoldAtTime(t);
    else { p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); }
    p.linearRampToValueAtTime(v, t + s);
  }
  private fadeOut(g: GainNode, then: () => void) {
    this.ramp(g.gain, 0, XFADE_S);
    this.env.later(then, (XFADE_S + 0.05) * 1000);
  }

  private build(id: string): Rt {
    const c = this.ctx, n = this.graph.get(id)!;
    const input = c.createGain(), mute = c.createGain(), pre = c.createGain(), fader = c.createGain(), pan = c.createStereoPanner(), post = c.createGain();
    const meter = c.createAnalyser(); meter.fftSize = 1024;
    let limiter: DynamicsCompressorNode | null = null;
    fader.gain.value = 0; mute.gain.value = 1;
    mute.connect(pre).connect(fader).connect(pan);
    if (n.kind === 'master') {
      limiter = c.createDynamicsCompressor();
      limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.12;
      pan.connect(limiter).connect(post);
    } else pan.connect(post);
    post.connect(meter);
    const chain = this.makeChain(input, mute, '[]', []);
    chain.inGain.gain.value = 1;
    return { id, input, chain, mute, pre, fader, pan, limiter, post, meter, edges: new Map(), keyLinks: new Map(), sink: null, toSpeakers: false };
  }

  private makeChain(input: AudioNode, to: AudioNode, sig: string, slots: { id: string; type: string; state?: unknown }[]): Chain {
    const inGain = this.ctx.createGain(), outGain = this.ctx.createGain();
    inGain.gain.value = 0;
    input.connect(inGain);
    const live: Chain['live'] = [];
    let at: AudioNode = inGain;
    for (const s of slots) {
      const def = insertDef(s.type);
      if (!def) continue; // a type not registered on this machine (yet): passed through, kept in the graph
      const ins = def.create(this.ctx, s.state);
      at.connect(ins.input); at = ins.output;
      live.push({ slot: s.id, ins });
    }
    at.connect(outGain).connect(to);
    return { sig, inGain, outGain, live };
  }

  private latencyOf(id: string): number { return (this.rt.get(id)?.chain.live ?? []).reduce((s, l) => s + (l.ins.latency ?? 0), 0); }

  private apply(): void {
    const g = this.graph;
    // nodes gone
    for (const [id, r] of this.rt) if (!g.has(id)) {
      this.fadeOut(r.fader, () => { for (const e of r.edges.values()) e.gain.disconnect(); r.post.disconnect(); r.input.disconnect(); r.chain.live.forEach((l) => l.ins.dispose?.()); r.sink?.s.stop(); });
      this.rt.delete(id);
    }
    // nodes new
    for (const n of g.nodes) if (!this.rt.has(n.id)) this.rt.set(n.id, this.build(n.id));
    // insert chains
    for (const n of g.nodes) {
      const r = this.rt.get(n.id)!;
      const on = n.inserts.filter((i) => i.on);
      const sig = JSON.stringify(on.map((i) => [i.id, i.type, i.state ?? null]));
      if (sig === r.chain.sig) continue;
      const old = r.chain;
      r.chain = this.makeChain(r.input, r.mute, sig, on);
      this.ramp(r.chain.inGain.gain, 1, XFADE_S);
      this.fadeOut(old.inGain, () => { old.inGain.disconnect(); old.outGain.disconnect(); old.live.forEach((l) => l.ins.dispose?.()); });
    }
    // keys (after chains, so a rebuilt insert gets its key again)
    for (const n of g.nodes) {
      const r = this.rt.get(n.id)!;
      for (const l of r.chain.live) {
        const k = n.keys.find((x) => x.insert === l.slot);
        l.ins.setKey?.(k ? this.keyNode(k.key, `key:${n.id}:${l.slot}`) : null);
      }
    }
    // levels, pan, mute/solo
    const ids = g.nodes.map((n) => n.id);
    const heard = audible(ids, (id) => g.get(id)!.mute, (id) => g.get(id)!.solo, (id) => g.downstream(id), (id) => g.get(id)!.kind === 'channel');
    for (const n of g.nodes) {
      const r = this.rt.get(n.id)!;
      this.ramp(r.fader.gain, dbToGain(n.db));
      this.ramp(r.pan.pan, n.pan);
      this.ramp(r.mute.gain, heard.has(n.id) ? 1 : 0);
    }
    // edges: out and sends, with latency compensation
    const comp = compensate(g, (id) => this.latencyOf(id));
    for (const n of g.nodes) {
      const r = this.rt.get(n.id)!;
      const want = new Map<string, { to: string; pre: boolean; gain: number; delay: number }>();
      if (n.out) want.set(`out>${n.out}`, { to: n.out, pre: false, gain: 1, delay: comp.edge.get(`${n.id}>${n.out}`) ?? 0 });
      for (const s of n.sends) want.set(`send>${s.to}`, { to: s.to, pre: s.pre, gain: s.on ? dbToGain(s.db) : 0, delay: comp.edge.get(`${n.id}>${s.to}`) ?? 0 });
      for (const [k, e] of r.edges) {
        const w = want.get(k);
        const sig = w ? `${w.to}|${w.pre ? 'pre' : 'post'}|${w.delay.toFixed(4)}` : '';
        if (w && sig === e.sig) { this.ramp(e.gain.gain, w.gain); want.delete(k); continue; }
        r.edges.delete(k);
        this.fadeOut(e.gain, () => { try { e.from.disconnect(e.delay ?? e.gain); } catch { /* gone */ } e.gain.disconnect(); e.delay?.disconnect(); });
      }
      for (const [k, w] of want) {
        if (r.edges.has(k)) continue;
        const target = this.rt.get(w.to);
        if (!target) continue;
        const gain = this.ctx.createGain(); gain.gain.value = 0;
        const from = w.pre ? r.pre : r.post;
        let delay: DelayNode | null = null;
        if (w.delay > 0) { delay = this.ctx.createDelay(1); delay.delayTime.value = Math.min(1, w.delay); from.connect(delay).connect(gain); }
        else from.connect(gain);
        gain.connect(target.input);
        this.ramp(gain.gain, w.gain, XFADE_S);
        r.edges.set(k, { sig: `${w.to}|${w.pre ? 'pre' : 'post'}|${w.delay.toFixed(4)}`, gain, delay, from, target: w.to });
      }
      // outputs: master to the default device (or its pick); any bus with a device plays there too
      const speakers = n.kind === 'master' && !n.device;
      if (speakers !== r.toSpeakers) { if (speakers) r.post.connect(this.ctx.destination); else r.post.disconnect(this.ctx.destination); r.toSpeakers = speakers; }
      void this.syncDevice(n.id, n.device ?? null);
    }
    notifyTaps();
  }

  private async syncDevice(id: string, device: string | null) {
    const r = this.rt.get(id);
    if (!r) return;
    if (r.sink && r.sink.device === device) return;
    if (r.sink) { r.sink.s.stop(); try { r.post.disconnect(r.sink.dest); } catch { /* gone */ } r.sink = null; }
    if (!device) return;
    const dest = this.ctx.createMediaStreamDestination();
    r.post.connect(dest);
    const s = this.env.sink(dest.stream);
    r.sink = { device, s, dest };
    try { await s.setDevice(device); this.deviceErrors.delete(id); }
    catch (e) { this.deviceErrors.set(id, (e as Error).message); this.subs.forEach((f) => f()); }
  }
  deviceError(id: string): string | null { return this.deviceErrors.get(id) ?? null; }

  /** Rebuild every insert chain (crossfaded): after an insert type registers late (the FX rack's worklet wrapper), slots
   *  that were passing sound through get their real insert. */
  refreshInserts(): void {
    for (const r of this.rt.values()) r.chain.sig = '';
    this.apply();
    this.subs.forEach((f) => f());
  }

  // ---------- meters ----------
  /** RMS and peak (linear) of a node's post-fader output, from its latest window. */
  level(id: string): Level {
    const r = this.rt.get(id);
    if (!r) return { rms: 0, peak: 0 };
    const b = this.buf.length === r.meter.fftSize ? this.buf : (this.buf = new Float32Array(r.meter.fftSize));
    r.meter.getFloatTimeDomainData(b);
    let ss = 0, pk = 0;
    for (let i = 0; i < b.length; i++) { const x = b[i]!; ss += x * x; const a = x < 0 ? -x : x; if (a > pk) pk = a; }
    return { rms: Math.sqrt(ss / b.length), peak: pk };
  }
  /** Gain reduction of the master limiter in dB (0 or negative). */
  get limiting(): number { return this.rt.get(MASTER)?.limiter?.reduction ?? 0; }
  /** The node a source analyser or loudness meter reads (master's post by default). */
  postOf(id: string): AudioNode | null { return this.rt.get(id)?.post ?? null; }
  /** Latency compensation in effect (tests and the matrix's tooltip). */
  compensation() { return compensate(this.graph, (id) => this.latencyOf(id)); }
  /** Live inserts of a node, by slot (the UI's insert panels). */
  inserts(id: string): { slot: string; ins: LiveInsert }[] { return this.rt.get(id)?.chain.live ?? []; }
}

// ---------- the one router ----------
const G = globalThis as unknown as { __ozoRouting?: Router };

function loadSaved(): RouteGraph {
  try { const s = globalThis.localStorage?.getItem(ROUTING_KEY); if (s) return parseGraph(JSON.parse(s)); } catch { /* fresh */ }
  return defaultGraph();
}

/** The one router for the whole app, on globalThis (a hot update never makes a second context or cuts sound). Its
 *  context is created on first use (suspended until a click: call resume() from one). */
export function routing(): Router {
  if (!G.__ozoRouting) {
    const r = (G.__ozoRouting = new Router(new AudioContext({ latencyHint: 'interactive' }), loadSaved()));
    // kerek, the FX rack, offers itself as insert type 'fx.rack' (modules/fx/register.ts). Loaded on demand so the bus
    // core stays free of the FX code; slots saved with it pass sound through until it arrives, then crossfade in.
    void import('../fx/register').then(() => r.refreshInserts(), (e: unknown) => console.warn('bus: the FX rack did not load', e));
    // balab, the demo master chain, as insert type 'master.balab' (modules/master/register.ts).
    void import('../master/register').then(() => r.refreshInserts(), (e: unknown) => console.warn('bus: balab did not load', e));
  }
  return G.__ozoRouting;
}
/** Whether the router exists yet (pages that only show it shouldn't create an AudioContext). */
export function routingStarted(): boolean { return !!G.__ozoRouting; }
