import { describe, expect, it } from 'bun:test';
import { DelayLine, Smoother } from './core';
import { EFFECTS, FAMILIES, effectByType } from './effects/index';
import { WIDTH } from './effects/width';
import { FxRack, parseRack, type RackState } from './rack';
import { BLOCK, SR, effectContract, make, maxSecondDiff, noise, peak, run, sine } from './testkit';

describe('fx core', () => {
  it('smoother reaches ~99% of a step in its time and never overshoots', () => {
    const s = new Smoother(SR, 0, 20);
    s.set(1);
    let v = 0, over = false;
    for (let i = 0; i < SR * 0.02; i++) { v = s.next(); if (v > 1) over = true; }
    expect(v).toBeGreaterThan(0.99);
    expect(over).toBe(false);
  });

  it('delay line reads integer and fractional delays', () => {
    const d = new DelayLine(16);
    for (let i = 1; i <= 8; i++) d.write(i);
    expect(d.tap(1)).toBe(8);
    expect(d.tap(3)).toBe(6);
    expect(d.read(1.5)).toBeCloseTo(7.5, 6);
    expect(d.readCubic(2)).toBeCloseTo(7, 6);
  });
});

describe('registry', () => {
  it('lists every effect once, with unique types, and every family names known types', () => {
    expect(new Set(EFFECTS.map((e) => e.type)).size).toBe(EFFECTS.length);
    for (const f of FAMILIES) for (const t of f.types) expect(effectByType(t)).toBeDefined();
    expect(FAMILIES.flatMap((f) => f.types).sort()).toEqual(EFFECTS.map((e) => e.type).sort());
  });
});

// Each effect's own test file runs effectContract; Width has no file of its own.
effectContract(WIDTH);

describe('width', () => {
  it('width 0 is mono, width 1 is unchanged', () => {
    const l = noise(4096, 0.5, 1), r = noise(4096, 0.5, 2);
    const same = run(make(WIDTH), l, r);
    expect(maxSecondDiff(same.l)).toBeGreaterThan(0);
    for (let i = 0; i < 4096; i++) expect(same.l[i]).toBeCloseTo(l[i]!, 5);
    const mono = run(make(WIDTH, { width: 0 }), l, r);
    for (let i = 0; i < 4096; i++) expect(mono.l[i]).toBeCloseTo(mono.r[i]!, 6);
  });
});

describe('rack', () => {
  const lookup = effectByType;
  const state: RackState = { version: 1, slots: [{ id: 's1', type: 'width', on: true, mix: 1, params: { width: 0 } }] };

  it('saves and loads as JSON, keeping only non-default params', () => {
    const rack = new FxRack(SR, lookup);
    rack.load(state);
    const saved = rack.save();
    expect(saved.slots[0]!.params).toEqual({ width: 0 });
    expect(parseRack(JSON.parse(JSON.stringify(saved)))).toEqual({ ...saved });
  });

  it('skips unknown effects and rejects a wrong version', () => {
    const rack = new FxRack(SR, lookup);
    rack.load({ version: 1, slots: [{ id: 'x', type: 'nope', on: true, mix: 1, params: {} }, ...state.slots] });
    expect(rack.ids).toEqual(['s1']);
    expect(() => parseRack({ version: 2, slots: [] })).toThrow();
  });

  it('bypass fades instead of stepping (no click)', () => {
    const rack = new FxRack(SR, lookup);
    rack.load({ version: 1, slots: [{ id: 'g', type: 'width', on: true, mix: 1, params: { pan: 1 } }] });
    const l = sine(SR, 200, 0.5), r = l.slice();
    for (let i = 0; i < l.length; i += BLOCK) {
      if (i === SR / 2 - (SR / 2) % BLOCK) rack.setOn('g', false);
      rack.process(l.subarray(i, i + BLOCK), r.subarray(i, i + BLOCK), BLOCK);
    }
    // Hard-panned right means left is silent while on, back to full after bypass: the change must be smooth.
    // An unsmoothed switch would jump by up to the full amplitude (0.5) in one sample; the fade keeps every
    // second difference under 1% of that (the one-pole's start is a kink in slope, not a step).
    expect(maxSecondDiff(l)).toBeLessThan(0.005);
    expect(peak(l.subarray(SR - 1000))).toBeGreaterThan(0.45);
  });
});
