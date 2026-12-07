// nobon (code: the macro tool): one knob that moves many effect params at once. Pure TS like the rack, so it runs
// inside the FX worklet (beat-accurate) and in tests.
//
// - A Macro is a list of Mappings. Each maps the macro's 0..1 onto one slot param, from a start value to an end value,
//   along a curve. Log params (cutoff, rate) move along their log curve, so a sweep sounds even. `$mix` is the slot's
//   wet/dry.
// - Where several macros move the same param, their moves add up (in the param's 0..1 control space) and are clamped.
// - A macro's value at a beat: a held pad wins; else a running ramp; else its knob value plus any modulation
//   (loop, bounce, random), clamped to 0..1.
// - Transitions are macros with a length in bars, a curve and a release (snap back on the downbeat, return over a bar,
//   or hold). Their ids, curves and lengths come from modules/moods (moods.json), so "riser" means the same thing in
//   Generate, the stream commands, Live's transition racks and here.
// - Click-free: every param this sets is smoothed inside its effect (20 ms), and the worklet ticks this every 32
//   samples, so even a snap is a 20 ms glide.
import { BEATS_PER_BAR, type CurveShape as MoodShape, TRANSITIONS, nextLine, shape as moodShape } from '../moods/model';
import moodsData from '../moods/moods.json';
import type { EffectDef } from './core';
import type { RackState, SlotState } from './rack';
import { fit, fromUnit, toUnit } from '../synths/engine/types';
import { Fade } from '../mod/cv';
import { type LfoSpec, LfoVoice, shapeOut } from '../mod/lfo';

/** Curve shapes: the moods module's five, plus ease-out, step, bell and a drawn curve (points evenly over 0..1). */
export type CurveShape = MoodShape | 'ease-out' | 'step' | 'bell' | { points: number[] };
export const CURVE_NAMES = ['linear', 'exp', 'log', 'scurve', 'late', 'ease-out', 'step', 'bell'] as const;

export function curve(s: CurveShape, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  if (typeof s === 'object') {
    const p = s.points;
    if (p.length === 0) return x;
    if (p.length === 1) return p[0]!;
    const f = x * (p.length - 1), i = Math.min(p.length - 2, Math.floor(f));
    return p[i]! + (p[i + 1]! - p[i]!) * (f - i);
  }
  switch (s) {
    case 'ease-out': return 1 - (1 - x) * (1 - x);
    case 'step': return x > 0 ? 1 : 0;
    case 'bell': return Math.sin(Math.PI * x) ** 2;
    default: return moodShape(s, x);
  }
}

export interface Mapping {
  slot: string;
  /** A param id of that slot's effect, or '$mix' for its wet/dry. */
  param: string;
  /** Param values (in the param's own units) at macro 0 and macro 1. */
  from: number;
  to: number;
  curve?: CurveShape;
}

export interface MacroDef {
  id: string;
  label: string;
  mappings: Mapping[];
  /** Knob position when nothing moves it (0 for transitions, 0.5 for a centred mood like brightness). */
  rest?: number;
}

export type Release = 'snap' | 'return' | 'hold';
export interface TransitionDef { id: string; name: string; line: string; macro: string; bars: number; shape: CurveShape; release: Release; from?: number; to?: number }

export type ModMode = 'off' | 'loop' | 'bounce' | 'random';
export interface Modulation { mode: ModMode; /** Length of one cycle in beats. */ beats: number; depth: number; seed?: number }

/** What nobon drives: an FxRack (or the worklet's) plus a way to read a slot's effect schema. */
export interface MacroTarget {
  setParam(slot: string, id: string, value: number): void;
  setMix(slot: string, mix: number): void;
  defOf(slot: string): EffectDef | undefined;
}

interface Ramp { from: number; to: number; start: number; end: number; shape: CurveShape; then?: Release }

/** One LFO on a nobon knob (cosoc, modules/mod/lfo.ts). Depth is in knob range: depth 1 bipolar swings it ±1. */
export interface NobonLfo { id: string; on: boolean; spec: Partial<LfoSpec> }
/** What modulation does to a knob now, for its meter: the knob, the band it can reach, each LFO's phase. */
export interface NobonMod { base: number; span: [number, number]; phases: Record<string, number>; lfos: number }
/** Seconds an LFO's depth fades in when switched on (and out when switched off or removed): never a jump. */
export const NOBON_LFO_FADE = 0.4;
/** Most LFOs on one knob. */
export const NOBON_MAX_LFOS = 4;

