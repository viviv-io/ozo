// punup's page store, one per page on globalThis (a hot update keeps it and the sound): where it sits on the bus, the
// clock it follows, the quantiser, the held moves, the recorded lane, MIDI and the motion events for the visuals.
// The panel (Panel.tsx) and every way in (header button, palette, phone menu, keys, MIDI, tikit) call this.
import { MASTER, routing, routingStarted } from '../bus';
import { liveLink } from '../livelink/client';
import { publishMotion } from '../kepek/motion';
import type { NoteTarget } from '../sequencer/scheduler';
import type { MessReply } from './host';
import { type PunupNode, createPunupNode } from './node';
import { MOVES, NOTE_BASE, REPEAT_RATE, moveById, moveForNote, transitionOf } from './rack';
import { Recorder } from './record';
import './register';

export type Grid = 0 | 1 | 4;
/** A source of musical time: a page's sequencer, Live via Live Link. Null when it has nothing to say. */
export interface TransportNow { running: boolean; bpm: number; beat: number }
export type MidiBinding = { kind: 'note' | 'cc'; ch: number; num: number };

export interface PunupSnapshot {
  target: string;
  attached: boolean;
  /** Why it isn't hearing anything, in plain words (null when fine). */
  problem: string | null;
  grid: Grid;
  running: boolean;
  bpm: number;
  beat: number;
  held: readonly string[];
  values: Record<string, number>;
  peak: number;
  transition: string;
  bars: number;
  ride: number;
  rec: 'off' | 'armed' | 'playing';
  takes: number;
  learning: string | null;
  midi: Record<string, MidiBinding>;
}

const PREFS = 'ozo.punup.v1';
const MIDI_KEY = 'ozo.punup.midi.v1';
const load = <T>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) ?? '{}') }; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* memory only */ } };

class Punup {
  node: PunupNode | null = null;
  private slot: string | null = null;
  private transports = new Map<string, () => TransportNow | null>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private subs = new Set<() => void>();
  private off: (() => void) | null = null;
  readonly recorder = new Recorder({ bars: 8 });
  private replayedTo = -Infinity;
  private midiOn = false;
  private lastRide = -1;
  snap: PunupSnapshot;

  constructor() {
    const p = load(PREFS, { target: MASTER, grid: 1 as Grid, bpm: 120, transition: 'riser', bars: 4 });
    this.snap = {
      target: p.target, attached: false, problem: null, grid: p.grid, running: false, bpm: p.bpm, beat: 0, held: [], values: {}, peak: 0,
      transition: p.transition, bars: p.bars, ride: 0, rec: 'off', takes: 0, learning: null, midi: load(MIDI_KEY, {} as Record<string, MidiBinding>),
    };
    this.transports.set('livelink', () => { const f = liveLink.read(); return f.linked && f.playing ? { running: true, bpm: f.tempo, beat: f.beat } : null; });
  }

  // --- store plumbing
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  get = () => this.snap;
  private set(p: Partial<PunupSnapshot>) {
    this.snap = { ...this.snap, ...p };
    save(PREFS, { target: this.snap.target, grid: this.snap.grid, bpm: this.snap.bpm, transition: this.snap.transition, bars: this.snap.bars });
    for (const f of this.subs) f();
  }

  /** A page's transport (its sequencer) as punup's clock. Latest registered wins over Live Link. Returns the removal. */
  setTransport(id: string, read: () => TransportNow | null): () => void {
    this.transports.delete(id); this.transports.set(id, read);
    return () => { if (this.transports.get(id) === read) this.transports.delete(id); };
  }
  private now(): TransportNow {
    for (const read of [...this.transports.values()].reverse()) { const t = read(); if (t) return t; }
    // Free-running at the panel's tempo: a steady clock for the repeat grid, but nothing quantised.
    const ctx = this.node?.context;
    return { running: false, bpm: this.snap.bpm, beat: ctx ? (ctx.currentTime * this.snap.bpm) / 60 : 0 };
  }

