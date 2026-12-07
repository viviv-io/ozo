import { describe, expect, test } from 'bun:test';
import {
  diatonicTriads, keyName, parseChord, pitchClasses, pivotChords, planModulation, relatedKeys, transposePlan, voiceLead,
  type Key, type ModStep,
} from './harmony';

const C: Key = { tonic: 0, mode: 'major' };
const names = (cs: { name: string }[]) => cs.map((c) => c.name);
const pcsOf = (k: Key) => new Set(pitchClasses(k));

describe('chords', () => {
  test('roman numerals on the major-scale reference', () => {
    expect(parseChord('V7', C).pcs).toEqual([7, 11, 2, 5]);
    expect(parseChord('bVI', C).pcs).toEqual([8, 0, 3]);
    expect(parseChord('iv', C).pcs).toEqual([5, 8, 0]);
    expect(parseChord('vii°', C).name).toBe('Bdim');
    expect(parseChord('bVII', C).name).toBe('A#');
    expect(parseChord('ii7', C).pcs).toEqual([2, 5, 9, 0]);
    expect(parseChord('IVmaj7', C).name).toBe('Fmaj7');
    expect(parseChord('viiø7', C).name).toBe('Bm7b5');
    expect(parseChord('Vsus4', C).pcs).toEqual([7, 0, 2]);
    // In A minor the dominant is still major: E G# B D.
    expect(parseChord('V7', { tonic: 9, mode: 'minor' }).pcs).toEqual([4, 8, 11, 2]);
  });
  test('degree digits follow the mode', () => {
    expect(parseChord('57', C).name).toBe('G7');
    expect(parseChord('27', C).name).toBe('Dm7');
    expect(parseChord('7', C).name).toBe('Bdim');
    expect(parseChord('5', { tonic: 0, mode: 'dorian' }).name).toBe('Gm');
    expect(parseChord('4', { tonic: 0, mode: 'lydian' }).name).toBe('F#dim');
    expect(() => parseChord('X', C)).toThrow();
    expect(() => parseChord('8', C)).toThrow();
  });
  test('diatonic triads and pivots', () => {
    expect(names(diatonicTriads(C))).toEqual(['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim']);
    const pivots = names(pivotChords(C, { tonic: 7, mode: 'major' }));
    for (const n of ['C', 'Em', 'G', 'Am']) expect(pivots).toContain(n);
    expect(pivots).not.toContain('F');
    expect(pivots).not.toContain('Dm');
    expect(keyName({ tonic: 6, mode: 'lydian' })).toBe('F# lydian');
  });
  test('closely related keys of C major', () => {
    expect(relatedKeys(C).map(keyName).sort()).toEqual(['A minor', 'D minor', 'E minor', 'F major', 'G major']);
  });
});

describe('voice leading', () => {
  test('common tones stay; the rest move by step', () => {
    expect(voiceLead([60, 64, 67], [9, 0, 4], 52, 76)).toEqual([60, 64, 69]);
    // C E G -> F A C: C stays, E->F (1), G->A (2).
    const f = voiceLead([60, 64, 67], [5, 9, 0], 52, 76);
    expect(f).toEqual([60, 65, 69]);
    // G7 -> C: B up to C, F down to E, D to C or E.
    const c = voiceLead([59, 62, 65, 67], [0, 4, 7], 52, 76);
    expect(c.length).toBe(3);
    expect(c.reduce((s, n) => s + Math.min(...[59, 62, 65, 67].map((q) => Math.abs(n - q))), 0)).toBeLessThanOrEqual(4);
  });
  test('first chord is in close position within range', () => {
    const v = voiceLead([], [0, 4, 7], 52, 76);
    expect(v[2] - v[0]).toBeLessThanOrEqual(7);
    expect(v.every((n) => n >= 52 && n <= 76)).toBe(true);
  });
});

function checkSteps(from: Key, steps: ModStep[]): void {
  let prev = from;
  for (const s of steps) {
    const before = pcsOf(prev);
    expect(s.changed).toEqual(pitchClasses(s.key).filter((p) => !before.has(p)));
    if (s.pivot) {
      const a = pcsOf(prev);
      const b = pcsOf(s.key);
      expect(s.pivot.pcs.every((p) => a.has(p) && b.has(p))).toBe(true);
    }
    prev = s.key;
  }
}

