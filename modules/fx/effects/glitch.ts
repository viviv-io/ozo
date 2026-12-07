// GLITCH: tempo-synced downsample glitches. At every slice boundary (a note value at the host tempo) a seeded die
// decides what the next slice does: play through, repeat (buffer repeat of the slice just heard, sometimes cut into a
// shorter stutter loop), drop to a random low sample rate, or drop to a few bits. The same seed gives the same
// pattern every time. A 'stop' switch is a tape stop: the playback speed glides to zero (pitch falls, and the level
// with it) and spins back up when released.
//
// Click-free: playback runs in two lanes, and every jump (into or out of a repeat, each stutter loop's wrap, into or
// out of a drop, back to live after a tape stop) starts the other lane and crossfades over 3 ms. The only
// discontinuities left are the crunch the drops make on purpose.
import { DcBlock, type EffectDef, type EffectDsp, type ParamSpec, SYNC_DIVISIONS, SYNC_LABELS, type Smoother, smoothers, snapAll } from '../core';
import { Rng, quantise, stepFor } from './crushkit';

export const GLITCH_PARAMS: readonly ParamSpec[] = [
  { id: 'slice', label: 'Slice', group: 'Glitch', min: 0, max: SYNC_LABELS.length - 1, step: 1, default: SYNC_LABELS.indexOf('1/16'), options: SYNC_LABELS },
  { id: 'chance', label: 'Chance', group: 'Glitch', min: 0, max: 1, step: 0.01, default: 0.35 },
  { id: 'repeat', label: 'Repeat', group: 'Glitch', min: 0, max: 1, step: 0.01, default: 1 },
  { id: 'stutter', label: 'Stutter', group: 'Glitch', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'rateDrop', label: 'Rate drops', group: 'Glitch', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'bitDrop', label: 'Bit drops', group: 'Glitch', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'seed', label: 'Seed', group: 'Glitch', min: 0, max: 9999, step: 1, default: 1 },
  { id: 'stop', label: 'Tape stop', group: 'Stop', min: 0, max: 1, step: 1, default: 0, options: ['Run', 'Stop'] },
  { id: 'stopTime', label: 'Stop time', group: 'Stop', min: 0.05, max: 2, step: 0.01, default: 0.6, unit: 's', curve: 'log' },
];

const XF_MS = 3;
/** Shortest stutter loop, so a loop's own wrap crossfade always finishes before the next wrap. */
const MIN_LOOP_MS = 12;
/** A repeat may hold the same loop over this many slices, then it captures fresh audio (so the tail always dies). */
const MAX_HOLD = 4;
/** History: one bar at 40 BPM is 6 s; 2^19 samples covers it at 48 kHz with room for a tape stop's lag. */
const HISTORY = 1 << 19;

interface Lane {
  /** Absolute read position (samples since start, fractional during a tape stop). */
  pos: number;
  loop: boolean; loopStart: number; loopLen: number;
  /** Hold-clock increment per sample (0 = no rate drop) and its phase and held values. */
  holdInc: number; holdPhase: number; hl: number; hr: number;
  /** Quantiser step (0 = no bit drop). */
  step: number;
}

const lane = (): Lane => ({ pos: 0, loop: false, loopStart: 0, loopLen: 0, holdInc: 0, holdPhase: 1, hl: 0, hr: 0, step: 0 });
const copyLane = (to: Lane, from: Lane): void => { Object.assign(to, from); };

