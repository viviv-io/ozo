import { expect, test } from 'bun:test';
import { MARK_SVG } from 'holo-arsenal';
import { takesSpectrum, VIVIV_WORD_ASPECT, vivivMarkSvg, vivivWordSvg } from './viviv';
import { VAPOR_STILL, vaporGlyphs, vaporPose } from './vapor';

test('the viviv wordmark is the Signal cut: sheen wave, amber notes; one colour when inked', () => {
  const s = vivivWordSvg();
  for (const c of ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a']) expect(s).toContain(c);
  const mono = vivivWordSvg('#7cf3ff');
  expect(mono).not.toContain('linearGradient');
  expect(mono).not.toContain('#ffd59a');
  expect(VIVIV_WORD_ASPECT).toBeCloseTo(86 / 32, 5);
  expect(vivivMarkSvg()).toContain('#05050a');
  expect(takesSpectrum('#f6f6f3')).toBe(true);
  expect(takesSpectrum('#7cf3ff')).toBe(true);
  expect(takesSpectrum('#17141d')).toBe(false);
});

test("Holo's watermark carries the same Signal wordmark", () => {
  expect(MARK_SVG).toContain('M0 4 L8 28 L16 4');
  expect(MARK_SVG).toContain('#ffd59a');
});

test('vapour: whole at 0, gone at 1, the same drift every time, a still part-way', () => {
  const a = vaporGlyphs('starting soon'), b = vaporGlyphs('starting soon');
  expect(a).toEqual(b);
  for (const g of a) {
    const z = vaporPose(g, 0); expect(Math.abs(z.x) + Math.abs(z.y) + z.blur).toBe(0); expect(z.alpha).toBe(1);
    expect(vaporPose(g, 1).alpha).toBe(0);
    expect(g.start).toBeGreaterThanOrEqual(0); expect(g.end).toBeLessThanOrEqual(1);
  }
  const mid = a.map((g) => vaporPose(g, VAPOR_STILL).alpha);
  expect(Math.min(...mid)).toBeLessThan(1); expect(Math.max(...mid)).toBeGreaterThan(0);
});
