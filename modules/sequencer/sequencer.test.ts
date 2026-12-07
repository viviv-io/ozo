import { describe, expect, test } from 'bun:test';
import {
  arpOrder, type ArpMode, conditionPasses, createSequencer, engineTarget, ExternalClock, InternalClock, manualTimer,
  MIN_GAP, type NoteTarget, quantise, rateBeats, SCALE_CHOICES, type Sequencer, type SequencerOptions, swungBeat,
} from './index';
import { ARP_VECTORS } from './vectors';

// ---- Test rig: simulated time and a recording target ----------------------------------------------------------------

type Rec = { kind: 'on' | 'off'; note: number; at: number; vel?: number; slide?: boolean; target: string };

function recorder(name = 'main'): NoteTarget & { log: Rec[] } {
  const log: Rec[] = [];
  return {
    log,
    noteOn: (note, vel, at, info) => log.push({ kind: 'on', note, at, vel, slide: info?.slide, target: name }),
    noteOff: (note, at) => log.push({ kind: 'off', note, at, target: name }),
  };
}

function rig(opts: Partial<SequencerOptions> = {}) {
  let t = 0;
  const rec = recorder();
  const seq = createSequencer({ target: rec, now: () => t, timer: manualTimer(), ...opts });
  return {
    seq,
    rec,
    get t() { return t; },
    /** Move simulated time forward in 25 ms ticks (the scheduler's own period), as the browser timer would. */
    run(seconds: number, tick = 0.025) {
      const end = t + seconds;
      // Integer tick count from a fixed start, so the test's own clock does not drift either.
      const start = t;
      const n = Math.round(seconds / tick);
      for (let k = 1; k <= n; k++) {
        t = start + k * tick;
        seq.tick();
      }
      t = end;
    },
  };
}

const ons = (log: Rec[]) => log.filter((e) => e.kind === 'on');

/** Every note-on has a later (or same-time, for a retrigger) note-off, per target and note; nothing left sounding. */
function expectBalanced(log: Rec[]): void {
  const byKey = new Map<string, Rec[]>();
  for (const e of log) {
    const k = `${e.target}:${e.note}`;
    byKey.set(k, [...(byKey.get(k) ?? []), e]);
  }
  for (const [k, list] of byKey) {
    const sorted = [...list].sort((a, b) => a.at - b.at || (a.kind === b.kind ? 0 : a.kind === 'off' ? -1 : 1));
    let on = 0;
    for (const e of sorted) {
      on += e.kind === 'on' ? 1 : -1;
      if (on < 0 || on > 1) throw new Error(`${k}: ${on} sounding at ${e.at}`);
    }
    if (on !== 0) throw new Error(`${k}: left on`);
  }
}

function fullLane(note = 60, n = 16, extra: Record<string, unknown> = {}) {
  return { length: n, steps: Array.from({ length: n }, () => ({ on: true, note, gate: 50, ...extra })) };
}

// ---- Timing ---------------------------------------------------------------------------------------------------------

