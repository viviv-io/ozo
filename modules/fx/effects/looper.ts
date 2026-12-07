// LOOPER: a tape loop you catch after the fact. The input always runs into a 48 s history (8 bars at 40 BPM); a
// rising edge on `catch` takes the last `bars` at the host tempo (bars * 4 * 60 / bpm seconds; the beat phase isn't
// known, so press it on the bar line) as the loop and starts playing it. Its last 10 ms are blended into the audio
// just before its start, so the loop point is seamless at any speed, forwards or backwards.
//
// The loop plays like tape: speed (with half and double) sets pitch and time together, negative or Rev plays it
// backwards, and every speed change glides (150 ms), so flipping direction rewinds through zero instead of clicking.
// The level follows the speed below a quarter of normal, as a tape head's does, so a tape stop (speed gliding to 0
// over stopTime on a raised cosine) and a static scrub fade out on their own. Keep pitch reads the loop with the
// stretcher's WSOLA reader instead: speed changes time only (a tape stop still sounds like one).
//
// Each pass the play head makes, the samples it leaves behind are multiplied by `decay`, and `age` darkens them a
// little (a one-pole low-pass) and saturates them (tanh, never louder), so a loop wears like an old tape loop; below
// decay 1 it always dies away. Overdub adds the input at the play head; everything written is soft-clipped (linear
// below 1, never above 2), so overdubbing forever stays bounded. Scrub makes the head follow the `scrub` position
// through a 250 ms glide (decay and overdub pause while scrubbing).
//
// The rack passes wet through its own mix, so this output is already monitor * input + level * loop (like the
// phaser carries its own dry): keep the slot's mix at 1. Switching the slot off clears the loop (tail 0).
// Click-free: catch, play restarts and Tape/Keep pitch switches crossfade over 10 ms from the old output; play/stop
// is a 10 ms fade; overdub starts and stops through a 10 ms ramp.
import { type EffectDef, type EffectDsp, OnePole, type ParamSpec, Smoother, smoothers, snapAll } from '../core';
import { Rng } from './crushkit';
import { Glide, softClip } from './glide';
import { BAR_COUNTS, BAR_OPTIONS, HISTORY_SEC, StretchReader, type Tape, barsToSamples, captureLoop, fadeIn, newTape, readTape } from './stretch';

export const LOOPER_PARAMS: readonly ParamSpec[] = [
  { id: 'bars', label: 'Bars', group: 'Loop', min: 0, max: 3, step: 1, default: 2, options: BAR_OPTIONS },
  { id: 'catch', label: 'Catch', group: 'Loop', min: 0, max: 1, step: 1, default: 0, options: ['Wait', 'Catch'] },
  { id: 'rec', label: 'Overdub', group: 'Loop', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'Overdub'] },
  { id: 'play', label: 'Play', group: 'Loop', min: 0, max: 1, step: 1, default: 1, options: ['Stop', 'Play'] },
  { id: 'speed', label: 'Speed', group: 'Tape', min: -2, max: 2, step: 0.01, default: 1, unit: 'x' },
  { id: 'keepPitch', label: 'Pitch', group: 'Tape', min: 0, max: 1, step: 1, default: 0, options: ['Tape', 'Keep pitch'] },
  { id: 'reverse', label: 'Direction', group: 'Tape', min: 0, max: 1, step: 1, default: 0, options: ['Fwd', 'Rev'] },
  { id: 'half', label: 'Half', group: 'Tape', min: 0, max: 2, step: 1, default: 0, options: ['1x', 'Half', 'Double'] },
  { id: 'stop', label: 'Tape stop', group: 'Tape', min: 0, max: 1, step: 1, default: 0, options: ['Run', 'Stop'] },
  { id: 'stopTime', label: 'Stop time', group: 'Tape', min: 0.05, max: 4, step: 0.01, default: 0.6, unit: 's', curve: 'log' },
  { id: 'wow', label: 'Wow', group: 'Wear', min: 0, max: 1, step: 0.01, default: 0.1 },
  { id: 'flutter', label: 'Flutter', group: 'Wear', min: 0, max: 1, step: 0.01, default: 0.1 },
  { id: 'hiss', label: 'Hiss', group: 'Wear', min: 0, max: 1, step: 0.01, default: 0.05 },
  { id: 'decay', label: 'Decay', group: 'Wear', min: 0, max: 1, step: 0.001, default: 0.9 },
  { id: 'age', label: 'Age', group: 'Wear', min: 0, max: 1, step: 0.01, default: 0.2 },
  { id: 'scrub', label: 'Scrub', group: 'Scrub', min: 0, max: 1, step: 0.001, default: 0 },
  { id: 'scrubOn', label: 'Scrub on', group: 'Scrub', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'Scrub'] },
  { id: 'monitor', label: 'Monitor', group: 'Out', min: 0, max: 1, step: 0.01, default: 1 },
  { id: 'level', label: 'Loop level', group: 'Out', min: 0, max: 1.5, step: 0.01, default: 1 },
];