interface LfoRun { def: NobonLfo; voice: LfoVoice; fade: Fade; gone: boolean }

export interface NobonState {
  version: 1;
  macros: MacroDef[];
  values: Record<string, number>;
  mods: Record<string, Modulation>;
  /** LFOs per macro (added later; optional, so older states load as they were). */
  lfos?: Record<string, NobonLfo[]>;
}

export class Nobon {
  private macros = new Map<string, MacroDef>();
  private base = new Map<string, number>();
  private ramps = new Map<string, Ramp[]>();
  private holds = new Map<string, number>();
  private mods = new Map<string, Modulation>();
  private last = new Map<string, number>();
  private current = new Map<string, number>();
  private lfoRuns = new Map<string, LfoRun[]>();
  private cvIn = new Map<string, number>();
  private lastBeat: number | null = null;
  /** Snap-back length of a released pad, in beats. */
  releaseBeats = 0.25;
  /** Tempo, so LFOs in Hz run in seconds while the clock runs in beats. Hosts set it with the clock. */
  bpm = 120;

  constructor(private readonly target: MacroTarget, macros: readonly MacroDef[] = []) {
    for (const m of macros) this.define(m);
  }

  define(m: MacroDef): void {
    this.macros.set(m.id, m);
    if (!this.base.has(m.id)) this.base.set(m.id, m.rest ?? 0);
  }
  get ids(): string[] { return [...this.macros.keys()]; }
  def(id: string): MacroDef | undefined { return this.macros.get(id); }

  /** The knob. Cancels ramps (a hand on the knob wins over automation). */
  set(id: string, v: number): void { this.need(id); this.ramps.delete(id); this.base.set(id, clamp01(v)); }

  /** A ramp between two beats. Queued after any ramp it does not overlap; replaces those it does. */
  ramp(id: string, from: number, to: number, startBeat: number, endBeat: number, shape: CurveShape = 'linear', then?: Release): void {
    this.need(id);
    const list = (this.ramps.get(id) ?? []).filter((r) => r.end <= startBeat);
    list.push({ from: clamp01(from), to: clamp01(to), start: startBeat, end: Math.max(startBeat + 1e-6, endBeat), shape, then });
    this.ramps.set(id, list);
  }

  /** A pad: hold the macro at `v` (default full) until release. Retrigger LFOs on it restart. */
  hold(id: string, v = 1): void { this.need(id); this.holds.set(id, clamp01(v)); this.retrigger(id); }
  /** Pad up: glide back to where the knob (or ramp) is over `releaseBeats` from `beat`. */
  release(id: string, beat: number): void {
    const held = this.holds.get(id);
    if (held === undefined) return;
    this.holds.delete(id);
    const back = this.raw(id, beat + this.releaseBeats, false);
    this.ramp(id, held, back, beat, beat + this.releaseBeats, 'scurve');
  }

  modulate(id: string, mod: Modulation | null): void {
    this.need(id);
    if (!mod || mod.mode === 'off') this.mods.delete(id); else this.mods.set(id, { ...mod, beats: Math.max(0.0625, mod.beats), depth: clamp01(mod.depth) });
  }

  /** Start a transition on a bar line at or after `beat` (quantize in bars; 0 = now). Returns its start and end beat. */
  launch(t: TransitionDef, beat: number, opts: { bars?: number; quantize?: number } = {}): { start: number; end: number } {
    const start = opts.quantize ? nextLine(beat, opts.quantize) : beat;
    const end = start + (opts.bars ?? t.bars) * BEATS_PER_BAR;
    const from = t.from ?? 0, to = t.to ?? 1;
    this.ramp(t.macro, from, to, start, end, t.shape, t.release);
    this.retrigger(t.macro);
    return { start, end };
  }