describe('timing', () => {
  for (const [bpm, rate, swing] of [[120, '1/16', 58], [174, '1/16', 66], [174, '1/8t', 54]] as const) {
    test(`10 minutes at ${bpm} BPM, ${rate}, swing ${swing}: every note on its ideal time`, () => {
      const r = rig({ bpm, pattern: { lanes: [{ ...fullLane(), rate }] } });
      r.seq.setSwing(swing);
      r.seq.start({ lead: 0.05 });
      r.run(600);
      r.seq.stop();
      const got = ons(r.rec.log);
      const d = rateBeats(rate);
      const expected = Math.ceil(((600 - 0.05) * bpm) / 60 / d);
      expect(got.length).toBeGreaterThanOrEqual(expected - 1);
      let max = 0;
      got.forEach((e, n) => {
        // Ideal written independently of the sequencer: start time plus beats times seconds per beat.
        const pair = Math.floor(n / 2);
        const beat = pair * 2 * d + (n % 2 ? (2 * d * swing) / 100 : 0);
        const ideal = 0.05 + (beat * 60) / bpm;
        max = Math.max(max, Math.abs(e.at - ideal));
      });
      console.log(`  ${bpm} BPM ${rate} swing ${swing}: ${got.length} notes, max timing error ${max.toExponential(2)} s`);
      expect(max).toBeLessThan(1e-9);
      expectBalanced(r.rec.log);
    });
  }

  test('gate length is the percent of the step', () => {
    const r = rig({ bpm: 120, pattern: { lanes: [fullLane(60, 4)] } });
    r.seq.start();
    r.run(2);
    r.seq.stop();
    const first = r.rec.log.filter((e) => e.note === 60);
    const on = first.find((e) => e.kind === 'on')!;
    const off = first.find((e) => e.kind === 'off' && e.at > on.at)!;
    expect(off.at - on.at).toBeCloseTo(0.125 * 0.5, 9); // 1/16 at 120 = 0.125 s, gate 50 %
  });

  test('tempo change takes effect after the notes already sent, without a jump', () => {
    const r = rig({ bpm: 120, pattern: { lanes: [fullLane(60, 16)] } });
    r.seq.start({ lead: 0 });
    r.run(5);
    r.seq.setTempo(150);
    r.run(5);
    r.seq.stop();
    const times = ons(r.rec.log).map((e) => e.at);
    const gaps = times.slice(1).map((t, i) => t - times[i]!);
    // Every gap is a 1/16 at 120 or at 150, except the one step that straddles the change (between the two), and
    // nothing is doubled.
    const odd = gaps.filter((g) => Math.min(Math.abs(g - 0.125), Math.abs(g - 0.1)) > 1e-9);
    expect(odd.length).toBeLessThanOrEqual(1);
    for (const g of odd) expect(g > 0.1 && g < 0.125).toBe(true);
    expect(gaps.filter((g) => Math.abs(g - 0.1) < 1e-9).length).toBeGreaterThan(40);
  });
});

// ---- External clock -------------------------------------------------------------------------------------------------

describe('external clock', () => {
  test('follows tempo changes and phase corrections: on the grid, in order, never twice', () => {
    const r = rig({ pattern: { lanes: [fullLane(60, 16)] } });
    const ext = new ExternalClock(120, 0, 0);
    const anchors = [{ ...ext.anchor }];
    ext.subscribe((c) => anchors.push({ ...c.anchor }));
    r.seq.follow(ext);
    r.seq.start();
    r.run(10);
    // The outside source (Generate's engine, Link) reports a new tempo and phase, applied after what was sent.
    ext.setTempo(140, r.seq.scheduler.horizon);
    r.run(10);
    ext.sync(ext.beatAt(r.seq.scheduler.horizon) + 0.003, r.seq.scheduler.horizon, 100);
    r.run(10);
    // Jitter within tolerance changes nothing.
    expect(ext.sync(ext.beatAt(r.t) + 0.0001, r.t)).toBe(false);
    r.run(10);
    r.seq.stop();
    const got = ons(r.rec.log);
    for (let i = 1; i < got.length; i++) expect(got[i]!.at).toBeGreaterThan(got[i - 1]!.at);
    for (const e of got) {
      const a = [...anchors].reverse().find((x) => x.time <= e.at + 1e-12)!;
      const beat = a.beat + ((e.at - a.time) * a.bpm) / 60;
      // Every note on a 1/16 of the followed clock's beats (a phase correction moves the times, not the grid).
      const steps = beat / 0.25;
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
    }
    expect(r.seq.clock.bpm).toBe(100);
    expectBalanced(r.rec.log);
  });

  test('a phase jump ahead mid-window skips late steps instead of bunching or doubling them', () => {
    const r = rig({ pattern: { lanes: [fullLane(60, 16)] } });
    const ext = new ExternalClock(120, 0, 0);
    r.seq.follow(ext);
    r.seq.start();
    r.run(2);
    ext.sync(ext.beatAt(r.t) + 1.1, r.t); // the source jumps a beat ahead, applied now
    r.run(2);
    r.seq.stop();
    const times = ons(r.rec.log).map((e) => e.at);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThan(0.01);
    expectBalanced(r.rec.log);
  });

  test('track() follows another clock (Generate) and back to internal without a jump', () => {
    const generate = new InternalClock(128, 0, 0);
    const ext = new ExternalClock();
    ext.track(generate);
    expect(ext.bpm).toBe(128);
    const r = rig({ pattern: { lanes: [fullLane(60, 16)] } });
    r.seq.follow(ext);
    r.seq.start({ quantize: 4 });
    r.run(4);
    generate.setTempo(132, r.seq.scheduler.horizon);
    expect(ext.bpm).toBe(132);
    r.run(4);
    const beforeSwitch = r.seq.clock.beatAt(r.seq.scheduler.horizon);
    r.seq.follow(null);
    expect(r.seq.clock.beatAt(r.seq.scheduler.horizon)).toBeCloseTo(beforeSwitch, 9);
    r.run(4);
    r.seq.stop();
    const times = ons(r.rec.log).map((e) => e.at);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThan(0.1);
    expectBalanced(r.rec.log);
  });
});

