// modom's MacroSink for Generate's bus: the six mood macros and the transition knob, played on real nodes between
// Generate's duck and its filter (so our voices and the built-in sound move together). Stands in until the FX agent's
// one-knob tool (nobon) has an API; an adapter can replace `MacroStage` without touching the driver.
//
// Every knob is a timeline of curve segments on the audio clock. Any change re-renders the node parameters from that
// moment: the combined knobs are sampled on a 16th-note grid (plus every segment edge) and written as straight-line
// ramps, so nothing steps (a snap is modom's 10 ms DEZIP). A change never jumps: each new segment starts from where
// the knob is at that moment. Script only (runs_on: script).
import { DEZIP_MS, MACROS, NEUTRAL, shape, type CurveShape, type KnobName, type MacroName, type MacroSink, type MacroState } from '../../moods';

export interface Seg { t0: number; t1: number; from: number; to: number; shape: CurveShape; kind: string | null }
export interface Knobs extends MacroState { transition: number; kind: string | null }

const clamp = (x: number, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
export const DEZIP = DEZIP_MS / 1000;

/** Each knob's curve segments, in seconds. The newest segment that has begun decides the value. */
export class KnobTimeline {
  private segs = new Map<KnobName, Seg[]>();
  constructor(private initial: MacroState = NEUTRAL) {}

  private start(name: KnobName): number { return name === 'transition' ? 0 : this.initial[name as MacroName]; }

  private active(name: KnobName, t: number): Seg | null {
    const list = this.segs.get(name);
    if (!list) return null;
    for (let i = list.length - 1; i >= 0; i--) if (list[i]!.t0 <= t + 1e-9) return list[i]!;
    return null;
  }

  valueAt(name: KnobName, t: number): number {
    const s = this.active(name, t);
    if (!s) return this.start(name);
    if (t >= s.t1 || s.t1 <= s.t0) return s.to;
    return s.from + (s.to - s.from) * shape(s.shape, (t - s.t0) / (s.t1 - s.t0));
  }

  /** Which transition the knob is playing at t (null: none since the start). */
  kindAt(t: number): string | null { return this.active('transition', t)?.kind ?? null; }

  knobsAt(t: number): Knobs {
    const m = Object.fromEntries(MACROS.map((k) => [k, this.valueAt(k, t)])) as MacroState;
    return { ...m, transition: this.valueAt('transition', t), kind: this.kindAt(t) };
  }

  /** Add a segment; later segments of that knob are dropped, and it starts from the knob's value at t0 (no jumps). */
  put(name: KnobName, seg: Omit<Seg, 'from'> & { from?: number }, continuous = true): Seg {
    const from = continuous ? this.valueAt(name, seg.t0) : seg.from ?? this.valueAt(name, seg.t0);
    const s: Seg = { ...seg, from };
    const list = (this.segs.get(name) ?? []).filter((x) => x.t0 < s.t0 - 1e-9);
    list.push(s);
    this.segs.set(name, list);
    return s;
  }

  /** Segments of a knob (tests and the panel). */
  list(name: KnobName): readonly Seg[] { return this.segs.get(name) ?? []; }

  /** When the last segment ends. */
  end(): number { let e = 0; for (const l of this.segs.values()) for (const s of l) e = Math.max(e, s.t1); return e; }

  /** Edges of every segment in a window (the renderer samples on them too). */
  edges(from: number, to: number): number[] {
    const out: number[] = [];
    for (const l of this.segs.values()) for (const s of l) for (const t of [s.t0, s.t1]) if (t > from && t <= to) out.push(t);
    return out;
  }

  /** Drop segments that finished before t and were followed by a newer one (keeps memory flat on a 24/7 stream). */
  prune(t: number): void {
    for (const [k, l] of this.segs) {
      let keep = 0;
      for (let i = 0; i < l.length; i++) if (l[i]!.t0 <= t) keep = i;
      if (keep > 0) this.segs.set(k, l.slice(keep));
    }
  }
}

/** Node values for a set of knobs. Every transition at 0, and the neutral mood, give the bus as it was. */
export interface ParamValues { hp: number; cutoff: number; shelf: number; dry: number; wet: number; side: number; send: number; level: number }

const CLOSE_OCT: Record<string, number> = { 'filter-drop': 6, washout: 3, 'tape-stop': 7, 'crush-out': 3, 'space-out': 2 };
const HP_OCT: Record<string, number> = { riser: 5.5, 'space-out': 3 };
const SEND: Record<string, number> = { washout: 0.7, 'space-out': 0.8, 'reverse-swell': 0.9, riser: 0.3 };

export function paramsFor(k: Knobs): ParamValues {
  const t = clamp(k.transition), kind = k.kind ?? '';
  const b = clamp(k.brightness);
  const base = b < 0.5 ? 20000 * Math.pow(900 / 20000, (0.5 - b) / 0.5) : 20000;
  const g = clamp((k.grit - 0.2) / 0.8);
  const crush = kind === 'crush-out' ? t : 0;
  return {
    hp: 20 * 2 ** (t * (HP_OCT[kind] ?? 0)),
    cutoff: clamp(base * 2 ** (-t * (CLOSE_OCT[kind] ?? 0)), 60, 20000),
    shelf: clamp((b - 0.5) * 12, -6, 6) + (kind === 'riser' ? 4 * t : 0),
    dry: (1 - 0.35 * g) * (1 - 0.5 * crush),
    wet: 0.5 * g + 0.8 * crush,
    side: clamp(clamp(k.width) * 2 + (kind === 'space-out' ? 0.6 * t : 0), 0, 1.6),
    send: clamp(Math.max(0, (k.space - 0.3) / 0.7) * 0.6 + t * (SEND[kind] ?? 0)),
    level: kind === 'tape-stop' ? 1 - 0.95 * t : 1,
  };
}

/** A parameter on a 0..1-ish scale, so "no zipper" can be judged the same way for hertz and gains. */
export const normalised = (name: keyof ParamValues, v: number): number =>
  name === 'hp' || name === 'cutoff' ? Math.log2(Math.max(20, v) / 20) / 10 : name === 'shelf' ? v / 12 : v;

/** Beats to audio seconds, re-anchored on every bar line. */
export interface BeatClock { timeOf(beat: number): number; secPerBeat: number }

type Target = { name: keyof ParamValues; params: AudioParam[]; map?: (v: number) => number };

/** The stage: the nodes, the knob timeline and the renderer. */
export class MacroStage implements MacroSink {
  readonly timeline = new KnobTimeline();
  clock: BeatClock = { timeOf: (b) => b * 0.5, secPerBeat: 0.5 };
  /** Keep every segment (tests read the whole history); otherwise old ones are pruned. */
  history = false;
  private kind: string | null = null;
  private dirty = Infinity;
  private ctx: BaseAudioContext | null = null;
  private targets: Target[] = [];

  /** Make the nodes (once per context). Returns where Generate's bus goes in and comes out. */
  build(ctx: BaseAudioContext): { input: AudioNode; output: AudioNode } {
    this.ctx = ctx;
    const input = ctx.createGain();
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 20; hp.Q.value = 0.7;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 20000; lp.Q.value = 0.7;
    const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 6000;
    const dry = ctx.createGain();
    const wet = ctx.createGain(); wet.gain.value = 0;
    const sum = ctx.createGain();
    input.connect(hp).connect(lp).connect(shelf);
    shelf.connect(dry).connect(sum);
    const shaper = (ctx as AudioContext).createWaveShaper?.();
    if (shaper) {
      const n = 1024, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(4 * x) / Math.tanh(4); }
      shaper.curve = curve; shaper.oversample = '2x';
      shelf.connect(shaper).connect(wet).connect(sum);
    }
    // Width: mid/side by a 2x2 matrix (side 1 = as it was, 0 = mono). Mono input is upmixed first.
    const post = ctx.createGain();
    const same: AudioParam[] = [], cross: AudioParam[] = [];
    const split = (ctx as AudioContext).createChannelSplitter?.(2);
    if (split) {
      sum.channelCount = 2; sum.channelCountMode = 'explicit'; sum.channelInterpretation = 'speakers';
      const merge = ctx.createChannelMerger(2);
      const g = () => ctx.createGain();
      const sL = g(), sR = g(), cLR = g(), cRL = g();
      sum.connect(split);
      split.connect(sL, 0).connect(merge, 0, 0);
      split.connect(cRL, 1).connect(merge, 0, 0);
      split.connect(sR, 1).connect(merge, 0, 1);
      split.connect(cLR, 0).connect(merge, 0, 1);
      merge.connect(post);
      same.push(sL.gain, sR.gain); cross.push(cLR.gain, cRL.gain);
      for (const p of cross) p.value = 0;
    } else sum.connect(post);
    // Space: a send into a long, dark room.
    const send = ctx.createGain(); send.gain.value = 0;
    const room = ctx.createConvolver();
    room.buffer = impulse(ctx, 3.4);
    const roomTone = ctx.createBiquadFilter(); roomTone.type = 'lowpass'; roomTone.frequency.value = 5200;
    const level = ctx.createGain();
    post.connect(level);
    post.connect(send).connect(room).connect(roomTone).connect(level);
    this.targets = [
      { name: 'hp', params: [hp.frequency] }, { name: 'cutoff', params: [lp.frequency] }, { name: 'shelf', params: [shelf.gain] },
      { name: 'dry', params: [dry.gain] }, { name: 'wet', params: [wet.gain] },
      { name: 'side', params: same, map: (s) => (1 + s) / 2 }, { name: 'side', params: cross, map: (s) => (1 - s) / 2 },
      { name: 'send', params: [send.gain] }, { name: 'level', params: [level.gain] },
    ];
    this.render(0);
    return { input, output: level };
  }

  /** Test seam: drive any params (no nodes). */
  attach(ctx: BaseAudioContext, targets: Target[]): void { this.ctx = ctx; this.targets = targets; }

  /** The transition the following knob calls belong to. */
  setKind(kind: string | null): void { this.kind = kind; }

  setMacro(name: KnobName, value: number, atBeat: number): void {
    const t = this.clock.timeOf(atBeat);
    this.timeline.put(name, { t0: t, t1: t + DEZIP, to: value, shape: 'linear', kind: name === 'transition' ? this.kindAt(name, t) : null });
    this.dirty = Math.min(this.dirty, t);
  }

  rampMacro(name: KnobName, _from: number, to: number, startBeat: number, endBeat: number, s: CurveShape): void {
    const t0 = this.clock.timeOf(startBeat), t1 = this.clock.timeOf(endBeat);
    this.timeline.put(name, { t0, t1: Math.max(t1, t0 + DEZIP), to, shape: s, kind: name === 'transition' ? this.kind : null });
    this.dirty = Math.min(this.dirty, t0);
  }

  /** The transition knob's kind for a release (a snap or return belongs to the transition before it). */
  private kindAt(name: KnobName, t: number): string | null { return name === 'transition' ? (this.timeline.kindAt(t) ?? this.kind) : null; }

  /** Bring the transition knob to 0 by `by` (seconds), from no earlier than `from`, in the transition it is playing. */
  releaseTransition(from: number, by: number): void {
    if (this.timeline.valueAt('transition', by) < 1e-4 && this.timeline.valueAt('transition', from) < 1e-4 && !this.timeline.list('transition').some((s) => s.t1 > by && s.to > 1e-4)) return;
    const t0 = Math.min(from, by - DEZIP);
    this.timeline.put('transition', { t0, t1: by, to: 0, shape: 'linear', kind: this.timeline.kindAt(t0) });
    this.dirty = Math.min(this.dirty, t0);
  }

  /** Mark the knobs changed from t (after direct timeline edits). */
  touch(t: number): void { this.dirty = Math.min(this.dirty, t); }

  /** Write the knobs to the nodes from the earliest change on. */
  commit(): void { if (this.dirty < Infinity) this.render(this.dirty); this.dirty = Infinity; }

  /** Knob values now (the panel). */
  now(): Knobs { return this.timeline.knobsAt(this.ctx?.currentTime ?? 0); }

  private render(from: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.targets.length) return;
    const t0 = Math.max(from, ctx.currentTime);
    const t1 = Math.max(t0, this.timeline.end());
    const step = Math.max(0.02, this.clock.secPerBeat / 4);
    const times = new Set<number>([t0]);
    for (let t = t0 + step; t < t1; t += step) times.add(t);
    for (const e of this.timeline.edges(t0, t1)) times.add(e);
    if (t1 > t0) times.add(t1);
    const ts = [...times].sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1]! > 1e-6);
    const values = ts.map((t) => paramsFor(this.timeline.knobsAt(t)));
    for (const tg of this.targets) {
      for (const p of tg.params) {
        const v = (i: number) => { const x = values[i]![tg.name]; return tg.map ? tg.map(x) : x; };
        const anyP = p as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
        if (typeof anyP.cancelAndHoldAtTime === 'function') anyP.cancelAndHoldAtTime(ts[0]!);
        else { p.cancelScheduledValues(ts[0]!); p.setValueAtTime(v(0), ts[0]!); }
        for (let i = 1; i < ts.length; i++) p.linearRampToValueAtTime(v(i), ts[i]!);
      }
    }
    if (!this.history) this.timeline.prune(ctx.currentTime - 1);
  }
}

function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const n = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  let s = 0x2468ace;
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = ((s / 2 ** 32) * 2 - 1) * Math.pow(1 - i / n, 3) * 0.35; }
  }
  return buf;
}
