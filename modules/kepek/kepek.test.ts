// kepek: timing per seed, the locked grids (tuplets and odd meters at several tempos), polymeter cycles, the rate cap
// near the centre, the centre rules, MIDI export read back, and the tikit Source adapter.
import { describe, expect, test } from 'bun:test';
import { InternalClock, Scheduler, manualTimer, type NoteTarget } from '../sequencer';
import { readMidi } from '../capture/core/midi';
import { kepekMidi, notesToMidi } from './midi';
import { PRESETS, presetState } from './presets';
import { KepekSource } from './source';
import { Song, chainStates, renderSong, sectionAt } from './song';
import { onMotion, publishMotion } from './motion';
import {
  type KepekState, MOTION_TARGET, Well, angleAt, gateCount, gridStep, lapBeats, makeSegment, normalise, polymeterCycle, radiusAt, readout, render, ringLabel,
} from './well';

const ring = (gates: number, num: number, den: number, outer = 1, lapBars = 1) => ({ outer, gates, meter: { num, den }, lapBars, note: 60 });
const one = (p: Partial<KepekState> & { gates?: number; num?: number; den?: number; fall?: number; speed?: number; kepler?: number; maxRate?: number; capMode?: 'roll' | 'drone' }): KepekState => normalise({
  version: 1, bpm: p.bpm ?? 120, seed: p.seed ?? 1, time: p.time ?? 'gravity', morph: p.morph ?? 0.5,
  wells: [{ rings: [ring(p.gates ?? 4, p.num ?? 4, p.den ?? 4)], hole: 0.05, kepler: p.kepler ?? 1, pitchFrom: 'ring', root: 57, scale: 'minor', centre: 'vanish', gate: 0.5, maxRate: p.maxRate ?? 8, capMode: p.capMode ?? 'roll' }],
  coins: p.coins ?? [{ id: 'a', target: 'x', r: 0.9, theta: 0.01, speed: p.speed ?? 1, mass: 1, fall: p.fall ?? 0 }],
});

describe('closed-form flight', () => {
  test('the angle inverts exactly and the radius falls linearly', () => {
    for (const k of [0, 0.75, 1, 1.5]) {
      const s = makeSegment('c', 0, 2, 0.9, 0.1, 0.25, 0.05, k, 0.05);
      expect(radiusAt(s, 4)).toBeCloseTo(0.8, 12);
      const a = angleAt(s, 5);
      expect(a).toBeGreaterThan(0.1 + 0.25 * 3 - 1e-9); // never slower than at the start
      expect(s.end).toBeCloseTo(2 + 0.85 / 0.05, 9);
    }
  });

  test('a stable orbit keeps its speed', () => {
    const s = makeSegment('c', 0, 0, 0.5, 0, 0.25, 0, 1.5, 0.05);
    expect(angleAt(s, 8)).toBeCloseTo(2, 12);
    expect(s.end).toBe(Infinity);
  });
});

describe('deterministic per seed', () => {
  test('same state, same notes, however the windows are sliced', () => {
    for (const p of PRESETS) {
      const whole = renderSong(p.state, 64);
      const w = new Song(p.state);
      const parts = [] as typeof whole;
      for (let b = 0.37; b < 64 + 0.37; b += 0.37) parts.push(...w.take(Math.min(64, b)));
      const key = (n: (typeof whole)[number]) => `${n.beat.toFixed(9)} ${n.note} ${n.target} ${n.kind}`;
      expect(parts.map(key)).toEqual(whole.map(key));
      expect(renderSong(p.state, 64)).toEqual(whole);
      expect(whole.length, p.name).toBeGreaterThan(0);
    }
  });

  test('chance gates follow the seed', () => {
    const s = (seed: number) => ({ ...one({ seed, gates: 8 }), wells: [{ ...one({}).wells[0]!, rings: [{ ...ring(8, 4, 4), chance: 0.5 }] }] });
    const a = render(s(1), 64).map((n) => n.beat), b = render(s(1), 64).map((n) => n.beat), c = render(s(2), 64).map((n) => n.beat);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });
});

