import { expect, test } from 'bun:test';
import { EMPTY_STATE, makeBand, type BelebState } from './design';
import { eqActive, eqStep } from './slot';

const st = (o: Partial<BelebState> = {}): BelebState => ({ ...EMPTY_STATE, bands: [], ...o });

test('flat or empty is a wire (no worklet); a band that acts or an output gain is an EQ', () => {
  expect(eqActive(null)).toBe(false);
  expect(eqActive(st())).toBe(false);
  expect(eqActive(st({ bands: [makeBand(0, 'bell', 1000, 0)] }))).toBe(false);
  expect(eqActive(st({ bands: [{ ...makeBand(0, 'bell', 1000, 3), on: false }] }))).toBe(false);
  expect(eqActive(st({ bands: [makeBand(0, 'bell', 1000, -3)] }))).toBe(true);
  expect(eqActive(st({ bands: [makeBand(0, 'lowCut', 40)] }))).toBe(true);
  const dyn = makeBand(0, 'bell', 200, 0);
  expect(eqActive(st({ bands: [{ ...dyn, dyn: { ...dyn.dyn, on: true, range: -4 } }] }))).toBe(true);
  expect(eqActive(st({ outDb: -1 }))).toBe(true);
});

test('a slot loads beleb only when needed, updates it live, and goes back to the wire when flat', () => {
  const cut = st({ bands: [makeBand(0, 'lowCut', 40)] }), bell = st({ bands: [makeBand(0, 'bell', 900, 2)] });
  expect(eqStep(null, false, st())).toBe('same');
  expect(eqStep(null, false, cut)).toBe('create');
  expect(eqStep(cut, true, cut)).toBe('same');
  expect(eqStep(cut, true, bell)).toBe('update');
  expect(eqStep(bell, true, st())).toBe('wire');
  expect(eqStep(bell, true, null)).toBe('wire');
});
