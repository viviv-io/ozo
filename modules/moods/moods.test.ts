import { describe, expect, it } from 'bun:test';
import {
  BEATS_PER_BAR, MOODS, NEUTRAL, NUDGES, TRANSITIONS, commandTransition, liveKnob, nextLine, nudge, pickTransition,
  planEnd, planTransition, sampleAt, shape, toDials, type CurveShape,
} from './model';
import { DEZIP_MS, RecordingSink, drive, renderKnob } from './sink';

const SHAPES: CurveShape[] = ['linear', 'exp', 'log', 'scurve', 'late'];

describe('curve maths', () => {
  it('every shape starts at 0, ends at 1, never goes backwards and stays in range', () => {
    for (const s of SHAPES) {
      expect(shape(s, 0)).toBeCloseTo(0, 9);
      expect(shape(s, 1)).toBeCloseTo(1, 9);
      let prev = -1;
      for (let i = 0; i <= 1000; i++) {
        const v = shape(s, i / 1000);
        expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        prev = v;
      }
    }
  });
  it('shapes bend the way they say: exp and late lag, log leads, scurve is symmetric', () => {
    expect(shape('exp', 0.5)).toBeLessThan(0.3);
    expect(shape('late', 0.5)).toBeCloseTo(0.125, 9);
    expect(shape('log', 0.5)).toBeGreaterThan(0.7);
    expect(shape('scurve', 0.5)).toBeCloseTo(0.5, 9);
    expect(shape('scurve', 0.25) + shape('scurve', 0.75)).toBeCloseTo(1, 9);
  });
  it('clamps outside 0..1', () => {
    for (const s of SHAPES) { expect(shape(s, -2)).toBe(0); expect(shape(s, 3)).toBe(1); }
  });
  it('the Python envelope writer uses the same formulas (spot values)', () => {
    // the Live tools' transition script shape(): exp(0.25) = 1/15, log(0.75) = 1 - 1/15
    expect(shape('exp', 0.25)).toBeCloseTo(1 / 15, 12);
    expect(shape('log', 0.75)).toBeCloseTo(1 - 1 / 15, 12);
  });
});

describe('bar alignment', () => {
  it('starts on the next bar line, or on the line itself', () => {
    expect(nextLine(0)).toBe(0);
    expect(nextLine(0.01)).toBe(4);
    expect(nextLine(7.99)).toBe(8);
    expect(nextLine(8)).toBe(8);
    expect(nextLine(8.000000000001)).toBe(8);   // float noise does not push it a whole bar late
  });
  it('phrase quantize lands on 4-bar lines', () => {
    expect(nextLine(1, 4)).toBe(16);
    expect(nextLine(17, 4)).toBe(32);
  });
  it('a plan starts and ends on bar lines and lasts its bars', () => {
    for (const id of Object.keys(TRANSITIONS)) {
      const p = planTransition(NEUTRAL, { transition: id, toMood: 'dreamy', atBeat: 13.37 });
      expect(p.startBeat % BEATS_PER_BAR).toBe(0);
      expect(p.endBeat % BEATS_PER_BAR).toBe(0);
      expect(p.endBeat - p.startBeat).toBe(TRANSITIONS[id]!.bars * BEATS_PER_BAR);
    }
  });
  it('owner commands quantize to their grid', () => {
    const build = commandTransition('build', NEUTRAL, 21);
    expect(build.startBeat).toBe(32);                    // 4-bar line
    expect(build.toMood).toBe('bright');
    const rewind = commandTransition('rewind', NEUTRAL, 21);
    expect(rewind.startBeat).toBe(24);                   // next bar
    expect(rewind.transition?.id).toBe('tape-stop');
    expect(commandTransition('drop', NEUTRAL, 3).endBeat - commandTransition('drop', NEUTRAL, 3).startBeat).toBe(4);
    expect(commandTransition('breakdown', NEUTRAL, 0).transition?.id).toBe('space-out');
  });
});

