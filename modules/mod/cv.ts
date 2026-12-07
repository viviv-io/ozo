// cevec (code: cv), ozo's CV engine: the modular foundation every source and target shares. Plain TypeScript; the Web
// Audio side (audio-rate cables into AudioParams) is node.ts.
//
// The port model. A signal on a cable is a plain number (or a Web Audio sample stream at audio rate):
//   cv       modulation. Bipolar -1..1 (or unipolar 0..1, as the port says). On a target, 1 moves it its full range.
//   gate     0 or 1; above GATE_HIGH (0.3) counts as high.
//   trigger  a gate read for its rising edge only (a short pulse; TRIGGER_MS long when we make one).
//   pitch    octaves, 1V/oct style: 1.0 = one octave up from the base note, 0 = the base note.
//   audio    -1..1 audio.
// Each port also has a rate: control (read once per tick, up to a few hundred times a second) or audio (sample-accurate
// Web Audio). These are the same signals as the Playground's existing ports (synths/wasm-dsp/ports.ts: pitch, gate,
// mod, audio): `toPortSignal` and `fromPortSpec` convert, so every Patchable engine is already a cevec port.
//
// Patching: a cable takes one source to one target through an attenuverter (amount -1..1, so it can scale and invert)
// and an offset. Cables into the same target add up. Safety: the target's limits are hard (never past min or max);
// a `level` target (a gain, a send) is never pushed above its own knob, only down from it; switching a cable on, or
// connecting one, fades its amount in (FADE_S), and off or removing fades it out, so nothing jumps.
//
// Hardware: `toVolts` and `dcSample` turn a port's value into volts and into a sample for a DC-coupled interface output
// (±5 V CV, 0/5 V gates, 1 V per octave), so a later hardware CV out is one more target.
import type { PortSignal, PortSpec } from '../synths/wasm-dsp/ports';

export type CvKind = 'cv' | 'gate' | 'trigger' | 'pitch' | 'audio';
export type CvRate = 'control' | 'audio';

export interface CvPort {
  id: string;
  label: string;
  dir: 'in' | 'out';
  kind: CvKind;
  rate: CvRate;
  /** cv only: the range a source puts out (default bipolar). */
  range?: 'bipolar' | 'unipolar';
  /** One voice per channel (a poly cable). */
  poly?: boolean;
  /** The param an input moves. */
  param?: string;
}

export const GATE_HIGH = 0.3;
export const TRIGGER_MS = 2;
/** Default fade when a cable is switched on or off, in seconds. */
export const FADE_S = 0.3;

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

// ---------------------------------------------------------------------------------------------------------------
// Ports

export type Verdict = { ok: true } | { ok: false; reason: string };

/** May `from` (an output) feed `to` (an input)? Returns why not, in plain words. */
export function canPatch(from: CvPort, to: CvPort): Verdict {
  if (from.dir !== 'out') return { ok: false, reason: `${from.label} is an input, not an output` };
  if (to.dir !== 'in') return { ok: false, reason: `${to.label} is an output, not an input` };
  if (to.kind === 'audio' && from.kind !== 'audio') return { ok: false, reason: `${to.label} takes audio; ${from.label} is ${from.kind}` };
  if (from.kind === 'audio' && to.rate !== 'audio') return { ok: false, reason: `${from.label} is audio and ${to.label} only reads at control rate` };
  if ((to.kind === 'gate' || to.kind === 'trigger') && from.kind === 'pitch') return { ok: false, reason: `pitch into a ${to.kind} would fire on any note` };
  return { ok: true };
}

/** cevec kind -> the Playground's port signal. */
export function toPortSignal(kind: CvKind): PortSignal {
  return kind === 'cv' ? 'mod' : kind === 'trigger' ? 'gate' : kind;
}
/** A Playground PortSpec as a cevec port (its mod ports are bipolar CV; engine ports run at audio rate). */
export function fromPortSpec(p: PortSpec): CvPort {
  const kind: CvKind = p.signal === 'mod' ? 'cv' : p.signal;
  return { id: p.id, label: p.label, dir: p.dir, kind, rate: 'audio', poly: p.poly, param: p.param, ...(kind === 'cv' ? { range: 'bipolar' as const } : {}) };
}
/** A cevec port as a Playground PortSpec. */
export function toPortSpec(p: CvPort): PortSpec {
  return { id: p.id, label: p.label, dir: p.dir, signal: toPortSignal(p.kind), poly: p.poly, param: p.param };
}

