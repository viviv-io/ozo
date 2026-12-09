import { describe, expect, test } from 'bun:test';
import { bindingFrom, ccDelta, ccMode, ccOf, ccToValue, copyText, createKnobPrefs, deviceShort, memoryKnobStore, nudge, parsePaste, randomIn, snap, type KnobSpec } from './knob';

const cut: KnobSpec = { id: 'cutoff', label: 'Cutoff', min: 20, max: 20000, step: 1, default: 2400, unit: 'Hz', curve: 'log' };
const lvl: KnobSpec = { id: 'level', label: 'Level', min: 0, max: 1, step: 0.01, default: 0.8 };
const wav: KnobSpec = { id: 'wave', label: 'Wave', min: 0, max: 3, step: 1, default: 2, options: ['Sine', 'Triangle', 'Saw', 'Square'] };

describe('knob actions', () => {
  test('randomise stays in range and on the step; log knobs spread by ratio', () => {
    for (let i = 0; i < 200; i++) { const v = randomIn(lvl); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); expect(Math.abs(v * 100 - Math.round(v * 100))).toBeLessThan(1e-6); }
    expect(randomIn(cut, () => 0.5)).toBe(632);
    expect(randomIn(lvl, () => 0.5)).toBe(0.5);
    expect(randomIn(wav, () => 0.99)).toBe(3);
  });
  test('copy and paste: numbers with units, kHz, choices by name, junk refused', () => {
    expect(copyText(0.30000000000000004)).toBe('0.3');
    expect(parsePaste(cut, '1.2 kHz')).toBe(1200);
    expect(parsePaste(cut, '99999')).toBe(20000);
    expect(parsePaste(lvl, '0,456')).toBe(0.46);
    expect(parsePaste(wav, 'saw')).toBe(2);
    expect(parsePaste(lvl, 'hello')).toBeNull();
  });
  test('MIDI: CC messages only, 0..127 to the range along the curve', () => {
    expect(ccOf([0xb3, 74, 100])).toEqual({ channel: 3, cc: 74, value: 100 });
    expect(ccOf([0x90, 60, 100])).toBeNull();
    expect(ccToValue(lvl, 127)).toBe(1);
    expect(ccToValue(lvl, 0)).toBe(0);
    expect(ccToValue(cut, 0)).toBe(20);
    expect(ccToValue(cut, 127)).toBe(20000);
    expect(snap(lvl, 0.123)).toBe(0.12);
  });
  test('locks and learned CCs are kept, one CC per knob, and locked knobs sit out a randomise', () => {
    const store = memoryKnobStore();
    const p = createKnobPrefs(store);
    p.toggleLock('fm:level');
    expect(p.isLocked('fm:level')).toBe(true);
    p.learn('fm:cutoff', 74);
    p.learn('fm:level', 74);
    expect(p.ccFor('fm:cutoff')).toBeUndefined();
    expect(p.keyForCc(74)).toBe('fm:level');
    p.forget('fm:level');
    expect(p.keyForCc(74)).toBeUndefined();
    expect(Object.keys(p.randomiseAll('fm', [cut, lvl], () => 0.5))).toEqual(['cutoff']);
    expect(store.load().locked).toEqual(['fm:level']);
  });
  test('the same CC on the MiniLab and the MicroFreak can move different knobs', () => {
    const p = createKnobPrefs(memoryKnobStore());
    p.learn('polop:timbre', { cc: 74, ch: 0, device: 'Arturia MiniLab 3', mode: 'abs' });
    p.learn('polop:morph', { cc: 74, ch: 0, device: 'Arturia MicroFreak', mode: 'abs' });
    expect(p.keyFor(74, 'Arturia MiniLab 3', 0)).toBe('polop:timbre');
    expect(p.keyFor(74, 'Arturia MicroFreak', 0)).toBe('polop:morph');
    expect(deviceShort('Arturia MiniLab 3 MIDI')).toBe('MiniLab 3 MIDI');
  });
  test('a pot is absolute, an endless encoder steps, and a step does not jump the value', () => {
    expect(ccMode([65, 65, 63])).toBe('rel');
    expect(ccMode([1, 127, 2])).toBe('rel');
    expect(ccMode([20, 40, 90])).toBe('abs');
    expect(ccMode([64])).toBe('abs');
    expect(bindingFrom([65, 63], 74, 0, 'Arturia MiniLab 3')).toMatchObject({ mode: 'rel', rel: 'center', cc: 74 });
    expect(bindingFrom([1, 127], 28, 0, 'Arturia MiniLab 3')).toMatchObject({ mode: 'rel', rel: 'ends' });
    expect(ccDelta(65, 'center')).toBe(1);
    expect(ccDelta(63, 'center')).toBe(-1);
    expect(ccDelta(127, 'ends')).toBe(-1);
    expect(nudge(lvl, 0.5, 1)).toBe(0.51);
    expect(nudge(lvl, 0.5, 0)).toBe(0.5);
  });
});