describe('playing a plan', () => {
  const p = planTransition(MOODS.dark!.targets, { transition: 'riser', toMood: 'bright', atBeat: 0 });
  it('the knob follows the shape, then releases', () => {
    expect(sampleAt(p, -1).transition).toBe(0);
    expect(sampleAt(p, 16).transition).toBeCloseTo(shape('exp', 0.5), 9);
    expect(sampleAt(p, 32).transition).toBeCloseTo(1, 9);
    expect(sampleAt(p, 32.001).transition).toBe(0);     // snap on the downbeat
  });
  it('the macros glide from the old mood to the new and land exactly', () => {
    expect(sampleAt(p, 0).macros.brightness).toBeCloseTo(MOODS.dark!.targets.brightness, 9);
    expect(sampleAt(p, 32).macros.brightness).toBeCloseTo(MOODS.bright!.targets.brightness, 9);
    expect(sampleAt(p, 99).macros).toEqual(sampleAt(p, 32).macros);
  });
  it('return releases over one bar', () => {
    const w = planTransition(NEUTRAL, { transition: 'washout', atBeat: 0 });
    expect(sampleAt(w, w.endBeat + 2).transition).toBeCloseTo(0.5, 9);
    expect(sampleAt(w, w.endBeat + 4).transition).toBeCloseTo(0, 9);
    expect(planEnd(w)).toBe(w.endBeat + 4);
  });
  it('drive sends ramps to the stub sink', () => {
    const s = new RecordingSink();
    drive(p, s);
    expect(s.calls[0]).toMatchObject({ kind: 'ramp', name: 'transition', atBeat: 0, endBeat: 32, shape: 'exp' });
    expect(s.calls[1]).toMatchObject({ kind: 'set', name: 'transition', value: 0, atBeat: 32 });
    expect(s.calls.some((c) => c.name === 'brightness')).toBe(true);
  });
});

describe('no zipper noise', () => {
  const SR = 48000;
  for (const id of Object.keys(TRANSITIONS)) {
    it(`${id}: per-sample steps stay tiny, snaps included`, () => {
      const p = planTransition(NEUTRAL, { transition: id, atBeat: 0 });
      const x = renderKnob(p, { sampleRate: SR, bpm: 170 });
      let maxStep = 0;
      for (let i = 1; i < x.length; i++) maxStep = Math.max(maxStep, Math.abs(x[i]! - x[i - 1]!));
      // a full 0..1 jump spread over DEZIP_MS is the largest step allowed anywhere
      expect(maxStep).toBeLessThanOrEqual(1 / ((DEZIP_MS / 1000) * SR) + 1e-6);
      // and the line still reaches the top of the curve
      let top = 0; for (const v of x) top = Math.max(top, v);
      expect(top).toBeGreaterThan(0.97);
      expect(x[x.length - 1]!).toBeCloseTo(0, 3);
    });
  }
  it('the line inside a block is straight: second differences stay near zero away from block edges', () => {
    const p = planTransition(NEUTRAL, { transition: 'riser', atBeat: 0 });
    const x = renderKnob(p, { sampleRate: SR, bpm: 145, block: 128 });
    let worst = 0;
    for (let i = 2; i < x.length; i++) if (i % 128 > 1) worst = Math.max(worst, Math.abs(x[i]! - 2 * x[i - 1]! + x[i - 2]!));
    expect(worst).toBeLessThan(1e-6);
  });
});

describe('moods, nudges and Generate', () => {
  it('every mood sets all six macros in 0..1', () => {
    for (const m of Object.values(MOODS)) {
      for (const k of ['brightness', 'space', 'grit', 'width', 'density', 'energy'] as const) {
        expect(m.targets[k]).toBeGreaterThanOrEqual(0);
        expect(m.targets[k]).toBeLessThanOrEqual(1);
      }
    }
  });
  it('viewer nudges move a step toward their mood and never overshoot', () => {
    expect(NUDGES).toContain('dreamier');
    const a = nudge(NEUTRAL, 'dreamier');
    expect(a.space).toBeGreaterThan(NEUTRAL.space);
    expect(a.space).toBeLessThan(MOODS.dreamy!.targets.space);
    const many = nudge(NEUTRAL, 'darker', 20);
    expect(many.brightness).toBeCloseTo(MOODS.dark!.targets.brightness, 9);
    expect(nudge(NEUTRAL, 'grittier').grit).toBeGreaterThan(NEUTRAL.grit);
  });
  it('section changes pick a transition from the energy move', () => {
    expect(pickTransition(MOODS.dreamy!.targets, MOODS.gritty!.targets)).toBe('riser');
    expect(pickTransition(MOODS.gritty!.targets, MOODS.dreamy!.targets)).toBe('space-out');
    expect(pickTransition(NEUTRAL, NEUTRAL)).toBe('filter-drop');
  });
  it('maps onto Generate dials and the Live mood racks', () => {
    expect(toDials(MOODS.gritty!.targets).tension).toBe(MOODS.gritty!.targets.grit);
    expect(liveKnob('brightness', 0.5)).toBeCloseTo(63.5, 9);
    expect(liveKnob('grit', 0)).toBe(0);
    expect(liveKnob('energy', 0.5)).toBeNull();
  });
  it('unknown names are refused', () => {
    expect(() => planTransition(NEUTRAL, { transition: 'nope', atBeat: 0 })).toThrow();
    expect(() => planTransition(NEUTRAL, { toMood: 'nope', atBeat: 0 })).toThrow();
  });
});