export class GlitchDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private readonly bufL = new Float32Array(HISTORY);
  private readonly bufR = new Float32Array(HISTORY);
  private readonly mask = HISTORY - 1;
  private t = 0;
  private readonly rng = new Rng(1);
  private seedVal = 1;
  private bpm = 120;
  private inSlice = 0; private sliceLen = 0;
  private held = 0;
  private readonly lanes: [Lane, Lane] = [lane(), lane()];
  private cur = 0;
  /** Crossfade progress 0..1 toward lane `cur` (1 = done). */
  private xf = 1;
  private readonly xfStep: number;
  private readonly minLoop: number;
  /** Tape stop: progress 0 (running) .. 1 (stopped), and where it is heading. */
  private p = 0; private stopTarget = 0;
  private lagging = false;
  private readonly dc: DcBlock[];
  private readonly ticking: Smoother[];

  constructor(private readonly sr: number, ms = 20) {
    this.s = smoothers(sr, GLITCH_PARAMS, ms);
    this.ticking = ['chance', 'repeat', 'stutter', 'rateDrop', 'bitDrop', 'stopTime'].map((id) => this.s[id]!);
    this.xfStep = 1 / Math.max(1, (XF_MS / 1000) * sr);
    this.minLoop = Math.round((MIN_LOOP_MS / 1000) * sr);
    this.dc = [new DcBlock(sr), new DcBlock(sr)];
    this.reset();
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'seed') { this.seedVal = Math.round(v); this.rng.seed(this.seedVal * 2654435761 + 1); }
    else if (id === 'stop') this.stopTarget = v >= 0.5 ? 1 : 0;
  }

  setTempo(bpm: number): void { this.bpm = Math.min(300, Math.max(40, bpm)); }

  private sliceSamples(): number {
    const div = SYNC_DIVISIONS[Math.round(this.s.slice!.goal)] ?? SYNC_DIVISIONS[2]!;
    return Math.max(this.minLoop, Math.round((div.beats * 60 * this.sr) / this.bpm));
  }

  /** Start the other lane as `next` and crossfade to it. */
  private jump(setup: (l: Lane) => void): void {
    const from = this.lanes[this.cur]!, to = this.lanes[1 - this.cur]!;
    copyLane(to, from);
    setup(to);
    to.holdPhase = 1;
    this.cur = 1 - this.cur; this.xf = 0;
  }

  private live(l: Lane): void { l.pos = this.t; l.loop = false; l.holdInc = 0; l.step = 0; }

  /** The die at a slice boundary. Probability params are read at the boundary, so they need no smoothing. */
  private decide(): void {
    const len = this.sliceSamples();
    const c = this.lanes[this.cur]!;
    const g = (id: string): number => this.s[id]!.goal;
    if (this.rng.next() >= g('chance')) {
      this.held = 0;
      if (c.loop || c.holdInc || c.step) this.jump((l) => this.live(l));
      this.sliceLen = len; return;
    }
    const wR = g('repeat'), wD = g('rateDrop'), wB = g('bitDrop'), sum = wR + wD + wB;
    if (sum <= 0) { this.sliceLen = len; return; }
    const pick = this.rng.next() * sum;
    const sub = this.rng.next() < g('stutter') ? [2, 4, 8][Math.floor(this.rng.next() * 3)]! : 1;
    const rate = 300 * (6000 / 300) ** this.rng.next();
    const bits = 2 + this.rng.next() * 4;
    if (pick < wR) {
      if (c.loop && this.held < MAX_HOLD) { this.held++; this.sliceLen = len; return; } // keep stuttering the same loop
      this.held = 1;
      // Repeat the start of the slice just heard; a stutter cuts it into 1/2, 1/4 or 1/8 loops.
      const loopLen = Math.max(this.minLoop, Math.round(this.sliceLen / sub));
      this.jump((l) => { l.loop = true; l.loopStart = this.t - this.sliceLen; l.loopLen = loopLen; l.pos = l.loopStart; l.holdInc = 0; l.step = 0; });
    } else {
      this.held = 0;
      const drop = pick < wR + wD;
      this.jump((l) => { this.live(l); if (drop) l.holdInc = rate / this.sr; else l.step = stepFor(bits); });
    }
    this.sliceLen = len;
  }

  /** Read one lane's stereo sample into `o` and advance it by `speed`. */
  private readLane(ln: Lane, speed: number, o: Float64Array): void {
    const i0 = Math.floor(ln.pos), f = ln.pos - i0;
    const a = (i0) & this.mask, b = (i0 + 1) & this.mask;
    let xl = this.bufL[a]!, xr = this.bufR[a]!;
    if (f > 0) { xl += (this.bufL[b]! - xl) * f; xr += (this.bufR[b]! - xr) * f; }
    if (ln.holdInc > 0) {
      ln.holdPhase += ln.holdInc;
      if (ln.holdPhase >= 1) { ln.holdPhase -= Math.floor(ln.holdPhase); ln.hl = xl; ln.hr = xr; }
      xl = ln.hl; xr = ln.hr;
    }
    if (ln.step > 0) { xl = quantise(xl, ln.step); xr = quantise(xr, ln.step); }
    o[0] = xl; o[1] = xr;
    ln.pos += speed;
  }

  private readonly o1 = new Float64Array(2);
  private readonly o2 = new Float64Array(2);

  process(l: Float32Array, r: Float32Array, n: number): void {
    const stopStep = 1 / Math.max(1, this.s.stopTime!.goal * this.sr);
    for (let i = 0; i < n; i++) {
      // Advance smoothers (the probabilities are read at boundaries; stopTime per block).
      for (const sm of this.ticking) sm.next();
      this.bufL[this.t & this.mask] = l[i]!; this.bufR[this.t & this.mask] = r[i]!;

      // Tape stop: progress glides toward its target; speed follows a raised cosine so it leaves and lands softly.
      if (this.p !== this.stopTarget) {
        if (this.stopTarget > this.p) this.p = Math.min(1, this.p + stopStep);
        else {
          // Released from a full stop: restart from live (silent now, since the level follows the speed).
          if (this.p >= 1) { const c = this.lanes[this.cur]!; this.live(c); c.pos = this.t; this.xf = 1; }
          this.p = Math.max(0, this.p - stopStep);
        }
        this.lagging = true;
      }
      const speed = 0.5 + 0.5 * Math.cos(Math.PI * this.p);
      const level = speed >= 0.25 ? 1 : (speed / 0.25) * (speed / 0.25) * (3 - 2 * (speed / 0.25));

      if (this.p === 0) {
        if (this.lagging && this.xf >= 1) { this.lagging = false; this.jump((ln) => this.live(ln)); }
        if (++this.inSlice >= this.sliceLen) { this.inSlice = 0; if (this.xf >= 1 || !this.lanes[this.cur]!.loop) this.decide(); }
      }
      // A stutter loop's wrap is a jump too.
      const c = this.lanes[this.cur]!;
      if (c.loop && c.pos >= c.loopStart + c.loopLen && this.xf >= 1) this.jump((ln) => { ln.pos -= ln.loopLen; ln.holdPhase = 1; });

      const a = this.lanes[this.cur]!;
      this.readLane(a, speed, this.o1);
      let yl = this.o1[0]!, yr = this.o1[1]!;
      if (this.xf < 1) {
        this.xf = Math.min(1, this.xf + this.xfStep);
        const b = this.lanes[1 - this.cur]!;
        this.readLane(b, speed, this.o2);
        const g = 0.5 - 0.5 * Math.cos(Math.PI * this.xf);
        yl = this.o2[0]! + (yl - this.o2[0]!) * g; yr = this.o2[1]! + (yr - this.o2[1]!) * g;
      }
      l[i] = this.dc[0]!.run(yl * level); r[i] = this.dc[1]!.run(yr * level);
      this.t++;
    }
  }

  snap(): void { snapAll(this.s); this.p = this.stopTarget; }

  reset(): void {
    this.bufL.fill(0); this.bufR.fill(0);
    this.t = 0; this.inSlice = 0; this.sliceLen = this.sliceSamples(); this.held = 0;
    for (const ln of this.lanes) { Object.assign(ln, lane()); }
    this.cur = 0; this.xf = 1; this.lagging = false;
    this.p = this.stopTarget;
    this.rng.seed(this.seedVal * 2654435761 + 1);
    for (const d of this.dc) d.clear();
  }
}

export const GLITCH: EffectDef = {
  type: 'glitch', name: 'Glitch', line: 'Synced buffer repeats and stutters, random rate and bit drops, and a tape stop. Seeded.',
  params: GLITCH_PARAMS, tail: 0, create: (sr) => new GlitchDsp(sr),
};
