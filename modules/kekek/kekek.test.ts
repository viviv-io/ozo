// kekek: the now-key source (follows fm, falls back to the hand pick), fm's key names, and the chord readout.
import { describe, expect, test } from 'bun:test';
import { MODES, MODE_NAME } from '../ozo-fm/compose';
import { SCALES, SCALE_NAME, keyPcs, keyText, nowKey, parseKeyText } from './nowKey';
import { readHeld, type Fit } from './chordRead';
import { pops } from '../pops/registry';
import './pop';
import '../radio/pop';

const A_MINOR = [9, 11, 0, 2, 4, 5, 7];

describe('nowKey', () => {
  test('the scales and their words match fm\'s composer', () => {
    expect(SCALES).toEqual(MODES);
    expect(SCALE_NAME).toEqual(MODE_NAME);
  });
  test('reads every key name fm can say', () => {
    for (const id of Object.keys(SCALES) as (keyof typeof SCALES)[]) for (let t = 0; t < 12; t++) {
      expect(parseKeyText(keyText({ tonic: t, scale: id }))).toEqual({ tonic: t, scale: id });
    }
    expect(parseKeyText('B harmonic minor')).toEqual({ tonic: 11, scale: 'harmonic' });
    expect(parseKeyText('nonsense')).toBeNull();
    expect(parseKeyText('H minor')).toBeNull();
  });
  test('B harmonic minor has an A sharp, not an A', () => {
    const pcs = keyPcs({ tonic: 11, scale: 'harmonic' });
    expect(pcs).toContain(10);
    expect(pcs).not.toContain(9);
  });
  test('follows fm, then falls back to the hand pick', () => {
    nowKey.setHand({ tonic: 2, scale: 'dorian' });
    nowKey.publish('fm', null);
    expect(nowKey.get()).toMatchObject({ name: 'D Dorian', from: 'hand' });
    const seen: string[] = [];
    const off = nowKey.subscribe((k) => seen.push(k.name));
    nowKey.publish('fm', 'B harmonic minor');
    nowKey.publish('fm', 'B harmonic minor'); // no change, no call
    expect(nowKey.get()).toMatchObject({ tonic: 11, scale: 'harmonic', from: 'fm' });
    expect(nowKey.get()).toBe(nowKey.get());
    nowKey.publish('radio', null); // another source stopping leaves fm's key
    expect(nowKey.get().from).toBe('fm');
    nowKey.publish('fm', null);
    expect(nowKey.get().name).toBe('D Dorian');
    off();
    expect(seen).toEqual(['B harmonic minor', 'D Dorian']);
  });
});

describe('readHeld', () => {
  const cases: [number[], string, Fit][] = [
    [[], '', ''],
    [[57], 'A', 'in key'],
    [[60, 64], 'C + E', 'in key'],
    [[57, 60, 64], 'Am', 'in key'],
    [[57, 60, 64, 67], 'Am7', 'in key'],
    [[60, 64, 67, 71], 'Cmaj7', 'in key'],
    [[62, 65, 69, 72], 'Dm7', 'in key'],
    [[64, 68, 71], 'E', 'partly outside'],
    [[61, 66], 'C# + F#', 'outside'],
  ];
  for (const [notes, label, fit] of cases) {
    test(`${notes.join(' ') || 'nothing'} in A minor reads "${label}" ${fit}`, () => {
      const r = readHeld(notes, A_MINOR);
      expect(r.label).toBe(label);
      expect(r.fit).toBe(fit);
    });
  }
  test('names the notes outside and speaks the line', () => {
    const r = readHeld([64, 68, 71], A_MINOR);
    expect(r.outside).toEqual([8]);
    expect(r.spoken).toBe('E, partly outside');
    expect(readHeld([], A_MINOR).spoken).toBe('Nothing held');
  });
});

describe('pops', () => {
  test('kekek and the radio are registered', () => {
    expect(pops.get('kekek')?.title).toBe('kekek · jam keys');
    expect(pops.get('radio')?.title).toBe('ozo fm radio');
  });
});