/** Gate reading: high above GATE_HIGH. */
export const gateHigh = (v: number): boolean => v > GATE_HIGH;

/** Rising-edge detector for gate and trigger inputs. */
export class EdgeDetector {
  private last = false;
  /** True once per rising edge. */
  rise(v: number): boolean { const h = gateHigh(v); const r = h && !this.last; this.last = h; return r; }
  /** True once per falling edge (call after rise in the same tick only if you need both: use `edge`). */
  edge(v: number): 'rise' | 'fall' | null { const h = gateHigh(v); const e = h && !this.last ? 'rise' : !h && this.last ? 'fall' : null; this.last = h; return e; }
}

// ---------------------------------------------------------------------------------------------------------------
// Attenuverters and targets

/** An attenuverter: scale and invert (amount -1..1), then shift (offset -1..1). */
export function attenuvert(x: number, amount: number, offset = 0): number {
  return (Number.isFinite(x) ? x : 0) * clamp(amount, -1, 1) + clamp(offset, -1, 1);
}

/** How a source's range is read on a cable: as it comes, or folded to bipolar or unipolar. */
export type CablePolarity = 'as-is' | 'bipolar' | 'unipolar';
export function repolar(x: number, from: 'bipolar' | 'unipolar', to: CablePolarity): number {
  if (to === 'as-is' || to === from) return x;
  return to === 'unipolar' ? (x + 1) / 2 : x * 2 - 1;
}

/** Something a cable can move: a named param anywhere (a nobon knob, a bus level, an effect param). */
export interface ModTarget {
  id: string;
  label: string;
  min: number;
  max: number;
  /** The knob's own value (what modulation is added to). */
  base(): number;
  /** Write the modulated value (already safe). Called only when it changes. */
  set(v: number): void;
  /** A level (gain, send): modulation never takes it above its own knob. */
  level?: boolean;
  /** Log params move by octaves: modulation adds in log space. */
  log?: boolean;
}

const toU = (t: Pick<ModTarget, 'min' | 'max' | 'log'>, v: number) => {
  if (t.log && t.min > 0) return Math.log(clamp(v, t.min, t.max) / t.min) / Math.log(t.max / t.min);
  return (clamp(v, t.min, t.max) - t.min) / (t.max - t.min || 1);
};
const fromU = (t: Pick<ModTarget, 'min' | 'max' | 'log'>, u: number) => {
  const x = clamp(u, 0, 1);
  return t.log && t.min > 0 ? t.min * (t.max / t.min) ** x : t.min + x * (t.max - t.min);
};

/**
 * The safe modulated value: `mod` (the summed cables, in target ranges: 1 = the whole range) added to the base in
 * control space, clamped to min..max; a level never above its base.
 */
export function modulate(t: Pick<ModTarget, 'min' | 'max' | 'log' | 'level'>, base: number, mod: number): number {
  const b = clamp(base, t.min, t.max);
  let v = fromU(t, toU(t, b) + (Number.isFinite(mod) ? mod : 0));
  if (t.level) v = Math.min(v, b);
  return clamp(v, t.min, t.max);
}

/**
 * For an audio-rate cable into an AudioParam: the gain and shift so `base + shift + gain * x` stays inside min..max
 * for every x the source can give (bipolar -1..1 or unipolar 0..1). Depth is cut, never the limits. A level target
 * only goes down from the base.
 */