const XF_MS = 10;
const HALF_MULT = [1, 0.5, 2] as const;
/** The play head's processing (decay, age, overdub) trails it by this many samples, so a Hermite read never sees a
 *  half-processed neighbourhood. */
const TRAIL = 3;

/** Level of a tape head moving at |v| times normal speed: full from a quarter speed up, smoothly to 0 below. */
export function headLevel(v: number): number {
  const a = Math.abs(v) * 4;
  return a >= 1 ? 1 : a * a * (3 - 2 * a);
}

export class LooperDsp implements EffectDsp {
  private readonly s: Record<string, Smoother>;
  readonly hist: Tape; readonly loop: Tape;
  private t = 0;
  private bpm = 120;
  /** Play head (unwrapped; reads wrap at the loop length) and the processing cursor trailing it. */
  private head = 0; private cur = -TRAIL - 1;
  private playing = false; private playGain = 0; private prevPlay = -1;
  private prevCatch = 0; private catchPending = false; private restartPending = false;
  private keep = false;
  private readonly speedGlide: Glide; private readonly scrubGlide: Glide; private scrubbing = false; private lastVel = 0;
  /** Tape stop progress 0 (running) .. 1 (stopped) and where it is heading. */
  private p = 0; private stopTarget = 0;
  private readonly reader: StretchReader;
  private readonly tailL: Float32Array; private readonly tailR: Float32Array; private xf: number; private readonly xfLen: number;
  private readonly rec: Smoother;
  private readonly ageL: OnePole; private readonly ageR: OnePole; private ageHz = -1;
  private readonly hissRng = new Rng(0x51ed);
  private readonly hissLp: OnePole[]; private readonly hissHp: OnePole[];
  private wowPh = 0; private flPh = 0; private drift = 0; private driftT = 0;
  private readonly o = new Float64Array(2);