describe('locked time lands on the grid', () => {
  const cases: [number, number, number, number][] = [
    // gates, meter num, den, lap bars
    [5, 4, 4, 1], [3, 4, 4, 1], [7, 8, 8, 1], [7, 7, 8, 1], [5, 5, 4, 1], [11, 11, 16, 1], [9, 4, 4, 2], [6, 4, 4, 1],
  ];
  for (const bpm of [90, 120, 137, 174]) {
    test(`${bpm} BPM: tuplets and odd meters`, () => {
      for (const [gates, num, den, lapBars] of cases) {
        const st = one({ bpm, gates, num, den, time: 'locked' });
        st.wells[0]!.rings = [ring(gates, num, den, 1, lapBars)];
        const step = gridStep(st.wells[0]!.rings[0]!);
        expect(step).toBeCloseTo((num * 4 * lapBars) / den / gates, 12);
        const notes = render(st, 32);
        expect(notes.length).toBeGreaterThan(4);
        for (const n of notes) {
          const slot = n.beat / step;
          expect(Math.abs(slot - Math.round(slot))).toBeLessThan(1e-9);
          // in seconds at this tempo, on the grid to the sample
          const sec = (n.beat * 60) / bpm, grid = (Math.round(slot) * step * 60) / bpm;
          expect(Math.abs(sec - grid) * 48000).toBeLessThan(0.01);
        }
        // a stable orbit plays every slot once, in order
        const slots = notes.map((n) => Math.round(n.beat / step));
        expect(new Set(slots).size).toBe(slots.length);
      }
    });
  }

  test('a falling coin still lands on the grid, and never twice in one slot', () => {
    const st = one({ time: 'locked', gates: 7, num: 7, den: 8, fall: 0.2, maxRate: 16 });
    const step = gridStep(st.wells[0]!.rings[0]!);
    const notes = render(st, 40).filter((n) => n.kind !== 'fill');
    for (const n of notes) expect(Math.abs(n.beat / step - Math.round(n.beat / step))).toBeLessThan(1e-9);
    const slots = notes.map((n) => Math.round(n.beat / step));
    expect(new Set(slots).size).toBe(slots.length);
  });

  test('morph sits between gravity and locked', () => {
    const base = { gates: 5, fall: 0.1 };
    const g = render(one({ ...base, time: 'gravity' }), 8)[3]!.beat;
    const l = render(one({ ...base, time: 'locked' }), 8);
    const m = render(one({ ...base, time: 'morph', morph: 0.25 }), 8)[3]!.beat;
    expect(Number.isFinite(g) && Number.isFinite(m)).toBe(true);
    expect(l.length).toBeGreaterThan(0);
    const step = gridStep(one(base).wells[0]!.rings[0]!);
    const snapped = Math.round(g / step) * step;
    expect(m).toBeCloseTo(g + (snapped - g) * 0.25, 9);
  });
});

describe('polymeter', () => {
  test('cycle lengths are the least common multiple of the laps', () => {
    expect(polymeterCycle([ring(5, 4, 4), ring(7, 4, 4)])).toBe(4);
    expect(polymeterCycle([ring(7, 7, 8), ring(4, 4, 4)])).toBe(28); // 8 bars of 7/8 = 7 bars of 4/4
    expect(polymeterCycle([ring(11, 11, 16), ring(4, 4, 4)])).toBe(44);
    expect(polymeterCycle([ring(5, 5, 4), ring(7, 7, 8), ring(4, 4, 4)])).toBe(140);
    expect(polymeterCycle([ring(3, 3, 4), ring(4, 4, 4, 1, 2)])).toBe(24);
    expect(lapBeats(ring(7, 7, 8))).toBe(3.5);
  });

  test('two locked orbits repeat exactly after the cycle', () => {
    const st = presetState('Odd 7/8 groove');
    const cyc = polymeterCycle(st.wells[0]!.rings);
    expect(cyc).toBe(28);
    const notes = render({ ...st, wells: [{ ...st.wells[0]!, rings: st.wells[0]!.rings.map((r) => ({ ...r, chance: 1 })) }] }, cyc * 3);
    const first = notes.filter((n) => n.beat < cyc).map((n) => `${(n.beat).toFixed(6)} ${n.note}`);
    const second = notes.filter((n) => n.beat >= cyc && n.beat < 2 * cyc).map((n) => `${(n.beat - cyc).toFixed(6)} ${n.note}`);
    expect(second).toEqual(first);
  });

  test('labels and the readout', () => {
    expect(ringLabel(ring(7, 7, 8))).toBe('7/8');
    expect(ringLabel(ring(5, 4, 4))).toBe('5:4 in 4/4');
    const st = presetState('Orbit 5:7');
    const r = readout(st, [{ r: 0.8, well: 0 }, { r: 0.4, well: 0 }]);
    expect(r.text).toContain('5:4');
    expect(r.text).toContain('7:4');
    expect(r.cycle).toBe(4);
    expect(gateCount(st.wells[0]!.rings[0]!)).toBe(5);
  });
});