  /**
   * The LFOs on a knob (cosoc). Replaces the list: kept ids carry on with no jump, new or switched-on ones fade their
   * depth in over NOBON_LFO_FADE, switched-off or removed ones fade out. At most NOBON_MAX_LFOS.
   */
  setLfos(id: string, list: readonly NobonLfo[]): void {
    this.need(id);
    const runs = this.lfoRuns.get(id) ?? [];
    const next = list.slice(0, NOBON_MAX_LFOS);
    for (const r of runs) if (!next.some((d) => d.id === r.def.id)) { r.gone = true; r.fade.to(0, NOBON_LFO_FADE); }
    for (const d of next) {
      const r = runs.find((x) => x.def.id === d.id && !x.gone);
      if (r) {
        r.voice.set(d.spec);
        if (d.on !== r.def.on) { r.fade.to(d.on ? 1 : 0, NOBON_LFO_FADE); if (d.on) r.voice.age = 0; }
        r.def = { id: d.id, on: d.on, spec: { ...d.spec } };
      } else {
        const voice = new LfoVoice(d.spec);
        voice.setTempo(this.bpm);
        runs.push({ def: { id: d.id, on: d.on, spec: { ...d.spec } }, voice, fade: new Fade(0, d.on ? 1 : 0, NOBON_LFO_FADE), gone: false });
      }
    }
    this.lfoRuns.set(id, runs);
  }
  lfos(id: string): NobonLfo[] { return (this.lfoRuns.get(id) ?? []).filter((r) => !r.gone).map((r) => ({ ...r.def, spec: { ...r.def.spec } })); }

  /** An external CV into a knob (cevec cables), -1..1 added like an LFO; NaN unplugs it. */
  cv(id: string, v: number): void {
    this.need(id);
    if (Number.isNaN(v)) this.cvIn.delete(id); else this.cvIn.set(id, Math.min(1, Math.max(-1, Number.isFinite(v) ? v : 0)));
  }

  /** What modulation does to each knob that has some (LFOs or CV), for meters. */
  modulation(): Record<string, NobonMod> {
    const out: Record<string, NobonMod> = {};
    for (const id of this.macros.keys()) {
      const runs = (this.lfoRuns.get(id) ?? []).filter((r) => r.fade.goal > 0 || r.fade.value > 0);
      const cv = this.cvIn.get(id);
      if (!runs.length && cv === undefined) continue;
      const base = this.base.get(id) ?? 0;
      let lo = cv ?? 0, hi = cv ?? 0;
      const phases: Record<string, number> = {};
      for (const r of runs) {
        const a = shapeOut(r.voice.spec, -1), b = shapeOut(r.voice.spec, 1);
        lo += Math.min(a, b) * r.fade.goal; hi += Math.max(a, b) * r.fade.goal;
        phases[r.def.id] = r.voice.phase;
      }
      out[id] = { base, span: [clamp01(base + lo), clamp01(base + hi)], phases, lfos: runs.filter((r) => r.fade.goal > 0).length };
    }
    return out;
  }

  private retrigger(id: string): void { for (const r of this.lfoRuns.get(id) ?? []) if (r.voice.spec.retrigger) r.voice.trigger(); }

  /** Move every LFO on to `beat` (seconds from the tempo; synced free-running ones lock to the bar grid). */
  private stepLfos(beat: number): void {
    const prev = this.lastBeat;
    this.lastBeat = beat;
    const dt = prev === null || !(beat > prev) ? 0 : Math.min(0.5, ((beat - prev) * 60) / Math.max(1, this.bpm));
    for (const [id, runs] of this.lfoRuns) {
      for (const r of runs) {
        r.voice.setTempo(this.bpm);
        if (r.voice.spec.sync && !r.voice.spec.retrigger) r.voice.lock(beat, dt); else r.voice.advance(dt);
        r.fade.step(dt);
      }
      const keep = runs.filter((r) => !(r.gone && r.fade.value === 0));
      if (keep.length !== runs.length) this.lfoRuns.set(id, keep);
    }
  }

