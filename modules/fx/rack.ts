// The FX rack: an ordered chain of effect slots, each with on/off (bypass) and wet/dry, saved and loaded as JSON
// (one rack per engine preset). Pure DSP, no Web Audio: the worklet (worklet.ts) runs one of these, and tests run
// the same object offline.
//
// Click-free rules:
// - Wet/dry and on/off are smoothed gains. Turning a slot off fades its wet path to dry over 30 ms; once the fade has
//   settled (plus the effect's tail when its mix is fully wet) the slot stops processing and resets, so an off slot
//   costs nothing and a slot turned back on starts clean.
// - Every param an effect sees is smoothed inside the effect (core.ts Smoother).
// - Reordering or replacing slots crossfades: the old chain's output fades out over 30 ms while the new fades in.
import { type EffectDef, type EffectDsp, Smoother } from './core';
import { fit } from '../synths/engine/types';

export interface SlotState {
  /** Unique within the rack (e.g. "s1"); the key for live param changes. */
  id: string;
  /** EffectDef.type */
  type: string;
  on: boolean;
  /** Wet/dry 0..1 (1 = fully wet). */
  mix: number;
  /** Only values that differ from defaults need be present. */
  params: Record<string, number>;
}

export interface RackState {
  version: 1;
  slots: SlotState[];
  /** Output trim in dB after the chain (default 0). */
  outDb?: number;
}

export const EMPTY_RACK: RackState = { version: 1, slots: [] };

const FADE_MS = 30;

interface LiveSlot {
  state: SlotState;
  def: EffectDef;
  dsp: EffectDsp;
  wet: Smoother;
  /** Samples left to keep processing after "off" settles (the tail), then reset. */
  idleAfter: number;
  idle: boolean;
  dryReset?: boolean;
}

/** Registry lookup for effect types. Kept as a parameter so tests and hosts can pass their own list. */
export type EffectLookup = (type: string) => EffectDef | undefined;

export class FxRack {
  private slots: LiveSlot[] = [];
  private fading: { slots: LiveSlot[]; gain: Smoother } | null = null;
  private inGain: Smoother;
  private out: Smoother;
  private wetL = new Float32Array(128);
  private wetR = new Float32Array(128);
  private tmpL = new Float32Array(128);
  private tmpR = new Float32Array(128);
  private bpm = 120;

  constructor(readonly sampleRate: number, private readonly lookup: EffectLookup) {
    this.inGain = new Smoother(sampleRate, 1, FADE_MS);
    this.out = new Smoother(sampleRate, 1, FADE_MS);
  }

  /** Load a whole rack. Slots kept by id keep their DSP (no reset, no click); new or retyped slots are made fresh. */
  load(state: RackState): void {
    const next: LiveSlot[] = [];
    const old = new Map(this.slots.map((s) => [s.state.id, s]));
    const sameOrder = state.slots.length === this.slots.length && state.slots.every((s, i) => this.slots[i]!.state.id === s.id && this.slots[i]!.state.type === s.type);
    for (const s of state.slots) {
      const def = this.lookup(s.type);
      if (!def) continue; // unknown effect in saved JSON: skipped, never a crash
      const prev = old.get(s.id);
      const live = prev && prev.def.type === s.type && sameOrder ? prev : this.make(def, s);
      this.apply(live, s);
      next.push(live);
    }
    if (!sameOrder && this.slots.length) {
      // Crossfade the old chain out while the new one comes in.
      const g = new Smoother(this.sampleRate, 1, FADE_MS); g.set(0);
      this.fading = { slots: this.slots, gain: g };
      this.inGain.setNow(0); this.inGain.set(1);
    }
    this.slots = next;
    this.out.set(10 ** ((state.outDb ?? 0) / 20));
  }

  /** The rack as JSON (only non-default params). */
  save(): RackState {
    return {
      version: 1,
      slots: this.slots.map(({ state, def }) => ({
        ...state,
        params: Object.fromEntries(Object.entries(state.params).filter(([k, v]) => def.params.find((p) => p.id === k)?.default !== v)),
      })),
      outDb: Math.round(20 * Math.log10(this.out.goal) * 100) / 100,
    };
  }

  setParam(slotId: string, id: string, value: number): void {
    const s = this.slots.find((x) => x.state.id === slotId);
    const spec = s?.def.params.find((p) => p.id === id);
    if (!s || !spec) return;
    const v = fit(spec, value);
    s.state.params[id] = v;
    s.dsp.setParam(id, v);
  }

  /** A param's saved (knob) value, or undefined. */
  getParam(slotId: string, id: string): number | undefined { return this.slots.find((x) => x.state.id === slotId)?.state.params[id]; }

  /**
   * Set a param on the DSP only, leaving the saved value alone (CV from a patch cable moving a knob: the knob, and
   * what save() writes, stay where the person put them).
   */
  setParamLive(slotId: string, id: string, value: number): void {
    const s = this.slots.find((x) => x.state.id === slotId);
    const spec = s?.def.params.find((p) => p.id === id);
    if (s && spec) s.dsp.setParam(id, fit(spec, value));
  }

  setOn(slotId: string, on: boolean): void {
    const s = this.slots.find((x) => x.state.id === slotId);
    if (!s) return;
    s.state.on = on;
    s.wet.set(on ? s.state.mix : 0);
    if (on) s.idle = false;
    else s.idleAfter = Math.ceil((FADE_MS / 1000 + (s.state.mix >= 1 ? s.def.tail : 0)) * this.sampleRate);
  }

