// punup (code: mess), the DSP pieces the FX rack has no effect for: a beat repeat that lands on the transport's grid,
// a tempo gate, and the "throw" wrapper that feeds a delay or reverb only while held so its tail rings on after release.
// Everything else punup does is kerek's own effects driven by nobon's macros (see rack.ts).
//
// These are ordinary kerek EffectDefs (core.ts contract), so they sit in an FxRack slot, are smoothed, reset when idle
// and pass the same contract tests. Two of them need the musical position: they read a shared `MessClock` that the host
// (host.ts) sets before every 32-frame sub-block, and extrapolate per sample from there.
import { type EffectDef, type EffectDsp, type ParamSpec, Smoother, smoothers, snapAll } from '../fx/core';

/** The beat the host is at, set before each sub-block (beat of that sub-block's first frame). */
export interface MessClock { beat: number; bpm: number; running: boolean }
export const freeClock = (): MessClock => ({ beat: 0, bpm: 120, running: false });

/** Beat-repeat and gate note values, in beats. Straight 1/4 to 1/32, then triplets. */
export const REPEAT_DIVS = [
  { label: '1/4', beats: 1 }, { label: '1/8', beats: 0.5 }, { label: '1/16', beats: 0.25 }, { label: '1/32', beats: 0.125 },
  { label: '1/4T', beats: 2 / 3 }, { label: '1/8T', beats: 1 / 3 }, { label: '1/16T', beats: 1 / 6 },
] as const;
export const REPEAT_LABELS = REPEAT_DIVS.map((d) => d.label);

const XF_MS = 3;
/** 2^18 samples: 5.4 s at 48 kHz, so a 1/4 at 40 BPM (1.5 s) plus the pre-roll crossfade always fits. */
const HISTORY = 1 << 18;

// ---------------------------------------------------------------------------------------------------------------
// Beat repeat

export const REPEAT_PARAMS: readonly ParamSpec[] = [
  { id: 'amount', label: 'Engage', group: 'Repeat', min: 0, max: 1, step: 0.001, default: 0 },
  { id: 'div', label: 'Note', group: 'Repeat', min: 0, max: REPEAT_DIVS.length - 1, step: 1, default: 1, options: REPEAT_LABELS },
  { id: 'decay', label: 'Fade per repeat', group: 'Repeat', min: 0, max: 1, step: 0.01, default: 0 },
];

/**
 * Beat repeat on the grid. Engaging (amount past 0.5) marks the grid line at or just before now as the slice start; the
 * slice plays through live while it records, then loops, so the first repeat is seamless. Each wrap crossfades over
 * 3 ms with the audio just before the slice (pre-roll), so the loop point never clicks at any length. Release fades back
 * to live over 3 ms. A note change while looping takes effect at the next wrap.
 */
export class RepeatDsp implements EffectDsp {
  private readonly s: Record<string, Smoother>;
  private readonly bufL = new Float32Array(HISTORY);
  private readonly bufR = new Float32Array(HISTORY);
  private readonly mask = HISTORY - 1;
  private t = 0;
  private looping = false;
  private loopStart = 0;
  private len = 0;
  private pos = 0;
  private pass = 0;
  private gain: Smoother;
  /** Release fade: 1 while the loop plays, falls to 0 over XF_MS to live. */
  private wet = 0;
  private readonly xf: number;
  private readonly xfStep: number;
  /** Wraps since engage (tests and the visual stutter read it). */
  wraps = 0;

  constructor(private readonly sr: number, private readonly clock: MessClock) {
    this.s = smoothers(sr, REPEAT_PARAMS, 5);
    this.xf = Math.max(8, Math.round((XF_MS / 1000) * sr));
    this.xfStep = 1 / this.xf;
    this.gain = new Smoother(sr, 1, 4);
  }

  setParam(id: string, v: number): void { this.s[id]?.set(v); }
  snap(): void { snapAll(this.s); }

  private sliceLen(): number {
    const d = REPEAT_DIVS[Math.round(this.s.div!.goal)] ?? REPEAT_DIVS[1];
    const n = Math.round((d.beats * 60 * this.sr) / Math.max(20, this.clock.bpm));
    return Math.min(HISTORY / 2 - this.xf, Math.max(this.xf * 4, n));
  }

  private read(p: number, ch: Float32Array): number {
    const i = Math.floor(p), f = p - i;
    const a = ch[i & this.mask]!, b = ch[(i + 1) & this.mask]!;
    return a + (b - a) * f;
  }