  // --- the bus
  /** Mount on a bus node (the master by default, or any channel or bus). Starts audio (call from a click or key). */
  attach(target = this.snap.target): void {
    const r = routing();
    if (this.node && this.slot && this.snap.target === target && r.inserts(target).some((s) => s.slot === this.slot)) return;
    this.detach();
    // The routing graph is saved, so a punup slot from an earlier visit may already be there: reuse the first, drop any
    // extras (one punup per node), and add one only when there is none.
    const slot = (() => {
      let id = '';
      r.update((g) => {
        // One punup in the whole graph: slots on other nodes, from earlier visits, go too.
        for (const n of g.nodes) if (n.id !== target) for (const i of n.inserts.filter((x) => x.type === 'mess.punup')) g.removeInsert(n.id, i.id);
        const mine = g.get(target)?.inserts.filter((i) => i.type === 'mess.punup') ?? [];
        for (const extra of mine.slice(1)) g.removeInsert(target, extra.id);
        id = mine[0]?.id ?? g.addInsert(target, 'mess.punup').id;
      });
      return id;
    })();
    const live = r.inserts(target).find((s) => s.slot === slot)?.ins as PunupNode | undefined;
    if (!live) { this.set({ attached: false, problem: 'The bus could not make punup here.' }); return; }
    this.slot = slot;
    this.bind(live);
    // The router rebuilds an insert chain with fresh instances (an insert type registering late, a load): follow it.
    this.offBus = r.subscribe(() => this.follow());
    void (live.context as AudioContext).resume?.();
    this.set({ target, attached: true, problem: null });
    if (!this.timer) this.timer = setInterval(() => this.tick(), 100);
  }
  private offBus: (() => void) | null = null;
  /** Drive this live instance: replies from it, the clock and grid now, and any held moves pressed again. */
  private bind(live: PunupNode): void {
    this.off?.();
    this.node = live;
    this.off = live.on((m) => this.reply(m));
    this.tick();
    for (const id of this.snap.held) live.send({ t: 'press', move: id });
  }
  private follow(): void {
    if (!this.slot) return;
    const live = routing().inserts(this.snap.target).find((s) => s.slot === this.slot)?.ins as PunupNode | undefined;
    if (!live) { const t = this.snap.target; this.offBus?.(); this.offBus = null; this.off?.(); this.off = null; this.node = null; this.slot = null; this.set({ attached: false, held: [], problem: `punup was taken off ${t}.` }); return; }
    if (live !== this.node) this.bind(live);
  }
  detach(): void {
    this.releaseAll();
    this.offBus?.(); this.offBus = null;
    this.off?.(); this.off = null;
    if (this.slot && routingStarted()) { const s = this.slot, t = this.snap.target; try { routing().update((g) => { if (g.has(t)) g.removeInsert(t, s); }); } catch { /* gone */ } }
    this.node = null; this.slot = null;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.set({ attached: false, held: [] });
  }
  /** Take punup slots nobody drives off the saved graph (left from earlier loads: dead pass-throughs that still cost a
   *  worklet each). Runs when the pop opens and punup isn't attached; only once the bus exists, so it never starts audio. */
  tidy(): void {
    if (this.slot || !routingStarted()) return;
    const r = routing();
    if (!r.graph.nodes.some((n) => n.inserts.some((i) => i.type === 'mess.punup'))) return;
    r.update((g) => { for (const n of g.nodes) for (const i of n.inserts.filter((x) => x.type === 'mess.punup')) g.removeInsert(n.id, i.id); });
  }
  /** Bus nodes punup can sit on: the master first, then buses, then channels. */
  targets(): { id: string; name: string }[] {
    if (!routingStarted()) return [{ id: MASTER, name: 'Master' }];
    const g = routing().graph;
    return [...g.nodes].sort((a, b) => (a.kind === 'master' ? -1 : b.kind === 'master' ? 1 : a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'channel' ? 1 : -1)).map((n) => ({ id: n.id, name: n.kind === 'master' ? 'Master' : n.name }));
  }