  /** Every macro's value now; applies changed mappings to the target. Call every block (the worklet: every 32 frames). */
  tick(beat: number): void {
    this.stepLfos(beat);
    for (const id of this.macros.keys()) this.current.set(id, this.raw(id, beat, true));
    // Sum each param's moves in control space.
    const sums = new Map<string, { slot: string; param: string; unit: number; def?: EffectDef }>();
    for (const [id, m] of this.macros) {
      const v = this.current.get(id)!;
      for (const map of m.mappings) {
        const key = `${map.slot}\u0000${map.param}`;
        const def = this.target.defOf(map.slot);
        const spec = map.param === '$mix' ? null : def?.params.find((p) => p.id === map.param);
        if (map.param !== '$mix' && !spec) continue;
        const u0 = spec ? toUnit(spec, map.from) : clamp01(map.from);
        const u1 = spec ? toUnit(spec, map.to) : clamp01(map.to);
        const k = curve(map.curve ?? 'linear', v);
        const e = sums.get(key);
        if (e) e.unit += (u1 - u0) * k;
        else sums.set(key, { slot: map.slot, param: map.param, unit: u0 + (u1 - u0) * k, def });
      }
    }
    for (const [key, e] of sums) {
      const u = clamp01(e.unit);
      let value: number;
      if (e.param === '$mix') value = u;
      else {
        const spec = e.def!.params.find((p) => p.id === e.param)!;
        value = fit(spec, fromUnit(spec, u));
      }
      if (this.last.get(key) === value) continue;
      this.last.set(key, value);
      if (e.param === '$mix') this.target.setMix(e.slot, value); else this.target.setParam(e.slot, e.param, value);
    }
  }

  /** A macro's value at the last tick (for meters and the UI). */
  value(id: string): number { return this.current.get(id) ?? this.base.get(id) ?? 0; }
  values(): Record<string, number> { return Object.fromEntries(this.ids.map((id) => [id, this.value(id)])); }
  /** True while a ramp is running or queued for this macro. */
  moving(id: string): boolean { return (this.ramps.get(id)?.length ?? 0) > 0; }

  /** Everything back to rest, cancelling ramps, holds and modulation (the panic button). LFOs fade off, kept. */
  reset(): void {
    this.ramps.clear(); this.holds.clear(); this.mods.clear(); this.cvIn.clear();
    for (const runs of this.lfoRuns.values()) for (const r of runs) { r.def = { ...r.def, on: false }; r.fade.to(0, NOBON_LFO_FADE); }
    for (const [id, m] of this.macros) this.base.set(id, m.rest ?? 0);
  }

  state(): NobonState {
    const lfos: Record<string, NobonLfo[]> = {};
    for (const id of this.lfoRuns.keys()) { const l = this.lfos(id); if (l.length) lfos[id] = l; }
    return { version: 1, macros: [...this.macros.values()], values: Object.fromEntries(this.base), mods: Object.fromEntries(this.mods), ...(Object.keys(lfos).length ? { lfos } : {}) };
  }
  load(s: NobonState): void {
    if (s.version !== 1) throw new Error('nobon: not a version 1 state');
    this.macros.clear(); this.base.clear(); this.reset(); this.last.clear(); this.lfoRuns.clear();
    for (const m of s.macros) this.define(m);
    for (const [id, v] of Object.entries(s.values ?? {})) if (this.macros.has(id)) this.base.set(id, clamp01(v));
    for (const [id, m] of Object.entries(s.mods ?? {})) if (this.macros.has(id)) this.modulate(id, m);
    for (const [id, l] of Object.entries(s.lfos ?? {})) if (this.macros.has(id) && Array.isArray(l)) this.setLfos(id, l);
  }

  private raw(id: string, beat: number, fold: boolean): number {
    const held = this.holds.get(id);
    if (held !== undefined) return held;
    const list = this.ramps.get(id);
    if (list?.length) {
      // Fold finished ramps into the knob (their release decides where it lands).
      while (fold && list.length && list[0]!.end <= beat) {
        const r = list.shift()!;
        if (r.then === 'snap') this.base.set(id, this.macros.get(id)?.rest ?? 0);
        else if (r.then === 'return') { this.base.set(id, r.to); list.unshift({ from: r.to, to: this.macros.get(id)?.rest ?? 0, start: r.end, end: r.end + BEATS_PER_BAR, shape: 'scurve' }); if (list[0]!.end <= beat) continue; break; }
        else this.base.set(id, r.to);
      }
      const r = list.find((x) => x.start <= beat && beat < x.end);
      if (r) return r.from + (r.to - r.from) * curve(r.shape, (beat - r.start) / (r.end - r.start));
      if (!fold) { const done = [...list].reverse().find((x) => x.end <= beat); if (done) return done.then === 'snap' ? (this.macros.get(id)?.rest ?? 0) : done.to; }
    }
    return clamp01((this.base.get(id) ?? 0) + this.modAt(id, beat));
  }