describe('the rate cap near the centre', () => {
  test('a coin spiralling in never fires faster than the cap (roll)', () => {
    const st = one({ gates: 16, fall: 0.5, speed: 2, kepler: 1, maxRate: 8 });
    st.wells[0]!.centre = 'loop';
    const notes = render(st, 64).filter((n) => n.kind !== 'fill');
    const beats = notes.map((n) => n.beat);
    for (let i = 1; i < beats.length; i++) expect(beats[i]! - beats[i - 1]!).toBeGreaterThan(1 / 8 - 1e-9);
    expect(notes.length).toBeLessThanOrEqual(64 * 8 + 1);
    expect(notes.some((n) => n.kind === 'roll')).toBe(true);
  });

  test('drone: one held note instead of a flood', () => {
    const st = one({ gates: 16, fall: 0.5, speed: 2, kepler: 1, maxRate: 4, capMode: 'drone' });
    const notes = render(st, 32);
    expect(notes.filter((n) => n.kind === 'drone').length).toBe(1);
    const drone = notes.find((n) => n.kind === 'drone')!;
    expect(notes.filter((n) => n.kind === 'gate' || n.kind === 'roll').every((n) => n.beat < drone.beat)).toBe(true);
  });

  test('without a cap the count would run away; with it, it stays bounded at any tempo', () => {
    for (const maxRate of [2, 4, 16]) {
      const st = one({ gates: 32, fall: 1, speed: 4, kepler: 1, maxRate });
      st.wells[0]!.centre = 'loop';
      expect(render(st, 32).length).toBeLessThanOrEqual(32 * maxRate + 8);
    }
  });
});

describe('centre rules', () => {
  test('vanish ends with a fill and the coin is gone', () => {
    const notes = render(one({ fall: 1 }), 32);
    expect(notes.filter((n) => n.kind === 'fill').length).toBe(4);
    expect(notes[notes.length - 1]!.kind).toBe('fill');
  });

  test('loop respawns at the rim', () => {
    const st = one({ fall: 1 });
    st.wells[0]!.centre = 'loop';
    const w = new Well(st);
    w.take(6);
    expect(w.takeTraces().some((t) => t.kind === 'loop')).toBe(true);
    expect(w.positions(4)[0]!.r).toBeCloseTo(0.9 - 0.25 * (4 - 3.4), 9);
  });

  test('wormhole hands the coin to the other well and its engine', () => {
    const notes = render(presetState('Wormhole relay'), 64);
    expect(new Set(notes.map((n) => n.target))).toEqual(new Set(['three-osc', 'macro-osc']));
    expect(new Set(notes.map((n) => n.well))).toEqual(new Set([0, 1]));
  });

  test('merge: two coins become one chord on both engines', () => {
    const w = new Well(presetState('Binary star'));
    const notes = w.take(160);
    expect(w.takeTraces().some((t) => t.kind === 'merge')).toBe(true);
    const merged = notes.filter((n) => n.kind === 'merge');
    expect(merged.length).toBeGreaterThan(0);
    expect(new Set(merged.map((n) => n.target))).toEqual(new Set(['wavetable', 'additive']));
    const first = merged[0]!.beat;
    expect(merged.filter((n) => Math.abs(n.beat - first) < 1e-9).length).toBe(6); // three notes, two engines
  });
});