  // --- moves
  press(id: string, v = 1): void {
    if (!moveById(id) || this.snap.held.includes(id)) return;
    if (!this.node) this.attach();
    this.node?.send({ t: 'press', move: id, v });
    const t = this.now();
    this.recorder.event(id, true, t.beat);
    this.set({ held: [...this.snap.held, id] });
  }
  release(id: string): void {
    if (!this.snap.held.includes(id)) return;
    this.node?.send({ t: 'release', move: id });
    this.recorder.event(id, false, this.now().beat);
    this.set({ held: this.snap.held.filter((x) => x !== id) });
  }
  amount(id: string, v: number): void { this.node?.send({ t: 'amount', move: id, v }); }
  param(slot: string, id: string, v: number): void { this.node?.send({ t: 'param', slot, id, v }); }
  macro(id: string, v: number): void { if (!this.node) this.attach(); this.node?.send({ t: 'macro', id, v }); }
  releaseAll(): void { for (const id of this.snap.held) this.release(id); }
  /** Back to dry: every move, transition, replay and tail out at once. Always one tap away. */
  dry(): void {
    this.node?.send({ t: 'dry' });
    for (const id of this.snap.held) publishMotion({ kind: 'punch', value: 0, move: id, due: performance.now(), from: 'punup' });
    if (this.snap.rec === 'playing') this.recorder.stop();
    this.set({ held: [], ride: 0, rec: this.snap.rec === 'armed' ? 'armed' : 'off' });
    publishMotion({ kind: 'transition', value: 0, due: performance.now(), from: 'punup' });
  }

  // --- transitions (nobon)
  setTransition(id: string): void { if (transitionOf(id)) this.set({ transition: id, bars: transitionOf(id)!.bars }); }
  setBars(b: number): void { this.set({ bars: b }); }
  /** Press-and-release runs the whole transition on the grid (the next bar while the transport runs). */
  launch(): void { if (!this.node) this.attach(); this.node?.send({ t: 'launch', transition: this.snap.transition, bars: this.snap.bars }); }
  /** Ride the transition by hand. */
  ride(v: number): void { const t = transitionOf(this.snap.transition); if (!t) return; this.macro(t.macro, v); this.set({ ride: v }); }

  setGrid(g: Grid): void { this.set({ grid: g }); this.node?.send({ t: 'quantize', beats: g }); }
  setBpm(b: number): void { this.set({ bpm: Math.min(300, Math.max(40, b)) }); this.tick(); }

  // --- recorded performance
  recArm(): void { const t = this.now(); this.recorder.arm(Math.ceil(t.beat / 4 - 1e-9) * 4); this.set({ rec: 'armed' }); }
  recPlay(): void { this.recorder.stop(); this.replayedTo = this.now().beat; this.set({ rec: 'playing', takes: this.recorder.takes().length }); }
  recStop(): void { this.recorder.stop(); this.set({ rec: 'off', takes: this.recorder.takes().length }); }
  recClear(): void { this.recorder.clear(); this.set({ takes: 0 }); }

  /** tikit (modules/sequencer) can play punup: notes from 36 are the moves, like a drum rack. */
  noteTarget(): NoteTarget {
    return {
      noteOn: (note) => { const m = moveForNote(note); if (m) this.press(m.id); },
      noteOff: (note) => { const m = moveForNote(note); if (m) this.release(m.id); },
      allOff: () => this.releaseAll(),
    };
  }

  // --- the clock, replies and visuals
  private tick(): void {
    const n = this.node;
    if (!n) return;
    const t = this.now();
    const ctx = n.context;
    n.send({ t: 'clock', bpm: t.bpm, running: t.running, beat: t.beat, frame: Math.round(ctx.currentTime * ctx.sampleRate) });
    n.send({ t: 'quantize', beats: this.snap.grid });
    if (this.snap.rec === 'playing') {
      const to = t.beat + 1;
      for (const e of this.recorder.schedule(Math.max(this.replayedTo, t.beat), to)) n.send(e.on ? { t: 'press', move: e.move, at: e.beat } : { t: 'release', move: e.move, at: e.beat });
      this.replayedTo = to;
    }
    if (t.running !== this.snap.running || Math.abs(t.bpm - this.snap.bpm) > 0.01 && t.running) this.set({ running: t.running, ...(t.running ? { bpm: t.bpm } : {}) });
  }