// ---- Arp ------------------------------------------------------------------------------------------------------------

describe('arp', () => {
  test('orders for each mode and octave count (vectors drafted by a local model, reviewed)', () => {
    for (const v of ARP_VECTORS) {
      expect({ ...v, got: arpOrder(v.pressed, v.mode, v.octaves).map((s) => s[0]) }).toEqual({ ...v, got: v.expect });
    }
  });

  test('chord mode plays all held notes each step, one octave per step', () => {
    expect(arpOrder([67, 60, 64], 'chord', 2)).toEqual([[60, 64, 67], [72, 76, 79]]);
  });

  test('single note and duplicates', () => {
    expect(arpOrder([60], 'up-down', 1)).toEqual([[60]]);
    expect(arpOrder([60, 60, 64], 'up', 1)).toEqual([[60], [64]]);
    expect(arpOrder([], 'up', 3)).toEqual([]);
  });

  const play = (mode: ArpMode, octaves: number, pressed: number[], seconds = 2, extra = {}) => {
    const r = rig({ bpm: 120, arp: { mode, octaves, rate: '1/16', gate: 50, ...extra } });
    for (const n of pressed) r.seq.arp.press(n, 0.5);
    r.seq.start({ lead: 0 });
    r.run(seconds);
    r.seq.stop();
    return r;
  };

  test('plays the cycle in order on the grid', () => {
    const r = play('up-down', 2, [64, 60, 67]);
    const notes = ons(r.rec.log).map((e) => e.note);
    expect(notes.slice(0, 12)).toEqual([60, 64, 67, 72, 76, 79, 76, 72, 67, 64, 60, 64]);
    expectBalanced(r.rec.log);
  });

  test('random mode is seeded and reproducible, and only plays held notes', () => {
    const a = ons(play('random', 2, [60, 63, 67], 4, { seed: 7 }).rec.log).map((e) => e.note);
    const b = ons(play('random', 2, [60, 63, 67], 4, { seed: 7 }).rec.log).map((e) => e.note);
    const c = ons(play('random', 2, [60, 63, 67], 4, { seed: 8 }).rec.log).map((e) => e.note);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(new Set(a)).toEqual(new Set([60, 63, 67, 72, 75, 79]));
  });

  test('velocity from played or fixed', () => {
    expect(ons(play('up', 2, [60]).rec.log).every((e) => e.vel === 0.5)).toBe(true);
    expect(ons(play('up', 1, [60], 1, { velocity: 0.9 }).rec.log).every((e) => e.vel === 0.9)).toBe(true);
  });

  test('ratchets: repeats split the step evenly; a per-step pattern cycles', () => {
    const r = play('up', 1, [60], 1, { ratchet: 3 });
    const t = ons(r.rec.log).map((e) => e.at);
    expect(t[1]! - t[0]!).toBeCloseTo(0.125 / 3, 9);
    expect(t[3]! - t[0]!).toBeCloseTo(0.125, 9);
    expectBalanced(r.rec.log);
    const p = play('up', 1, [60], 1, { ratchets: [1, 2] });
    const tp = ons(p.rec.log).map((e) => e.at);
    expect(tp.slice(0, 4).map((x) => +x.toFixed(6))).toEqual([0, 0.125, 0.1875, 0.25]);
  });

  test('latch keeps notes after key-up; a new chord replaces once all keys were up; latch off stops them', () => {
    const r = rig({ bpm: 120, arp: { latch: true, gate: 50 } });
    r.seq.arp.press(60);
    r.seq.arp.press(64);
    r.seq.arp.release(60);
    r.seq.arp.release(64);
    r.seq.start({ lead: 0 });
    r.run(1);
    expect(r.seq.arp.held).toEqual([60, 64]);
    r.seq.arp.press(62); // all keys were up: replaces
    expect(r.seq.arp.held).toEqual([62]);
    r.seq.arp.press(65); // still holding 62: adds
    expect(r.seq.arp.held).toEqual([62, 65]);
    r.seq.arp.release(62);
    r.seq.arp.release(65);
    r.run(1);
    const before = ons(r.rec.log).length;
    r.seq.arp.set({ latch: false });
    expect(r.seq.arp.held).toEqual([]);
    expect(r.seq.scheduler.sounding.filter((s) => s.source === 'arp')).toEqual([]);
    r.run(1);
    expect(ons(r.rec.log).length).toBe(before);
    r.seq.stop();
    expectBalanced(r.rec.log);
  });
});