describe('MIDI export', () => {
  test('reads back: notes, times and tempo', () => {
    const st = presetState('Orbit 5:7');
    const bytes = kepekMidi(st, 4);
    const back = readMidi(bytes);
    expect(back.bpm).toBeCloseTo(108, 3);
    const ons = back.events.filter((e) => (e.data[0]! & 0xf0) === 0x90 && e.data[2]! > 0);
    const notes = render(st, 16);
    expect(ons.length).toBe(notes.length);
    const want = notes.map((n) => (n.beat * 60) / 108);
    ons.forEach((e, i) => expect(Math.abs(e.t - want[i]!)).toBeLessThan(0.005));
    expect(ons.map((e) => e.data[1])).toEqual(notes.map((n) => n.note));
  });

  test('each engine gets its own channel', () => {
    const bytes = notesToMidi(render(presetState('Wormhole relay'), 64), 118, 'kepek');
    const chans = new Set(readMidi(bytes).events.filter((e) => (e.data[0]! & 0xf0) === 0x90).map((e) => e.data[0]! & 0x0f));
    expect(chans.size).toBe(2);
  });
});

describe('as a tikit source', () => {
  test('notes go out on the audio clock with lookahead, every one once, at its exact time', () => {
    let now = 0;
    const got: { note: number; at: number; t: string }[] = [];
    const rec = (t: string): NoteTarget => ({ noteOn: (note, _v, at) => got.push({ note, at, t }), noteOff() {} });
    const clock = new InternalClock(120, 0, 0);
    const sched = new Scheduler({ now: () => now, clock, target: rec('default'), targets: { 'macro-osc': rec('macro-osc'), 'three-osc': rec('three-osc') }, timer: manualTimer() });
    const st = presetState('Orbit 5:7');
    const src = new KepekSource(st);
    sched.add(src);
    sched.start(0);
    for (; now < 8; now += 0.025) sched.tick();
    const want = render({ ...st, bpm: 120 }, 15.5).map((n) => ({ at: n.beat * 0.5, note: n.note }));
    const heard = got.filter((g) => g.at < 7.75).sort((a, b) => a.at - b.at || a.note - b.note);
    expect(heard.length).toBe(want.length);
    heard.forEach((g, i) => { expect(g.at).toBeCloseTo(want[i]!.at, 9); expect(g.note).toBe(want[i]!.note); });
    expect(new Set(heard.map((g) => g.t))).toEqual(new Set(['macro-osc', 'three-osc']));
  });
});

describe('step components (gate rules)', () => {
  const ruled = (rules: NonNullable<ReturnType<typeof ring> & { rules?: unknown }>['rules'] | Record<number, object>) => {
    const st = one({ time: 'locked', gates: 4, maxRate: 32 });
    st.wells[0]!.rings = [{ ...ring(4, 4, 4), rules: rules as never }];
    st.coins[0]!.theta = 0;
    return st;
  };
  test('ratchet: three hits in the step', () => {
    const notes = render(ruled({ 1: { ratchet: 3 } }), 8);
    expect(notes.filter((n) => n.kind === 'ratchet').length).toBe(2 * 2); // two laps, two extra hits each
    const g1 = notes.filter((n) => n.gate === 1 && n.beat < 4).map((n) => n.beat);
    expect(g1.map((b) => +(b - g1[0]!).toFixed(6))).toEqual([0, 0.333333, 0.666667]);
  });
  test('every second lap, first lap only', () => {
    const notes = render(ruled({ 2: { every: { n: 2 } }, 3: { firstOnly: true } }), 16);
    const laps = (g: number) => notes.filter((n) => n.gate === g).map((n) => Math.floor(n.beat / 4) + 1);
    expect(laps(2)).toEqual([2, 4]);
    expect(laps(3)).toEqual([1]);
    expect(laps(0)).toEqual([1, 2, 3, 4]);
  });
  test('random scale notes follow the seed and stay in the scale', () => {
    const a = render(ruled({ 1: { random: true } }), 32).filter((n) => n.gate === 1).map((n) => n.note);
    const b = render(ruled({ 1: { random: true } }), 32).filter((n) => n.gate === 1).map((n) => n.note);
    expect(a).toEqual(b);
    const pcs = new Set([0, 2, 3, 5, 7, 8, 10].map((x) => (57 + x) % 12));
    for (const n of a) expect(pcs.has(n % 12)).toBe(true);
    expect(new Set(a).size).toBeGreaterThan(1);
  });
  test('jump: after gate 2 the next gate is gate 0', () => {
    const notes = render(ruled({ 2: { jump: 0 } }), 12).map((n) => n.gate);
    expect(notes.slice(0, 6)).toEqual([0, 1, 2, 0, 1, 2]);
  });
  test('pulse repeats until the next gate; locks ride on the note', () => {
    const notes = render(ruled({ 1: { pulse: true, locks: { 'filter.cutoff': 4000 } } }), 4);
    expect(notes.filter((n) => n.kind === 'pulse').length).toBeGreaterThan(2);
    expect(notes.find((n) => n.gate === 1)!.locks).toEqual({ 'filter.cutoff': 4000 });
  });
});