  setMix(slotId: string, mix: number): void {
    const s = this.slots.find((x) => x.state.id === slotId);
    if (!s) return;
    s.state.mix = Math.min(1, Math.max(0, mix));
    if (s.state.on) s.wet.set(s.state.mix);
  }

  setOutDb(db: number): void { this.out.set(10 ** (db / 20)); }

  setTempo(bpm: number): void {
    this.bpm = bpm;
    for (const s of this.slots) s.dsp.setTempo?.(bpm);
  }

  /** Process a stereo block in place. */
  process(l: Float32Array, r: Float32Array, n: number): void {
    this.ensure(n);
    if (this.fading) {
      this.tmpL.set(l.subarray(0, n)); this.tmpR.set(r.subarray(0, n));
      this.runChain(this.fading.slots, this.tmpL, this.tmpR, n);
    }
    this.runChain(this.slots, l, r, n);
    const fade = this.fading;
    for (let i = 0; i < n; i++) {
      const o = this.out.next();
      let a = l[i]!, b = r[i]!;
      if (fade) { const gi = this.inGain.next(), go = fade.gain.next(); a = a * gi + this.tmpL[i]! * go; b = b * gi + this.tmpR[i]! * go; }
      l[i] = a * o; r[i] = b * o;
    }
    if (fade && fade.gain.settled) this.fading = null;
  }

  /** The effect a slot runs (nobon reads param specs through this). */
  defOf(slotId: string): EffectDef | undefined { return this.slots.find((x) => x.state.id === slotId)?.def; }

  /** Slot ids in order (for hosts that mirror the state). */
  get ids(): string[] { return this.slots.map((s) => s.state.id); }

  private runChain(slots: LiveSlot[], l: Float32Array, r: Float32Array, n: number): void {
    for (const s of slots) {
      if (s.idle) continue;
      // On but fully dry (a nobon stage slot at rest): costs nothing; reset once so it starts clean when it opens.
      if (s.wet.settled && s.wet.value === 0) {
        if (!s.dryReset) { s.dsp.reset(); s.dryReset = true; }
        continue;
      }
      s.dryReset = false;
      const wl = this.wetL, wr = this.wetR;
      wl.set(l.subarray(0, n)); wr.set(r.subarray(0, n));
      s.dsp.process(wl, wr, n);
      for (let i = 0; i < n; i++) {
        const w = s.wet.next();
        // Linear crossfade: effects keep roughly the dry level, so equal-gain is right for time-aligned wet and dry.
        l[i] = l[i]! + (wl[i]! - l[i]!) * w;
        r[i] = r[i]! + (wr[i]! - r[i]!) * w;
      }
      if (!s.state.on && s.wet.settled) {
        s.idleAfter -= n;
        if (s.idleAfter <= 0) { s.idle = true; s.dsp.reset(); }
      }
    }
  }

  private make(def: EffectDef, s: SlotState): LiveSlot {
    const dsp = def.create(this.sampleRate);
    dsp.setTempo?.(this.bpm);
    const params: Record<string, number> = {};
    for (const p of def.params) { params[p.id] = fit(p, s.params[p.id] ?? p.default); dsp.setParam(p.id, params[p.id]!); }
    dsp.snap?.();
    const wet = new Smoother(this.sampleRate, s.on ? s.mix : 0, FADE_MS);
    return { state: { ...s, params }, def, dsp, wet, idleAfter: 0, idle: !s.on };
  }

  private apply(live: LiveSlot, s: SlotState): void {
    const params: Record<string, number> = {};
    for (const p of live.def.params) {
      const v = fit(p, s.params[p.id] ?? p.default);
      params[p.id] = v;
      if (live.state.params[p.id] !== v) live.dsp.setParam(p.id, v);
    }
    live.state = { id: s.id, type: s.type, on: s.on, mix: Math.min(1, Math.max(0, s.mix)), params };
    live.wet.set(s.on ? live.state.mix : 0);
    if (s.on) live.idle = false;
    else live.idleAfter = Math.ceil((FADE_MS / 1000 + (live.state.mix >= 1 ? live.def.tail : 0)) * this.sampleRate);
  }

  private ensure(n: number): void {
    if (this.wetL.length >= n) return;
    this.wetL = new Float32Array(n); this.wetR = new Float32Array(n);
    this.tmpL = new Float32Array(n); this.tmpR = new Float32Array(n);
  }
}

/** Parse saved JSON safely: unknown fields dropped, numbers checked. Throws on a wrong version or shape. */
export function parseRack(json: unknown): RackState {
  const o = json as Partial<RackState> | null;
  if (!o || o.version !== 1 || !Array.isArray(o.slots)) throw new Error('fx rack: not a version 1 rack');
  const slots = o.slots.map((s, i): SlotState => {
    if (!s || typeof s.type !== 'string') throw new Error(`fx rack: slot ${i} has no type`);
    const params: Record<string, number> = {};
    for (const [k, v] of Object.entries(s.params ?? {})) if (typeof v === 'number' && Number.isFinite(v)) params[k] = v;
    return { id: typeof s.id === 'string' && s.id ? s.id : `s${i + 1}`, type: s.type, on: s.on !== false, mix: typeof s.mix === 'number' ? Math.min(1, Math.max(0, s.mix)) : 1, params };
  });
  return { version: 1, slots, outDb: typeof o.outDb === 'number' && Number.isFinite(o.outDb) ? o.outDb : 0 };
}