describe('modulation styles', () => {
  test('drift: one note at a time', () => {
    const toPhrygian = planModulation('drift', C, { tonic: 0, mode: 'phrygian' });
    expect(toPhrygian.map((s) => s.key.mode)).toEqual(['mixolydian', 'dorian', 'minor', 'phrygian']);
    const toG = planModulation('drift', C, { tonic: 7, mode: 'major' });
    expect(toG.length).toBe(1);
    expect(toG[0].changed).toEqual([6]);
    for (const target of [{ tonic: 2, mode: 'dorian' }, { tonic: 5, mode: 'minor' }, { tonic: 11, mode: 'lydian' }] as Key[]) {
      const steps = planModulation('drift', C, target);
      expect(steps.every((s) => s.changed.length <= 1 && !s.dip)).toBe(true);
      expect(steps[steps.length - 1].key).toEqual(target);
      checkSteps(C, steps);
    }
  });
  test('functional: closely related steps with pivots and dominants', () => {
    const toD = planModulation('functional', C, { tonic: 2, mode: 'major' });
    expect(toD.map((s) => keyName(s.key))).toEqual(['G major', 'D major']);
    expect(toD[0].dominant?.name).toBe('D7');
    expect(toD[1].dominant?.name).toBe('A7');
    expect(toD.every((s) => s.pivot && !s.dip)).toBe(true);
    checkSteps(C, toD);
    const toAm = planModulation('functional', C, { tonic: 9, mode: 'minor' });
    expect(toAm.length).toBe(1);
    expect(toAm[0].dominant?.pcs).toEqual([4, 8, 11, 2]);
    const parallel = planModulation('functional', C, { tonic: 0, mode: 'minor' });
    expect(parallel.length).toBe(1);
    // A far key still arrives, one related step at a time.
    const far = planModulation('functional', C, { tonic: 6, mode: 'major' });
    expect(far[far.length - 1].key).toEqual({ tonic: 6, mode: 'major' });
    checkSteps(C, far);
  });
  test('mediant: third jumps under a dip', () => {
    const toE = planModulation('mediant', C, { tonic: 4, mode: 'major' });
    expect(toE.length).toBe(1);
    expect(toE[0].dip).toBe(true);
    expect(planModulation('mediant', C, { tonic: 1, mode: 'major' }).length).toBe(2);
    const toAb = planModulation('mediant', C, { tonic: 8, mode: 'minor' });
    expect(toAb.length).toBe(1);
    expect(toAb[0].key).toEqual({ tonic: 8, mode: 'minor' });
  });
  test('fixed keeps the tonic; interchange swaps to the parallel', () => {
    const fixed = planModulation('fixed', C, { tonic: 7, mode: 'dorian' });
    expect(fixed.every((s) => s.key.tonic === 0)).toBe(true);
    expect(fixed.map((s) => s.key.mode)).toEqual(['mixolydian', 'dorian']);
    expect(planModulation('fixed', C, { tonic: 7, mode: 'major' })).toEqual([]);
    const ic = planModulation('interchange', C, { tonic: 0, mode: 'minor' });
    expect(ic.length).toBe(1);
    expect(ic[0].dip).toBe(false);
    expect(planModulation('interchange', C, { tonic: 3, mode: 'major' })[0].dip).toBe(true);
  });
  test('nothing to do when already there', () => {
    for (const s of ['functional', 'mediant', 'interchange', 'drift', 'fixed'] as const) expect(planModulation(s, C, C)).toEqual([]);
  });
});

describe('transposition', () => {
  test('a whole tone up is two fifths up, one note each', () => {
    const p = transposePlan(C, 2, 'fifths');
    expect(p.map((s) => s.key.tonic)).toEqual([7, 2]);
    expect(p.every((s) => s.changed.length === 1 && !s.dip)).toBe(true);
  });
  test('a fourth up is one fifth down', () => {
    expect(transposePlan(C, 5, 'fifths').map((s) => s.key.tonic)).toEqual([5]);
  });
  test('semitones take the short way, under dips', () => {
    expect(transposePlan(C, 10, 'semitones').map((s) => s.key.tonic)).toEqual([11, 10]);
    expect(transposePlan(C, 1, 'semitones').every((s) => s.dip)).toBe(true);
  });
});