  private engage(beatHere: number): void {
    const d = REPEAT_DIVS[Math.round(this.s.div!.goal)] ?? REPEAT_DIVS[1];
    // Samples since the grid line at or before now (free-running: the grid of the host's own clock).
    const grid = Math.floor(beatHere / d.beats + 1e-6) * d.beats;
    const since = Math.round(((beatHere - grid) * 60 * this.sr) / Math.max(20, this.clock.bpm));
    this.len = this.sliceLen();
    this.loopStart = this.t - Math.min(since, this.len - 1);
    this.pos = this.t; // pass 0 is the live slice itself
    this.pass = 0; this.wraps = 0;
    this.looping = true;
    this.wet = 1;
    this.gain.setNow(1);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const spb = this.clock.bpm / 60 / this.sr;
    const b0 = this.clock.beat;
    for (let i = 0; i < n; i++) {
      const amount = this.s.amount!.next(); this.s.decay!.next();
      this.bufL[this.t & this.mask] = l[i]!; this.bufR[this.t & this.mask] = r[i]!;
      const on = amount >= 0.5;
      if (on && !this.looping) this.engage(b0 + i * spb);
      if (!on && this.looping && this.wet >= 1) this.wet = 1 - 1e-9; // start the release fade
      if (this.looping) {
        const end = this.loopStart + this.len;
        let yl = this.read(this.pos, this.bufL), yr = this.read(this.pos, this.bufR);
        // Pre-roll crossfade into the next pass over the last xf samples of this one.
        const left = end - this.pos;
        if (left <= this.xf) {
          const f = 1 - left / this.xf, g = 0.5 - 0.5 * Math.cos(Math.PI * f);
          yl += (this.read(this.pos - this.len, this.bufL) - yl) * g;
          yr += (this.read(this.pos - this.len, this.bufR) - yr) * g;
        }
        this.pos += 1;
        if (this.pos >= end) {
          this.pos -= this.len; this.pass++; this.wraps++;
          const fade = this.s.decay!.value;
          this.gain.set(Math.max(0, 1 - fade) ** this.pass);
          // A note change lands on the wrap: the slice keeps its start and takes the new length.
          const next = this.sliceLen();
          if (next !== this.len && next <= this.t - this.loopStart) this.len = next;
        }
        const g = this.gain.next();
        yl *= g; yr *= g;
        if (this.wet < 1) {
          this.wet = Math.max(0, this.wet - this.xfStep);
          const w = 0.5 - 0.5 * Math.cos(Math.PI * this.wet);
          yl = l[i]! + (yl - l[i]!) * w; yr = r[i]! + (yr - r[i]!) * w;
          if (this.wet <= 0) this.looping = false;
        }
        l[i] = yl; r[i] = yr;
      }
      this.t++;
    }
  }

  reset(): void {
    this.bufL.fill(0); this.bufR.fill(0);
    this.t = 0; this.looping = false; this.wet = 0; this.pass = 0; this.wraps = 0;
  }
}

export const repeatDef = (clock: MessClock): EffectDef => ({
  type: 'mess.repeat', name: 'Beat repeat', line: 'Repeats the slice that starts on the grid while held; 1/4 to 1/32 and triplets',
  params: REPEAT_PARAMS, tail: 0, create: (sr) => new RepeatDsp(sr, clock),
});

// ---------------------------------------------------------------------------------------------------------------
// Gate

export const GATE_PARAMS: readonly ParamSpec[] = [
  { id: 'depth', label: 'Depth', group: 'Gate', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'div', label: 'Note', group: 'Gate', min: 0, max: REPEAT_DIVS.length - 1, step: 1, default: 2, options: REPEAT_LABELS },
  { id: 'duty', label: 'Open', group: 'Gate', min: 0.1, max: 0.9, step: 0.01, default: 0.5 },
];