describe('per-ring length and speed', () => {
  test('a ring at 2x laps twice as fast; polymeter counts it', () => {
    expect(lapBeats({ ...ring(4, 4, 4), speed: 2 })).toBe(2);
    expect(lapBeats({ ...ring(4, 4, 4), speed: 0.25 })).toBe(16);
    expect(polymeterCycle([{ ...ring(5, 5, 4), speed: 2 }, ring(4, 4, 4)])).toBe(20);
    expect(polymeterCycle([{ ...ring(3, 3, 4), speed: 0.75 }, ring(4, 4, 4)])).toBe(4);
    const st = one({ time: 'locked', gates: 64 });
    expect(gateCount(st.wells[0]!.rings[0]!)).toBe(64);
  });
});

describe('pattern chaining', () => {
  test('sections play in order, change on the bar and loop round', () => {
    const st = presetState('Song: fall, orbit, break');
    const states = chainStates(st);
    expect(states.map((s) => s.bars)).toEqual([4, 8, 8]);
    expect(sectionAt(states, 0, 15.9).index).toBe(0);
    expect(sectionAt(states, 0, 16).index).toBe(1);
    expect(sectionAt(states, 0, 48).index).toBe(2);
    expect(sectionAt(states, 0, 80).index).toBe(0);
    const notes = renderSong(st, 160);
    const targets = (a: number, b: number) => new Set(notes.filter((n) => n.beat >= a && n.beat < b).map((n) => n.target));
    expect(targets(0, 16)).toEqual(new Set(['drums']));
    expect(targets(16, 48)).toEqual(new Set(['macro-osc', 'three-osc']));
    expect(targets(48, 80)).toEqual(new Set(['slices']));
    const once = notes.filter((n) => n.beat < 80).map((n) => `${n.beat.toFixed(6)} ${n.note}`);
    const twice = notes.filter((n) => n.beat >= 80 && n.beat < 160).map((n) => `${(n.beat - 80).toFixed(6)} ${n.note}`);
    expect(twice).toEqual(once);
    const s = new Song(st); const parts = [];
    for (let b = 0.5; b <= 160; b += 0.5) parts.push(...s.take(b));
    expect(parts.length).toBe(notes.length);
  });
});

describe('motion lane', () => {
  test('motion coins and rings send visual events, never notes or MIDI', () => {
    const st = presetState('Rule ring');
    const notes = render(st, 16);
    const motion = notes.filter((n) => n.target === MOTION_TARGET);
    expect(motion.length).toBeGreaterThan(0);
    expect(new Set(motion.map((n) => n.motion!.kind))).toEqual(new Set(['colour']));
    for (const m of motion) expect(m.motion!.value).toBeGreaterThanOrEqual(0);
    const back = readMidi(kepekMidi(st, 4));
    expect(back.events.filter((e) => (e.data[0]! & 0xf0) === 0x90).length).toBe(notes.filter((n) => n.target !== MOTION_TARGET).length);
  });
  test('the bus delivers to listeners', () => {
    const got: number[] = [];
    const off = onMotion((e) => got.push(e.value));
    publishMotion({ kind: 'scene', value: 0.5, due: 0, from: 'test' });
    off();
    publishMotion({ kind: 'scene', value: 0.9, due: 0, from: 'test' });
    expect(got).toEqual([0.5]);
  });
});
