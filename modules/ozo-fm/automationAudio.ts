// The audio side of ozo fm's effect automation (automation.ts plans it; this plays it). Thin on purpose:
//  - a strip in front of each bus: high-pass → low-pass → (bass: the wobble filter) → level → sidechain duck → the bus,
//    with sends to a shared tempo-synced delay and a long reverb (the throws and the breakdown and ride washes);
//  - the risers and impacts, synthesised (noise through a sweeping band-pass, a saw riser, a sub drop), capped;
//  - extra snare hits for the roll, on tumut.
// Every param moves by linear ramps between scheduled points on the AudioContext clock (applyLane: hold where it is,
// then ramp; never in the past), so nothing zips or clicks. A phrase is planned when its first row is scheduled.
import { applyLane, defaultAutomation, planOutro, planPhrase, type AutoEvent, type AutoPhrase, type AutomationSound, type Param, type Plan, type Pt, type Strip } from './automation';
import type { DrumHit } from './compose';
import { FxSlot } from '../fx/slot';
import type { RackState } from '../fx/rack';
import { EqSlot } from '../eq/slot';
import type { BelebState } from '../eq/design';

interface StripNodes { hp: BiquadFilterNode; lp: BiquadFilterNode; wob?: BiquadFilterNode; level: GainNode; duck: GainNode; eq: EqSlot; fx: FxSlot; sends: Partial<Record<'verb' | 'dly' | 'tverb', GainNode>> }
interface Fx { dlyIn: GainNode; verbIn: GainNode; delay: DelayNode; fb: GainNode; ret: GainNode; risers: GainNode; noise: AudioBuffer }

/** Which strips send where. */
const SENDS: Partial<Record<Strip, ('verb' | 'dly' | 'tverb')[]>> = { pad: ['verb'], chip: ['verb', 'dly', 'tverb'], lead: ['verb', 'dly', 'tverb'], vox: ['dly', 'tverb'] };

export class AutoBinding {
  settings: AutomationSound = defaultAutomation();
  /** The last plan (the HUD and tests on the page read it). */
  last: Plan | null = null;
  private strips = new Map<Strip, StripNodes>();
  private fx: Fx | null = null;
  private lanes = new Map<AudioParam, Pt[]>();
  private prev: AutoPhrase | null = null;
  private events: AutoEvent[] = [];
  private outroUntil = 0;
  private ctx: AudioContext | null = null;

  /** The strip for a bus (made once): returns the node a source connects to instead of `to`. */
  strip(ctx: AudioContext, name: Strip, to: AudioNode, out: AudioNode): AudioNode {
    const have = this.strips.get(name);
    if (have) return have.hp;
    this.ctx = ctx;
    const fx = this.fxFor(ctx, out);
    const biquad = (type: BiquadFilterType, f: number, q: number) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    const gain = (v: number) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const n: StripNodes = { hp: biquad('highpass', 20, 0.707), lp: biquad('lowpass', 20000, 0.5), level: gain(1), duck: gain(1), eq: new EqSlot(ctx, this.eqs[name]), fx: new FxSlot(ctx, this.fxs[name]), sends: {} };
    if (name === 'bass') n.wob = biquad('lowpass', 20000, 3);
    let at: AudioNode = n.hp.connect(n.lp);
    if (n.wob) at = at.connect(n.wob);
    // beleb last (sound.eq.strips): a plain wire until its state has a band that acts
    // then the strip's own effects (sound.fx): a plain wire until it has some
    at.connect(n.level).connect(n.duck).connect(n.eq.input); n.eq.output.connect(n.fx.input); n.fx.output.connect(to);
    for (const s of SENDS[name] ?? []) { const g = (n.sends[s] = gain(0)); n.duck.connect(g).connect(s === 'dly' ? fx.dlyIn : fx.verbIn); }
    this.strips.set(name, n);
    return n.hp;
  }