  constructor(private readonly sr: number) {
    this.s = smoothers(sr, LOOPER_PARAMS);
    const cap = Math.ceil(HISTORY_SEC * sr);
    this.hist = newTape(cap); this.hist.len = cap;
    this.loop = newTape(cap);
    this.speedGlide = new Glide(sr, 1, 150);
    this.scrubGlide = new Glide(sr, 0, 250);
    this.reader = new StretchReader(sr);
    this.reader.grain = Math.round(0.06 * sr);
    this.reader.tape = this.loop;
    this.xfLen = Math.round((XF_MS / 1000) * sr);
    this.tailL = new Float32Array(this.xfLen); this.tailR = new Float32Array(this.xfLen); this.xf = this.xfLen;
    this.rec = new Smoother(sr, 0, XF_MS);
    this.ageL = new OnePole(sr, 16000); this.ageR = new OnePole(sr, 16000);
    this.hissLp = [new OnePole(sr, 7000), new OnePole(sr, 7000)];
    this.hissHp = [new OnePole(sr, 300), new OnePole(sr, 300)];
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'catch') { if (v >= 0.5 && this.prevCatch < 0.5) this.catchPending = true; this.prevCatch = v; }
    else if (id === 'play') {
      const on = v >= 0.5;
      if (on && this.prevPlay === 0) this.restartPending = true;
      this.playing = on; this.prevPlay = on ? 1 : 0;
    } else if (id === 'stop') this.stopTarget = v >= 0.5 ? 1 : 0;
    else if (id === 'rec') this.rec.set(v >= 0.5 ? 1 : 0);
  }

  setTempo(bpm: number): void { this.bpm = Math.min(400, Math.max(20, bpm)); }

  private g(id: string): number { return this.s[id]!.goal; }

  /** Loop length in samples (0 = no loop yet). */
  get loopLength(): number { return this.loop.len; }
  /** Play head position inside the loop. */
  get playHead(): number { return this.loop.len ? ((this.head % this.loop.len) + this.loop.len) % this.loop.len : 0; }

  /** The speed the user part asks for: speed x half/double x direction. */
  private targetSpeed(): number {
    return this.g('speed') * (HALF_MULT[Math.round(this.g('half'))] ?? 1) * (this.g('reverse') >= 0.5 ? -1 : 1);
  }

  /**
   * Render what the loop would play for the next XF samples into the tail (at the current speed), run `apply`, and
   * crossfade from the tail into whatever plays after it. Every jump goes through here, so none of them click.
   */
  private jump(apply: () => void): void {
    const L = this.loop.len, o = this.o;
    if (L >= 4 && this.playGain > 0) {
      const v = this.speedGlide.value * this.stopFactor();
      for (let k = 0; k < this.xfLen; k++) {
        if (this.keep) this.reader.tick(this.head + k * v, this.keepRate(v), o);
        else readTape(this.loop, this.head + k * v, o);
        this.tailL[k] = o[0]!; this.tailR[k] = o[1]!;
      }
    } else { this.tailL.fill(0); this.tailR.fill(0); }
    apply();
    this.xf = 0;
  }

  private stopFactor(): number { return 0.5 + 0.5 * Math.cos(Math.PI * this.p); }
  private keepRate(v: number): number { return (v < 0 ? -1 : 1) * this.stopFactor(); }

  private resync(): void {
    this.cur = Math.floor(this.head) - TRAIL - 1;
    this.reader.reset(); this.reader.seek(this.head);
  }

  private doCatch(): void {
    const len = Math.min(this.hist.len - this.xfLen - 1, barsToSamples(BAR_COUNTS[Math.round(this.g('bars'))] ?? 4, this.bpm, this.sr));
    this.jump(() => {
      captureLoop(this.hist, this.t, len, this.loop, this.xfLen);
      this.head = this.speedGlide.value < 0 ? len - 1 : 0;
      this.resync();
      this.playing = true;
      if (this.scrubbing) this.scrubGlide.setNow(this.head);
    });
  }

  /** One pass of wear (and overdub) on loop sample j. */
  private wear(j: number, inL: number, inR: number, decay: number, age: number, rec: number): void {
    const L = this.loop.len;
    const i = ((j % L) + L) % L;
    let yl = this.loop.l[i]!, yr = this.loop.r[i]!;
    if (age > 0) {
      yl = this.ageL.lp(yl); yr = this.ageR.lp(yr);
      const sat = 0.5 * age;
      yl -= sat * (yl - Math.tanh(yl)); yr -= sat * (yr - Math.tanh(yr));
    }
    this.loop.l[i] = softClip(yl * decay + inL * rec);
    this.loop.r[i] = softClip(yr * decay + inR * rec);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const S = this.s;
    if (this.catchPending) { this.catchPending = false; this.restartPending = false; this.doCatch(); }
    if (this.restartPending) {
      this.restartPending = false;
      if (this.loop.len >= 4) this.jump(() => { this.head = this.speedGlide.value < 0 ? this.loop.len - 1 : 0; this.resync(); });
    }
    const keep = this.g('keepPitch') >= 0.5;
    if (keep !== this.keep) this.jump(() => { this.keep = keep; this.resync(); });
    const scrubOn = this.g('scrubOn') >= 0.5;
    if (scrubOn && !this.scrubbing) { this.scrubGlide.setNow(this.playHead); this.head = this.playHead; }
    if (!scrubOn && this.scrubbing) { this.speedGlide.setNow(this.lastVel); this.resync(); }
    this.scrubbing = scrubOn;
    this.speedGlide.set(this.targetSpeed());
    const decay = this.g('decay'), age = this.g('age');
    if (age > 0) { const hz = 16000 * 0.12 ** age; if (hz !== this.ageHz) { this.ageHz = hz; this.ageL.setHz(hz); this.ageR.setHz(hz); } }
    const stopStep = 1 / Math.max(1, this.g('stopTime') * this.sr);
    const playStep = 1 / this.xfLen;
    const L = this.loop.len, has = L >= 4;
    const o = this.o;
    const wowRate = 0.55 / this.sr, flRate = 6.3 / this.sr;
    for (let i = 0; i < n; i++) {
      const mon = S.monitor!.next(), lev = S.level!.next(), wow = S.wow!.next(), flu = S.flutter!.next(), hiss = S.hiss!.next();
      S.scrub!.next();
      const rec = this.rec.next();
      const xl = l[i]!, xr = r[i]!;
      const w = this.t % this.hist.len;
      this.hist.l[w] = xl; this.hist.r[w] = xr; this.t++;
      if (!has) { l[i] = xl * mon; r[i] = xr * mon; continue; }

      // Tape stop: progress glides toward its target; the speed follows a raised cosine.
      if (this.p !== this.stopTarget) this.p = this.stopTarget > this.p ? Math.min(1, this.p + stopStep) : Math.max(0, this.p - stopStep);
      const f = this.stopFactor();
      // Wow (slow, drifting) and flutter (fast), as a small speed modulation.
      this.wowPh += wowRate * (1 + 0.3 * this.drift); if (this.wowPh >= 1) this.wowPh -= 1;
      this.flPh += flRate; if (this.flPh >= 1) this.flPh -= 1;
      if (--this.driftT <= 0) { this.driftT = this.sr >> 3; this.drift += (this.hissRng.next() * 2 - 1 - this.drift) * 0.3; }
      const m = wow * 0.006 * (Math.sin(2 * Math.PI * this.wowPh) + 0.5 * this.drift)
        + flu * 0.0025 * (Math.sin(2 * Math.PI * this.flPh) + 0.4 * Math.sin(2 * Math.PI * 2.3 * this.flPh));
      const user = this.speedGlide.next();

      // Play gain: 10 ms fades; the head stands still once stopped.
      if (this.playing) this.playGain = Math.min(1, this.playGain + playStep);
      else this.playGain = Math.max(0, this.playGain - playStep);
      const moving = this.playGain > 0;

      let v = 0, level: number;
      if (this.scrubbing) {
        this.scrubGlide.set(S.scrub!.value * L);
        const nh = this.scrubGlide.next();
        v = nh - this.head; this.head = nh; this.lastVel = v;
        this.cur = Math.floor(this.head) - TRAIL - 1;
        level = this.keep ? f : headLevel(v * f);
      } else if (moving) {
        v = user * f * (1 + m);
        level = this.keep ? headLevel(f) : headLevel(v);
      } else level = 0;

      // Read.
      if (this.keep) this.reader.tick(this.head, this.keepRate(user) * (1 + m), o);
      else readTape(this.loop, this.head, o);
      let yl = o[0]!, yr = o[1]!;
      if (this.xf < this.xfLen) {
        const gx = fadeIn((this.xf + 1) / this.xfLen);
        yl = this.tailL[this.xf]! + (yl - this.tailL[this.xf]!) * gx;
        yr = this.tailR[this.xf]! + (yr - this.tailR[this.xf]!) * gx;
        this.xf++;
      }

      // Move the head; the cursor trailing it wears (and overdubs) every sample the head has left behind.
      if (!this.scrubbing && moving) {
        this.head += v;
        if (this.head > 1e9 || this.head < -1e9) { this.head = this.playHead; this.cur = Math.floor(this.head) - TRAIL - 1; }
        if (this.playing) {
          if (v >= 0) {
            const target = Math.floor(this.head) - TRAIL;
            if (target - this.cur > 64) this.cur = target;
            while (this.cur < target) { this.cur++; this.wear(this.cur, xl, xr, decay, age, rec); }
          } else {
            const target = Math.ceil(this.head) + TRAIL;
            if (this.cur - target > 64) this.cur = target;
            while (this.cur > target) { this.cur--; this.wear(this.cur, xl, xr, decay, age, rec); }
          }
        }
      }

      const g = lev * this.playGain * level;
      let hl = 0, hr = 0;
      if (hiss > 0 && g > 0) {
        const a = hiss * 0.04;
        hl = this.hissHp[0]!.hp(this.hissLp[0]!.lp(this.hissRng.tri())) * a;
        hr = this.hissHp[1]!.hp(this.hissLp[1]!.lp(this.hissRng.tri())) * a;
      }
      l[i] = xl * mon + (yl + hl) * g;
      r[i] = xr * mon + (yr + hr) * g;
    }
  }

  snap(): void {
    snapAll(this.s);
    this.rec.setNow(this.rec.goal);
    this.speedGlide.setNow(this.targetSpeed());
    this.p = this.stopTarget;
    this.playGain = this.playing && this.loop.len ? 1 : 0;
  }

  reset(): void {
    this.hist.l.fill(0); this.hist.r.fill(0); this.loop.l.fill(0); this.loop.r.fill(0); this.loop.len = 0;
    this.t = 0; this.head = 0; this.cur = -TRAIL - 1; this.playGain = 0; this.xf = this.xfLen;
    this.ageL.clear(); this.ageR.clear(); this.reader.reset();
    for (const f of [...this.hissLp, ...this.hissHp]) f.clear();
  }
}