export function audioSpan(o: { base: number; min: number; max: number; amount: number; range: 'bipolar' | 'unipolar'; level?: boolean }): { gain: number; shift: number } {
  const base = clamp(o.base, o.min, o.max);
  const a = clamp(o.amount, -1, 1) * (o.max - o.min);
  if (o.level) {
    // Only down: x in 0..1 (bipolar sources folded by the caller's shift) times a negative gain no deeper than base-min.
    const g = -Math.min(Math.abs(a), base - o.min);
    return o.range === 'bipolar' ? { gain: g / 2, shift: g / 2 } : { gain: g, shift: 0 };
  }
  if (o.range === 'bipolar') {
    const room = Math.min(base - o.min, o.max - base);
    const g = Math.sign(a) * Math.min(Math.abs(a), room);
    return { gain: g, shift: 0 };
  }
  // Unipolar: x in 0..1 moves from base towards one end.
  const room = a >= 0 ? o.max - base : base - o.min;
  return { gain: Math.sign(a) * Math.min(Math.abs(a), room), shift: 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Fades

/** A linear 0..1 fade that moves toward its goal at 1/`seconds` per second. */
export class Fade {
  value: number;
  goal: number;
  constructor(start = 0, goal = start, public seconds = FADE_S) { this.value = start; this.goal = goal; }
  to(goal: number, seconds = this.seconds): void { this.goal = clamp(goal, 0, 1); this.seconds = Math.max(0, seconds); }
  step(dt: number): number {
    if (this.value === this.goal) return this.value;
    if (this.seconds <= 0 || !(dt >= 0)) { this.value = this.goal; return this.value; }
    const d = dt / this.seconds;
    this.value = this.value < this.goal ? Math.min(this.goal, this.value + d) : Math.max(this.goal, this.value - d);
    return this.value;
  }
  get settled(): boolean { return this.value === this.goal; }
}

// ---------------------------------------------------------------------------------------------------------------
// The patch bay

/** A control-rate source: a port and a reading. */
export interface CvSource {
  id: string;
  label: string;
  port: CvPort;
  /** The value now (seconds since the bay started, if it helps). */
  read(now: number): number;
}

export interface Cable {
  id: string;
  from: string;
  to: string;
  /** Attenuverter, -1..1 (negative inverts). */
  amount: number;
  offset: number;
  polarity: CablePolarity;
  on: boolean;
}

export interface CableJson { version: 1; cables: Cable[] }

export class PatchBay {
  private sources = new Map<string, CvSource>();
  private targets = new Map<string, ModTarget>();
  private cables = new Map<string, Cable>();
  private fades = new Map<string, Fade>();
  private last = new Map<string, number>();
  private dropping = new Set<string>();
  private n = 0;
  private t = 0;

  addSource(s: CvSource): () => void { this.sources.set(s.id, s); return () => this.sources.delete(s.id); }
  addTarget(t: ModTarget): () => void { this.targets.set(t.id, t); return () => { this.targets.delete(t.id); this.last.delete(t.id); }; }
  source(id: string): CvSource | undefined { return this.sources.get(id); }
  target(id: string): ModTarget | undefined { return this.targets.get(id); }
  get sourceList(): CvSource[] { return [...this.sources.values()]; }
  get targetList(): ModTarget[] { return [...this.targets.values()]; }
  get cableList(): Cable[] { return [...this.cables.values()]; }

  /** Patch a source to a target. The amount fades in. Throws with a plain reason when it can't. */
  connect(from: string, to: string, o: Partial<Pick<Cable, 'amount' | 'offset' | 'polarity' | 'on' | 'id'>> = {}, fade = FADE_S): Cable {
    const s = this.sources.get(from);
    if (!s) throw new Error(`cevec: no source ${from}`);
    if (!this.targets.has(to)) throw new Error(`cevec: no target ${to}`);
    const v = canPatch(s.port, { id: to, label: to, dir: 'in', kind: 'cv', rate: 'control' });
    if (!v.ok) throw new Error(`cevec: ${v.reason}`);
    const id = o.id ?? `c${++this.n}`;
    const c: Cable = { id, from, to, amount: clamp(o.amount ?? 0.5, -1, 1), offset: clamp(o.offset ?? 0, -1, 1), polarity: o.polarity ?? 'as-is', on: o.on ?? true };
    this.cables.set(id, c);
    this.fades.set(id, new Fade(0, c.on ? 1 : 0, fade));
    return c;
  }
  set(id: string, p: Partial<Pick<Cable, 'amount' | 'offset' | 'polarity'>>): void {
    const c = this.cables.get(id);
    if (!c) return;
    if (p.amount !== undefined) c.amount = clamp(p.amount, -1, 1);
    if (p.offset !== undefined) c.offset = clamp(p.offset, -1, 1);
    if (p.polarity) c.polarity = p.polarity;
  }
  /** On fades in, off fades out (the cable stays). */
  setOn(id: string, on: boolean, fade = FADE_S): void { const c = this.cables.get(id); if (!c) return; c.on = on; this.fades.get(id)?.to(on ? 1 : 0, fade); }
  /** Fade out, then remove (on a later tick). */
  disconnect(id: string, fade = FADE_S): void { const c = this.cables.get(id); if (!c) return; c.on = false; this.fades.get(id)?.to(0, fade); this.dropping.add(id); }

  /** The summed modulation into a target now (target ranges), before limits. */
  private sums(now: number): Map<string, number> {
    const out = new Map<string, number>();
    for (const c of this.cables.values()) {
      const f = this.fades.get(c.id)!.value;
      if (f <= 0) continue;
      const s = this.sources.get(c.from);
      if (!s || !this.targets.has(c.to)) continue;
      let x = s.read(now);
      if (s.port.kind === 'gate' || s.port.kind === 'trigger') x = gateHigh(x) ? 1 : 0;
      x = repolar(x, s.port.kind === 'gate' || s.port.kind === 'trigger' || s.port.range === 'unipolar' ? 'unipolar' : 'bipolar', c.polarity);
      out.set(c.to, (out.get(c.to) ?? 0) + attenuvert(x, c.amount, c.offset) * f);
    }
    return out;
  }

  /**
   * Move on `dt` seconds: step the fades, read the sources, write every target whose value changed. A target with no
   * live cable gets its base back once. Returns the value written per target (for meters).
   */
  tick(dt: number): Map<string, number> {
    this.t += Math.max(0, dt);
    for (const f of this.fades.values()) f.step(dt);
    for (const id of [...this.dropping]) if (this.fades.get(id)!.settled && this.fades.get(id)!.value === 0) { this.cables.delete(id); this.fades.delete(id); this.dropping.delete(id); }
    const sums = this.sums(this.t);
    const written = new Map<string, number>();
    for (const [id, t] of this.targets) {
      const live = sums.has(id);
      if (!live && !this.last.has(id)) continue;
      const v = live ? modulate(t, t.base(), sums.get(id)!) : clamp(t.base(), t.min, t.max);
      if (this.last.get(id) !== v) t.set(v);
      if (live) this.last.set(id, v); else this.last.delete(id);
      written.set(id, v);
    }
    return written;
  }

  /** The reach of a target's live cables now: [lo, hi] in its own units (for a ModMeter band). */
  reach(id: string): [number, number] | null {
    const t = this.targets.get(id);
    if (!t) return null;
    let span = 0, shift = 0;
    for (const c of this.cables.values()) {
      if (c.to !== id || !c.on) continue;
      const s = this.sources.get(c.from);
      if (!s) continue;
      const uni = s.port.kind !== 'cv' || s.port.range === 'unipolar';
      const lo = attenuvert(uni && c.polarity !== 'bipolar' ? 0 : -1, c.amount, c.offset), hi = attenuvert(1, c.amount, c.offset);
      span += Math.abs(hi - lo) / 2; shift += (hi + lo) / 2;
    }
    if (span === 0 && shift === 0) return null;
    const b = t.base();
    return [modulate(t, b, shift - span), modulate(t, b, shift + span)];
  }

  toJSON(): CableJson { return { version: 1, cables: this.cableList.filter((c) => !this.dropping.has(c.id)).map((c) => ({ ...c })) }; }
  /** Load cables; ones whose source or target isn't here yet are kept back and skipped, never thrown. */
  load(j: CableJson): string[] {
    const skipped: string[] = [];
    if (j?.version !== 1 || !Array.isArray(j.cables)) return skipped;
    for (const c of j.cables) { try { this.connect(c.from, c.to, c); } catch { skipped.push(c.id); } }
    return skipped;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Hardware (a DC-coupled interface output, later)

/** Volts per unit: CV ±5 V, gates and triggers 0/5 V, pitch 1 V per octave. */
export const VOLTS: Record<Exclude<CvKind, 'audio'>, number> = { cv: 5, gate: 5, trigger: 5, pitch: 1 };

export function toVolts(kind: CvKind, v: number): number {
  if (kind === 'audio') return clamp(v, -1, 1);
  if (kind === 'gate' || kind === 'trigger') return gateHigh(v) ? VOLTS.gate : 0;
  return v * VOLTS[kind];
}
/**
 * The sample a DC-coupled output needs for `volts`, given the interface's full scale (the volts a sample of 1.0 makes,
 * often 10 V on Eurorack-level interfaces). Clamped to -1..1, so a patch can never ask the hardware for more.
 */
export function dcSample(volts: number, fullScale = 10): number {
  return clamp(volts / Math.max(1e-6, fullScale), -1, 1);
}