  /** Effect returns shared by every strip: a filtered feedback delay and a synthesised long reverb, into `out`. */
  private fxFor(ctx: AudioContext, out: AudioNode): Fx {
    if (this.fx) return this.fx;
    const g = (v: number) => { const x = ctx.createGain(); x.gain.value = v; return x; };
    const dlyIn = g(1), verbIn = g(1), ret = g(0.35), fb = g(0.3), risers = g(1);
    const delay = ctx.createDelay(4); delay.delayTime.value = 0.375;
    // the loop darkens and thins each repeat (dub-style), so even the most feedback (0.82) dies away
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 3200; tone.Q.value = 0.3;
    const thin = ctx.createBiquadFilter(); thin.type = 'highpass'; thin.frequency.value = 240; thin.Q.value = 0.3;
    dlyIn.connect(delay).connect(tone).connect(thin);
    thin.connect(fb).connect(delay);
    thin.connect(ret);
    const verb = ctx.createConvolver(); verb.normalize = true; verb.buffer = impulse(ctx, 2.8);
    verbIn.connect(verb).connect(ret);
    ret.connect(out); risers.connect(out);
    const len = ctx.sampleRate * 2, noise = ctx.createBuffer(1, len, ctx.sampleRate), d = noise.getChannelData(0);
    let seed = 7; for (let i = 0; i < len; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; d[i] = seed / 2147483648 - 1; }
    return (this.fx = { dlyIn, verbIn, delay, fb, ret, risers, noise });
  }

  private eqs: Partial<Record<Strip, BelebState | null>> = {};
  /** beleb per strip (the stream's sound.eq.strips, mapped to strips by the engine): live, click-free. */
  setEq(eqs: Partial<Record<Strip, BelebState | null>>): void {
    this.eqs = { ...eqs };
    for (const [name, n] of this.strips) n.eq.set(this.eqs[name] ?? null);
  }

  private fxs: Partial<Record<Strip, RackState | null>> = {};
  /** kerek per strip (the stream's sound.fx, mapped to strips by the engine): live, crossfaded. */
  setFx(fxs: Partial<Record<Strip, RackState | null>>): void {
    this.fxs = { ...fxs };
    for (const [name, n] of this.strips) n.fx.set(this.fxs[name] ?? null);
  }