// ---- Steps ----------------------------------------------------------------------------------------------------------

describe('steps', () => {
  test('scale lock: nearest scale note, ties go down, across several scales', () => {
    // C major: C# is between C and D, the tie goes down to C; F# goes down to F.
    expect(quantise(61, 0, 'major')).toBe(60);
    expect(quantise(66, 0, 'major')).toBe(65);
    expect(quantise(64, 0, 'major')).toBe(64);
    // A natural minor (root 9): G# to G (tie), C# to C, A# to A.
    expect(quantise(68, 9, 'minor')).toBe(67);
    expect(quantise(61, 9, 'minor')).toBe(60);
    expect(quantise(70, 9, 'minor')).toBe(69);
    // C minor pentatonic (C Eb F G Bb): D to Eb (nearer); E is between Eb and F, the tie goes down; F# to F; A to Bb.
    expect(quantise(62, 0, 'minor-pentatonic')).toBe(63);
    expect(quantise(64, 0, 'minor-pentatonic')).toBe(63);
    expect(quantise(66, 0, 'minor-pentatonic')).toBe(65);
    expect(quantise(69, 0, 'minor-pentatonic')).toBe(70);
    // D dorian (D E F G A B C) is C major's notes: same answers as C major.
    for (let n = 48; n < 72; n++) expect(quantise(n, 2, 'dorian')).toBe(quantise(n, 0, 'major'));
    // Every result of every Keys-page scale is in the scale.
    for (const s of SCALE_CHOICES) for (let n = 40; n < 80; n++) {
      const q = quantise(n, 5, s.id);
      expect(Math.abs(q - n)).toBeLessThanOrEqual(3);
      expect(quantise(q, 5, s.id)).toBe(q);
    }
  });

  test('scale lock applies to a lane after transpose', () => {
    const r = rig({ bpm: 120, pattern: { scale: { root: 0, scale: 'major' }, lanes: [{ ...fullLane(60, 4), transpose: 1 }] } });
    r.seq.start();
    r.run(1);
    r.seq.stop();
    expect(new Set(ons(r.rec.log).map((e) => e.note))).toEqual(new Set([60]));
  });

  test('probability 0.25 over 10 000 steps is within 2 % and the same every run', () => {
    const count = (seed: number) => {
      const r = rig({ bpm: 300, pattern: { seed, lanes: [fullLane(60, 16, { probability: 0.25, gate: 10 })] } });
      r.seq.start({ lead: 0 });
      // 1/16 at 300 BPM = 0.05 s per step: 10 000 steps in 500 s.
      r.run(500);
      r.seq.stop();
      return ons(r.rec.log);
    };
    const a = count(3);
    const b = count(3);
    expect(a.map((e) => e.at)).toEqual(b.map((e) => e.at));
    expect(Math.abs(a.length / 10000 - 0.25)).toBeLessThan(0.02);
    const c = count(4);
    expect(Math.abs(c.length / 10000 - 0.25)).toBeLessThan(0.02);
    expect(c.map((e) => e.at)).not.toEqual(a.map((e) => e.at));
  });

  test('conditions: every 4th bar plays on bars 4, 8, 12; offset, first and not-first', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 12].filter((b) => conditionPasses({ every: 4 }, b, false))).toEqual([4, 8, 12]);
    expect([1, 2, 3, 4, 5, 9].filter((b) => conditionPasses({ every: 4, offset: 1 }, b, false))).toEqual([1, 5, 9]);
    expect(conditionPasses('first', 1, false) && !conditionPasses('first', 2, false)).toBe(true);
    expect(!conditionPasses('not-first', 1, false) && conditionPasses('not-first', 2, false)).toBe(true);
    expect(conditionPasses('fill', 3, true) && !conditionPasses('fill', 3, false)).toBe(true);

    const r = rig({ bpm: 120, pattern: { lanes: [{ length: 4, steps: [{ on: true, note: 60, condition: { every: 4 } }] }] } });
    const bars: number[] = [];
    r.seq.on((e) => { if (e.type === 'step' && e.step.played) bars.push(e.step.bar); });
    r.seq.start();
    r.run(16); // 4 steps of 1/16 = one beat per pass: 32 passes
    r.seq.stop();
    expect(bars.slice(0, 4)).toEqual([4, 8, 12, 16]);
    expect(ons(r.rec.log).length).toBe(bars.length);
  });

  test('slide: the next note starts before the slid note ends, and carries the slide flag', () => {
    const r = rig({
      bpm: 120,
      pattern: { lanes: [{ length: 2, steps: [{ on: true, note: 60, slide: true }, { on: true, note: 62 }] }] },
    });
    r.seq.start({ lead: 0 });
    r.run(0.5);
    r.seq.stop();
    const on62 = r.rec.log.find((e) => e.kind === 'on' && e.note === 62)!;
    const off60 = r.rec.log.find((e) => e.kind === 'off' && e.note === 60)!;
    expect(on62.slide).toBe(true);
    expect(off60.at).toBeGreaterThan(on62.at);
    expect(off60.at - on62.at).toBeCloseTo(0.125 * 0.1, 9);
    expect(r.rec.log.find((e) => e.kind === 'on' && e.note === 60)!.slide).toBeUndefined();
    expectBalanced(r.rec.log);
  });

  test('slide onto the same note ties instead of retriggering', () => {
    const r = rig({ bpm: 120, pattern: { lanes: [{ length: 4, steps: [{ on: true, note: 60, slide: true }, { on: true, note: 60 }] }] } });
    r.seq.start({ lead: 0 });
    r.run(0.3);
    r.seq.stop();
    expect(ons(r.rec.log).length).toBe(1);
    expectBalanced(r.rec.log);
  });

  test('lane ratchet and accent', () => {
    const r = rig({ bpm: 120, pattern: { accent: 0.2, lanes: [{ length: 1, steps: [{ on: true, note: 60, velocity: 0.5, accent: true, ratchet: 2, gate: 50 }] }] } });
    r.seq.start({ lead: 0 });
    r.run(0.2);
    r.seq.stop();
    const o = ons(r.rec.log);
    expect(o[1]!.at - o[0]!.at).toBeCloseTo(0.0625, 9);
    expect(o[0]!.vel).toBeCloseTo(0.7, 9);
    expectBalanced(r.rec.log);
  });

  test('lanes each go to their own target', () => {
    let t = 0;
    const main = recorder('main');
    const bass = recorder('bass');
    const seq = createSequencer({
      target: main, targets: { bass }, now: () => t, timer: manualTimer(),
      pattern: { lanes: [{ ...fullLane(60, 4) }, { ...fullLane(36, 4), target: 'bass', rate: '1/8' }] },
    });
    seq.start();
    for (let k = 0; k < 40; k++) { t += 0.025; seq.tick(); }
    seq.stop();
    expect(new Set(ons(main.log).map((e) => e.note))).toEqual(new Set([60]));
    expect(new Set(ons(bass.log).map((e) => e.note))).toEqual(new Set([36]));
    expectBalanced(main.log);
    expectBalanced(bass.log);
  });

  test('JSON save and load round-trips', () => {
    const r = rig({ pattern: { scale: { root: 2, scale: 'dorian' }, lanes: [fullLane(60, 16, { condition: { every: 2, offset: 1 }, slide: true })] } });
    const json = JSON.stringify(r.seq.state());
    const r2 = rig();
    r2.seq.load(JSON.parse(json));
    expect(r2.seq.state()).toEqual(JSON.parse(json));
    r2.seq.steps.load(JSON.stringify(r.seq.steps.toJSON()));
    expect(r2.seq.steps.toJSON()).toEqual(r.seq.steps.toJSON());
  });
});