export const LOOPER: EffectDef = {
  type: 'looper', name: 'Tape looper',
  line: "yoyoy's tape looper: catch the last bars as a loop; speed, reverse, tape stop, scrub, overdub, and a loop that wears with every pass.",
  params: LOOPER_PARAMS, tail: 0, create: (sr) => new LooperDsp(sr),
};

/** Starting points, with why each is there. Values are only the params that differ from defaults. */
export const LOOPER_PRESETS: readonly { name: string; why: string; values: Readonly<Record<string, number>> }[] = [
  { name: 'Clean catch', why: 'A plain loop that holds forever with no wear, for building a part from a phrase you just played.', values: { decay: 1, age: 0, wow: 0, flutter: 0, hiss: 0 } },
  { name: 'Worn cassette', why: 'Each pass gets darker, softer and wobblier, so a loop slowly turns into a memory of itself.', values: { decay: 0.85, age: 0.6, wow: 0.4, flutter: 0.35, hiss: 0.25 } },
  { name: 'Half-speed dub', why: 'Plays the caught bars an octave down at half time, a heavy dub version under the live part.', values: { half: 1, decay: 1, age: 0.3, wow: 0.2 } },
  { name: 'Backspin', why: 'The loop runs backwards, a reversed answer to whatever was just played.', values: { reverse: 1, decay: 1, age: 0.1 } },
  { name: 'Slow stop', why: 'A long tape stop, set to throw at the end of a section and spin back on the next.', values: { stopTime: 2.5, decay: 1, age: 0.2 } },
  { name: 'Stretched tape', why: 'Half speed with the pitch kept, so the loop drags in time but stays in key.', values: { speed: 0.5, keepPitch: 1, decay: 1, age: 0.15 } },
];