  /** The engine's row hook: plans a phrase at its first row, then plays the plan's events that fall in this row. */
  row(p: AutoPhrase, next: AutoPhrase, r: number, t: number, d: number, drums: { hit(h: DrumHit, at: number): void } | null): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (r === 0) {
      if (t >= this.outroUntil) {
        const plan = planPhrase(p, { t0: t, row: d, prev: this.prev, next, settings: this.settings });
        this.apply(plan);
        this.events = plan.events;
        this.last = plan;
        if (this.fx && p.tempo > 0) this.fx.delay.delayTime.setTargetAtTime(Math.min(3, (60 / p.tempo) * 0.75), Math.max(t, ctx.currentTime), 0.08);
      } else this.events = [];
      this.prev = p;
    }
    const end = t + d;
    while (this.events.length && this.events[0]!.t < end) this.play(this.events.shift()!, drums);
  }

  /** A deck handing over (the stream page's crossfade): the outro move over `bars` bars from now. */
  outro(bars: number, tempo: number, genre: string): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const row = 15 / Math.max(40, tempo), t = ctx.currentTime + 0.03;
    const plan = planOutro(t, row, bars, this.settings, genre);
    this.apply(plan);
    this.outroUntil = t + plan.dur;
    this.events = [];
  }

  private param(strip: Strip | 'fx', p: Param): AudioParam | null {
    if (strip === 'fx') return p === 'fb' ? this.fx?.fb.gain ?? null : null;
    const n = this.strips.get(strip);
    if (!n) return null;
    switch (p) {
      case 'hp': return n.hp.frequency;
      case 'hpQ': return n.hp.Q;
      case 'lp': return n.lp.frequency;
      case 'wob': return n.wob?.frequency ?? null;
      case 'level': return n.level.gain;
      case 'duck': return n.duck.gain;
      case 'verb': case 'dly': case 'tverb': return n.sends[p]?.gain ?? null;
      default: return null;
    }
  }

  private apply(plan: Plan): void {
    const ctx = this.ctx!;
    for (const l of plan.lanes) {
      const prm = this.param(l.strip, l.param);
      if (!prm) continue;
      this.lanes.set(prm, applyLane(prm, this.lanes.get(prm) ?? [], l.pts, plan.t0, ctx.currentTime));
    }
  }

  private play(e: AutoEvent, drums: { hit(h: DrumHit, at: number): void } | null): void {
    const ctx = this.ctx, fx = this.fx;
    if (!ctx || !fx) return;
    const t = Math.max(e.t, ctx.currentTime + 0.005);
    if (e.kind === 'snare') { drums?.hit({ v: 'snare', vel: e.vel }, t); return; }
    const done: AudioNode[] = [];
    const end = (src: AudioScheduledSourceNode, stop: number) => { src.start(t); src.stop(stop); src.onended = () => { for (const n of done) n.disconnect(); }; };
    if (e.kind === 'riser') {
      const dur = Math.max(0.1, e.t + e.dur - t), stop = t + dur;
      const src = ctx.createBufferSource(); src.buffer = fx.noise; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(350, t); bp.frequency.exponentialRampToValueAtTime(9000, stop);
      const g = ctx.createGain(); env(g.gain, t, [[0, 0], [dur * 0.5, e.peak * 0.3], [dur - 0.03, e.peak], [dur, 0]]);
      src.connect(bp).connect(g).connect(fx.risers); done.push(src, bp, g);
      end(src, stop + 0.02);
      if (e.pitch) {
        const o = ctx.createOscillator(); o.type = 'sawtooth';
        o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(880, stop);
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2800; lp.Q.value = 0.3;
        const og = ctx.createGain(); env(og.gain, t, [[0, 0], [dur * 0.6, e.peak * 0.15], [dur - 0.03, e.peak * 0.35], [dur, 0]]);
        o.connect(lp).connect(og).connect(fx.risers); done.push(o, lp, og);
        o.start(t); o.stop(stop + 0.02);
      }
      return;
    }
    // impact: a noise burst falling through a low-pass (the downlifter) and a short sub drop
    const dur = e.dur;
    const src = ctx.createBufferSource(); src.buffer = fx.noise;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.4;
    lp.frequency.setValueAtTime(7000, t); lp.frequency.exponentialRampToValueAtTime(120, t + dur);
    const g = ctx.createGain(); env(g.gain, t, [[0, 0], [0.005, e.peak], [dur * 0.25, e.peak * 0.35], [dur * 0.6, e.peak * 0.08], [dur, 0]]);
    src.connect(lp).connect(g).connect(fx.risers); done.push(src, lp, g);
    end(src, t + dur + 0.02);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(36, t + 0.5);
    const og = ctx.createGain(); env(og.gain, t, [[0, 0], [0.006, e.peak * 0.8], [0.3, e.peak * 0.3], [0.6, 0]]);
    o.connect(og).connect(fx.risers); done.push(o, og);
    o.start(t); o.stop(t + 0.65);
  }
}

/** A gain envelope as linear ramps from 0 (offsets in seconds from `t`). */
function env(p: AudioParam, t: number, pts: [number, number][]): void {
  p.setValueAtTime(0, t);
  for (const [dt, v] of pts) if (dt > 0) p.linearRampToValueAtTime(v, t + dt);
}

/** A long, dark stereo reverb tail: decaying noise, seeded (no file). */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds), b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let s = 1234 + c * 999, lp = 0;
    for (let i = 0; i < len; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const x = i / len;
      lp += 0.35 * ((s / 2147483648 - 1) - lp);
      d[i] = lp * (1 - x) ** 3 * Math.min(1, i / (ctx.sampleRate * 0.01));
    }
  }
  return b;
}