// ---- No hanging notes -----------------------------------------------------------------------------------------------

describe('no hanging notes', () => {
  const busy = (): ReturnType<typeof rig> => {
    const r = rig({
      bpm: 140,
      arp: { mode: 'up-down', octaves: 3, gate: 190, ratchets: [1, 3, 2] },
      pattern: { lanes: [fullLane(48, 16, { gate: 180 }), { ...fullLane(72, 7, { gate: 150, slide: true }), rate: '1/8t' }] },
    });
    r.seq.arp.press(60);
    r.seq.arp.press(63);
    r.seq.arp.press(67);
    r.seq.start();
    r.run(3.013);
    return r;
  };
  const sid = (seq: Sequencer) => seq.steps.pattern.lanes.map((l) => l.id);

  test('stop', () => {
    const r = busy();
    r.seq.stop();
    expect(r.seq.scheduler.sounding.length).toBe(0);
    expectBalanced(r.rec.log);
  });

  test('pattern change', () => {
    const r = busy();
    r.seq.steps.load({ lanes: [fullLane(50, 3)] });
    r.run(1.01);
    r.seq.stop();
    expectBalanced(r.rec.log);
  });

  test('transpose', () => {
    const r = busy();
    r.seq.steps.setLane(sid(r.seq)[0]!, { transpose: 5 });
    r.seq.arp.set({ transpose: -12 });
    r.run(1.01);
    r.seq.stop();
    expectBalanced(r.rec.log);
  });

  test('latch off', () => {
    const r = busy();
    r.seq.arp.set({ latch: true });
    r.seq.arp.release(60);
    r.seq.arp.release(63);
    r.seq.arp.release(67);
    r.run(1.01);
    r.seq.arp.set({ latch: false });
    r.run(1.01);
    r.seq.stop();
    expectBalanced(r.rec.log);
  });

  test('lane removal, rate change and panic', () => {
    const r = busy();
    r.seq.steps.removeLane(sid(r.seq)[1]!);
    r.run(0.51);
    r.seq.steps.setLane(sid(r.seq)[0]!, { rate: '1/32' });
    r.seq.arp.set({ rate: '1/8d' });
    r.run(0.51);
    r.seq.panic();
    r.run(0.51);
    r.seq.stop();
    expectBalanced(r.rec.log);
  });

  test('a note scheduled ahead and stopped before it starts still gets its note-off after its note-on', () => {
    const r = rig({ bpm: 120, pattern: { lanes: [fullLane(60, 4)] } });
    r.seq.start({ lead: 0.1 });
    r.seq.stop(); // the first note-on (at 0.1) was already sent
    const on = r.rec.log.find((e) => e.kind === 'on')!;
    const off = r.rec.log.find((e) => e.kind === 'off')!;
    expect(off.at).toBeCloseTo(on.at + MIN_GAP, 12);
    expectBalanced(r.rec.log);
  });
});