  private reply(m: MessReply): void {
    const due = performance.now();
    if (m.t === 'engaged') {
      const mv = moveById(m.move);
      const rate = mv?.stutter ? REPEAT_RATE(m.move, this.snap.bpm) : undefined;
      publishMotion({ kind: 'punch', value: 1, move: m.move, rate, due, from: 'punup', beat: m.beat });
    } else if (m.t === 'released') {
      publishMotion({ kind: 'punch', value: 0, move: m.move, due, from: 'punup', beat: m.beat });
    } else if (m.t === 'values') {
      const t = transitionOf(this.snap.transition);
      const pos = t ? m.values[t.macro] ?? 0 : 0;
      if (Math.abs(pos - this.lastRide) > 0.005) { this.lastRide = pos; publishMotion({ kind: 'transition', value: pos, due, from: 'punup', beat: m.beat }); }
      this.snap = { ...this.snap, values: m.values, peak: m.peak, beat: m.beat };
      for (const f of this.subs) f();
    } else if (m.t === 'error') console.warn('punup:', m.message);
  }

  // --- MIDI: notes from 36 play the moves out of the box; anything can be learned
  learn(control: string | null): void { this.set({ learning: control }); if (control) void this.listenMidi(); }
  unlearn(control: string): void { const midi = { ...this.snap.midi }; delete midi[control]; save(MIDI_KEY, midi); this.set({ midi }); }
  private async listenMidi(): Promise<void> {
    if (this.midiOn) return;
    const nav = navigator as Navigator & { requestMIDIAccess?: () => Promise<MIDIAccessLike> };
    if (!nav.requestMIDIAccess) return;
    try {
      const access = await nav.requestMIDIAccess();
      const hook = () => { for (const i of access.inputs.values()) { i.removeEventListener('midimessage', this.onMidi); i.addEventListener('midimessage', this.onMidi); } };
      hook(); access.addEventListener('statechange', hook);
      this.midiOn = true;
    } catch { /* no MIDI here */ }
  }
  /** Start listening once someone opens punup with a mapping saved, or asks to learn. */
  wakeMidi(): void { void this.listenMidi(); }
  private onMidi = (e: Event) => {
    const d = (e as Event & { data?: Uint8Array }).data;
    if (!d || d.length < 3) return;
    const kind = (d[0]! & 0xf0) === 0x90 || (d[0]! & 0xf0) === 0x80 ? 'note' : (d[0]! & 0xf0) === 0xb0 ? 'cc' : null;
    if (!kind) return;
    const ch = d[0]! & 0x0f, num = d[1]!, val = (d[0]! & 0xf0) === 0x80 ? 0 : d[2]!;
    if (this.snap.learning) {
      const midi = { ...this.snap.midi, [this.snap.learning]: { kind, ch, num } as MidiBinding };
      save(MIDI_KEY, midi); this.set({ midi, learning: null }); return;
    }
    const hit = Object.entries(this.snap.midi).find(([, b]) => b.kind === kind && b.ch === ch && b.num === num)?.[0];
    const control = hit ?? (kind === 'note' && moveForNote(num) ? `move:${moveForNote(num)!.id}` : null);
    if (!control) return;
    this.control(control, val / 127);
  };
  /** One way in for MIDI and tests: a control id and a 0..1 value. */
  control(id: string, v: number): void {
    if (id.startsWith('move:')) { const m = id.slice(5); if (v > 0.5) this.press(m); else this.release(m); }
    else if (id === 'dry') { if (v > 0.5) this.dry(); }
    else if (id === 'run') { if (v > 0.5) this.launch(); }
    else if (id === 'ride') this.ride(v);
    else if (id === 'nudge') this.macro('p.nudge', v);
  }
}

interface MIDIAccessLike { inputs: Map<string, EventTarget>; addEventListener(t: string, f: () => void): void }

const G = globalThis as unknown as { __punup?: Punup };
export const punup: Punup = (G.__punup ??= new Punup());
export { MOVES, NOTE_BASE };