  private modAt(id: string, beat: number): number {
    let lfo = this.cvIn.get(id) ?? 0;
    for (const r of this.lfoRuns.get(id) ?? []) if (r.fade.value > 0) lfo += r.voice.value() * r.fade.value;
    return lfo + this.loopMod(id, beat);
  }

  private loopMod(id: string, beat: number): number {
    const m = this.mods.get(id);
    if (!m) return 0;
    const ph = beat / m.beats;
    const frac = ph - Math.floor(ph);
    switch (m.mode) {
      case 'loop': return m.depth * frac;
      case 'bounce': return m.depth * (1 - Math.abs(2 * frac - 1));
      case 'random': {
        // Smooth random: a new seeded target each cycle, eased between (no steps).
        const n = Math.floor(ph), a = hash(n, m.seed ?? 1), b = hash(n + 1, m.seed ?? 1);
        return m.depth * (a + (b - a) * frac * frac * (3 - 2 * frac));
      }
      default: return 0;
    }
  }

  private need(id: string): void { if (!this.macros.has(id)) throw new Error(`nobon: no macro ${id}`); }
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
function hash(n: number, seed: number): number {
  let x = (n * 374761393 + seed * 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------------------------------------------
// The stage: one rack with every slot the built-in macros need, all at rest (mix 0, so they cost nothing).

/** Option index by label, so presets survive option lists being reordered. */
export function opt(def: EffectDef | undefined, param: string, label: string): number {
  const i = def?.params.find((p) => p.id === param)?.options?.indexOf(label) ?? -1;
  if (i < 0) throw new Error(`nobon: ${def?.type}.${param} has no option ${label}`);
  return i;
}

/** The stage rack's slots. `lookup` resolves effect types (effects/index.ts effectByType). */
export function stageRack(lookup: (type: string) => EffectDef | undefined): RackState {
  const f = lookup('filter'), d = lookup('delay');
  const slot = (id: string, type: string, params: Record<string, number> = {}): SlotState => ({ id, type, on: true, mix: 0, params });
  return {
    version: 1,
    slots: [
      slot('hp', 'filter', { type: opt(f, 'type', 'HP12'), cutoff: 20, resonance: 0.2 }),
      slot('lp', 'filter', { type: opt(f, 'type', 'LP24'), cutoff: 20000, resonance: 0.15 }),
      slot('tone', 'eq'),
      slot('grit', 'drive', { drive: 0 }),
      slot('crush', 'crush', { bits: 24, rate: 48000 }),
      slot('stop', 'glitch', { chance: 0, stopTime: 1 }),
      slot('echo', 'delay', { sync: opt(d, 'sync', '1/8.'), feedback: 0.4, damp: 0.4, lowcut: 150 }),
      slot('rev', 'reverse', { feedback: 0.3 }),
      slot('cloud', 'cloud', { feedback: 0.4 }),
      slot('verb', 'reverb', { decay: 4, predelay: 20 }),
      slot('wide', 'width'),
    ],
  };
}

/** The built-in macros: the transitions (ids match moods.json), the four stage macros and the four mood knobs. */
export function stageMacros(): MacroDef[] {
  return [
    { id: 'riser', label: 'Riser', mappings: [
      { slot: 'hp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'hp', param: 'cutoff', from: 20, to: 1500, curve: 'exp' },
      { slot: 'verb', param: '$mix', from: 0, to: 0.45 }, { slot: 'echo', param: '$mix', from: 0, to: 0.35 },
      { slot: 'echo', param: 'feedback', from: 0.3, to: 0.75 }, { slot: 'wide', param: 'width', from: 1, to: 1.5 }] },
    { id: 'filter-drop', label: 'Filter drop', mappings: [
      { slot: 'lp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'lp', param: 'cutoff', from: 20000, to: 250, curve: 'scurve' },
      { slot: 'lp', param: 'resonance', from: 0.15, to: 0.5 }, { slot: 'wide', param: 'width', from: 1, to: 0.4 }] },
    { id: 'washout', label: 'Washout', mappings: [
      { slot: 'verb', param: '$mix', from: 0, to: 0.9, curve: 'log' }, { slot: 'verb', param: 'decay', from: 3, to: 12 },
      { slot: 'cloud', param: '$mix', from: 0, to: 0.5 }, { slot: 'lp', param: '$mix', from: 0, to: 1, curve: 'step' },
      { slot: 'lp', param: 'cutoff', from: 20000, to: 2500 }] },
    { id: 'tape-stop', label: 'Tape stop', mappings: [
      { slot: 'stop', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'stop', param: 'stop', from: 0, to: 1, curve: 'step' }] },
    { id: 'crush-out', label: 'Crush out', mappings: [
      { slot: 'crush', param: '$mix', from: 0, to: 1, curve: 'log' }, { slot: 'crush', param: 'bits', from: 16, to: 3, curve: 'exp' },
      { slot: 'crush', param: 'rate', from: 48000, to: 2500, curve: 'exp' }] },
    { id: 'space-out', label: 'Space out', mappings: [
      { slot: 'cloud', param: '$mix', from: 0, to: 0.7 }, { slot: 'cloud', param: 'feedback', from: 0.3, to: 0.8 },
      { slot: 'wide', param: 'width', from: 1, to: 2 }, { slot: 'hp', param: '$mix', from: 0, to: 1, curve: 'step' },
      { slot: 'hp', param: 'cutoff', from: 20, to: 300 }, { slot: 'verb', param: '$mix', from: 0, to: 0.5 }] },
    { id: 'reverse-swell', label: 'Reverse swell', mappings: [
      { slot: 'rev', param: '$mix', from: 0, to: 0.8, curve: 'late' }, { slot: 'verb', param: '$mix', from: 0, to: 0.6 }] },
    { id: 'echo-out', label: 'Echo out', mappings: [
      { slot: 'echo', param: '$mix', from: 0, to: 1, curve: 'log' }, { slot: 'echo', param: 'feedback', from: 0.4, to: 0.85 },
      { slot: 'hp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'hp', param: 'cutoff', from: 20, to: 600 }] },
    { id: 'brightness', label: 'Brightness', rest: 0.5, mappings: [{ slot: 'tone', param: '$mix', from: 1, to: 1 }, { slot: 'tone', param: 'tilt', from: -6, to: 6 }] },
    { id: 'space', label: 'Space', mappings: [{ slot: 'verb', param: '$mix', from: 0, to: 0.6 }] },
    { id: 'grit', label: 'Grit', mappings: [{ slot: 'grit', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'grit', param: 'drive', from: 0, to: 24, curve: 'log' }] },
    { id: 'width', label: 'Width', rest: 0.5, mappings: [{ slot: 'wide', param: 'width', from: 0, to: 2 }] },
  ];
}

/** Transitions: moods.json's (same ids, lengths, curves, releases), plus drop-in (a filter drop played backwards). */
export const STAGE_TRANSITIONS: readonly TransitionDef[] = [
  ...Object.values(TRANSITIONS).map((t): TransitionDef => ({ id: t.id, name: t.name, line: t.line, macro: t.id, bars: t.bars, shape: t.shape, release: t.release })),
  { id: 'drop-in', name: 'Drop-in', line: 'Starts closed and muffled, opens fully on the downbeat.', macro: 'filter-drop', bars: 1, shape: 'log', release: 'hold', from: 1, to: 0 },
];
export const transitionById = (id: string): TransitionDef | undefined => STAGE_TRANSITIONS.find((t) => t.id === id);

/** The four big macros of the performance view (stage), in order. */
export const PERFORMANCE_MACROS = ['filter-drop', 'echo-out', 'washout', 'crush-out'] as const;

export type StreamCommand = 'build' | 'drop' | 'breakdown' | 'rewind';
const COMMANDS = moodsData.commands as Record<StreamCommand, { transition: string; quantize_bars: number; bars?: number }>;

/**
 * The stream owner commands (!build, !drop, !breakdown, !rewind), as moods.json defines them: which transition, on
 * which bar grid. Returns what was launched, or null for an unknown command.
 */
export function streamCommand(n: Nobon, cmd: string, beat: number): { transition: string; start: number; end: number } | null {
  const c = COMMANDS[cmd as StreamCommand];
  const t = c && transitionById(c.transition);
  if (!c || !t) return null;
  return { transition: t.id, ...n.launch(t, beat, { quantize: c.quantize_bars, bars: c.bars }) };
}