// ---- Engine adapter -------------------------------------------------------------------------------------------------

describe('engine adapter', () => {
  test('engines with a context get the time; engines without get a timer', () => {
    const calls: string[] = [];
    const engine = {
      context: { currentTime: 1 },
      noteOn: (n: number, v?: number, at?: number) => calls.push(`on ${n} ${at}`),
      noteOff: (n: number, at?: number) => calls.push(`off ${n} ${at}`),
      allOff: () => calls.push('all'),
    };
    const timed = engineTarget(engine);
    timed.noteOn(60, 0.8, 1.5);
    timed.noteOff(60, 1.6);
    expect(calls).toEqual(['on 60 1.5', 'off 60 1.6']);

    calls.length = 0;
    const timers: { fn: () => void; ms: number }[] = [];
    const plain = engineTarget(
      { noteOn: engine.noteOn, noteOff: engine.noteOff, allOff: engine.allOff },
      { now: () => 1, setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: () => {} },
    );
    plain.noteOn(60, 0.8, 1.5);
    plain.noteOff(60, 1.0);
    expect(calls).toEqual(['off 60 undefined']);
    expect(timers[0]!.ms).toBeCloseTo(500, 6);
    timers[0]!.fn();
    expect(calls).toEqual(['off 60 undefined', 'on 60 undefined']);
  });
});

describe('clock maths', () => {
  test('swing pairs and rates', () => {
    expect(rateBeats('1/16')).toBe(0.25);
    expect(rateBeats('1/8t')).toBeCloseTo(1 / 3, 12);
    expect(rateBeats('1/4d')).toBe(1.5);
    expect(swungBeat(1, 0.25, 50)).toBe(0.25);
    expect(swungBeat(1, 0.25, 75)).toBe(0.375);
    expect(swungBeat(2, 0.25, 75)).toBe(0.5);
    const c = new InternalClock(120, 10, 0);
    c.setTempo(60, 11); // beat 2 at 11 s
    expect(c.beatAt(12)).toBeCloseTo(3, 12);
    expect(c.timeAt(2)).toBeCloseTo(11, 12);
  });
});