/** A tempo gate: open for `duty` of each note, closed (by `depth`) for the rest, with 2 ms edges, locked to the beat. */
export class GateDsp implements EffectDsp {
  private readonly s: Record<string, Smoother>;
  private g = 1;
  private readonly coef: number;
  constructor(private readonly sr: number, private readonly clock: MessClock) {
    this.s = smoothers(sr, GATE_PARAMS, 10);
    this.coef = 1 - Math.exp(-1 / (0.0004 * sr)); // about 2 ms to 99%
  }
  setParam(id: string, v: number): void { this.s[id]?.set(v); }
  snap(): void { snapAll(this.s); }
  /** The gate's target gain at a beat (pure; tests use it). */
  static at(beat: number, divBeats: number, duty: number, depth: number): number {
    const ph = beat / divBeats - Math.floor(beat / divBeats);
    return ph < duty ? 1 : 1 - depth;
  }
  process(l: Float32Array, r: Float32Array, n: number): void {
    const spb = this.clock.bpm / 60 / this.sr;
    const d = (REPEAT_DIVS[Math.round(this.s.div!.goal)] ?? REPEAT_DIVS[2]).beats;
    for (let i = 0; i < n; i++) {
      const depth = this.s.depth!.next(), duty = this.s.duty!.next();
      const target = GateDsp.at(this.clock.beat + i * spb, d, duty, depth);
      this.g += (target - this.g) * this.coef;
      l[i] = l[i]! * this.g; r[i] = r[i]! * this.g;
    }
  }
  reset(): void { this.g = 1; }
}

export const gateDef = (clock: MessClock): EffectDef => ({
  type: 'mess.gate', name: 'Tempo gate', line: 'Chops the sound on the beat grid', params: GATE_PARAMS, tail: 0,
  create: (sr) => new GateDsp(sr, clock),
});

// ---------------------------------------------------------------------------------------------------------------
// Throw: any of kerek's time effects, fed only while held

export const THROW_PARAMS: readonly ParamSpec[] = [
  { id: 'send', label: 'Send', group: 'Throw', min: 0, max: 1, step: 0.001, default: 0 },
  { id: 'duck', label: 'Dry down', group: 'Throw', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'kill', label: 'Cut tail', group: 'Throw', min: 0, max: 1, step: 1, default: 0, options: ['Ring', 'Cut'] },
];

/**
 * Wraps an effect (delay, reverb, bbd, cloud, multitap) as a send: out = dry * (1 - duck) + effect(send * dry). The
 * slot sits at mix 1, so releasing the send leaves the tail ringing (the throw). `kill` fades the wet out over 40 ms and
 * clears the effect (back to dry).
 */
class ThrowDsp implements EffectDsp {
  private readonly send: Smoother;
  private readonly duck: Smoother;
  private readonly wet: Smoother;
  private l = new Float32Array(128);
  private r = new Float32Array(128);
  private killed = false;
  constructor(sr: number, private readonly inner: EffectDsp) {
    this.send = new Smoother(sr, 0, 12);
    this.duck = new Smoother(sr, 0, 30);
    this.wet = new Smoother(sr, 1, 30);
  }
  setParam(id: string, v: number): void {
    if (id === 'send') this.send.set(v);
    else if (id === 'duck') this.duck.set(v);
    else if (id === 'kill') { const k = v >= 0.5; if (k) this.wet.set(0); else { this.wet.set(1); } this.killed = k; }
    else this.inner.setParam(id, v);
  }
  setTempo(bpm: number): void { this.inner.setTempo?.(bpm); }
  snap(): void { this.inner.snap?.(); this.send.setNow(this.send.goal); this.duck.setNow(this.duck.goal); this.wet.setNow(this.wet.goal); }
  process(l: Float32Array, r: Float32Array, n: number): void {
    if (this.l.length < n) { this.l = new Float32Array(n); this.r = new Float32Array(n); }
    const wl = this.l, wr = this.r;
    for (let i = 0; i < n; i++) { const s = this.send.next(); wl[i] = l[i]! * s; wr[i] = r[i]! * s; }
    this.inner.process(wl, wr, n);
    for (let i = 0; i < n; i++) {
      const d = 1 - this.duck.next(), w = this.wet.next();
      l[i] = l[i]! * d + wl[i]! * w; r[i] = r[i]! * d + wr[i]! * w;
    }
    // Cut: once the wet has faded out, clear the effect so nothing rings when it opens again.
    if (this.killed && this.wet.value < 2e-3) { this.wet.setNow(0); this.inner.reset(); }
  }
  reset(): void { this.inner.reset(); }
}

/** A throw slot type for an inner effect: type `mess.throw.<inner>`, the throw params then the inner's own. */
export function throwDef(inner: EffectDef): EffectDef {
  return {
    type: `mess.throw.${inner.type}`, name: `${inner.name} throw`, line: `Feeds the ${inner.name.toLowerCase()} only while held; the tail rings on`,
    params: [...THROW_PARAMS, ...inner.params.filter((p) => !THROW_PARAMS.some((t) => t.id === p.id))],
    tail: inner.tail,
    create: (sr) => new ThrowDsp(sr, inner.create(sr)),
  };
}
