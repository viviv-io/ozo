// gigig's music sense: chord names (triads, sevenths, sus, add, inversions as slash chords, notes and intervals),
// spelling in the key's sharps or flats, the key from recent notes with decay, and you against the engine's key.
import { describe, expect, test } from 'bun:test';
import { KeyWatch, compareKeys, keyOf, keySpelling, nameHeld } from './watch';
import { engineKeys } from './engineKey';
import { autoOpenSetting } from './openSetting';

const C = 60;
const chord = (...n: number[]) => nameHeld(n).chord;

describe('naming what you hold', () => {
  test('triads and sevenths', () => {
    expect(chord(60, 64, 67)).toBe('C');
    expect(chord(62, 65, 69)).toBe('Dm');
    expect(chord(55, 59, 62, 65)).toBe('G7');
    expect(chord(53, 57, 60, 64)).toBe('Fmaj7');
    expect(chord(57, 60, 64, 67)).toBe('Am7');
    expect(chord(59, 62, 65, 69)).toBe('Bm7b5');
    expect(chord(59, 62, 65, 68)).toBe('Bdim7');
    expect(chord(60, 64, 68)).toBe('Caug');
    expect(chord(59, 62, 65)).toBe('Bdim');
  });
  test('sus, add and power chords', () => {
    expect(chord(60, 62, 67)).toBe('Csus2');
    expect(chord(60, 65, 67)).toBe('Csus4');
    expect(chord(60, 64, 67, 74)).toBe('Cadd9');
    expect(nameHeld([60, 67, 72]).chord).toBe('C + G');
  });
  test('inversions are slash chords, with words', () => {
    const r = nameHeld([64, 67, 72]);
    expect(r.chord).toBe('C/E');
    expect(r.detail).toBe('major triad, first inversion');
    expect(chord(67, 72, 76)).toBe('C/G');
    expect(nameHeld([62, 65, 69]).detail).toBe('minor triad');
  });
  test('single notes and intervals', () => {
    expect(nameHeld([62])).toMatchObject({ kind: 'note', chord: 'D', detail: '' });
    expect(nameHeld([62, 74])).toMatchObject({ kind: 'note', chord: 'D', detail: 'octave' });
    expect(nameHeld([62, 69])).toMatchObject({ kind: 'interval', chord: 'D + A', detail: 'perfect fifth' });
    expect(nameHeld([62, 65]).detail).toBe('minor third');
    expect(nameHeld([60, 76]).detail).toBe('major third'); // a tenth folds to a third
    expect(nameHeld([])).toMatchObject({ kind: 'none', chord: '' });
  });
  test('notes come lowest first, one per pitch class', () => {
    expect(nameHeld([69, 62, 65, 74]).notes).toEqual(['D', 'F', 'A']);
  });
  test('spelled in the key: flats in F and D minor, sharps in E and F# minor', () => {
    expect(nameHeld([58, 62, 65], keyOf(2, 'minor')).chord).toBe('Bb');
    expect(nameHeld([58, 62, 65], keyOf(2, 'minor')).notes).toEqual(['Bb', 'D', 'F']);
    expect(nameHeld([61, 65, 68], keyOf(6, 'minor')).chord).toBe('C#');
    expect(nameHeld([63], keyOf(5, 'major')).chord).toBe('Eb');
    expect(nameHeld([63], keyOf(4, 'major')).chord).toBe('D#');
    expect(keySpelling(keyOf(10, 'major')).prefer).toBe('flats');
    expect(keySpelling(keyOf(9, 'minor')).prefer).toBe('auto');
  });
  test('fit to a key', () => {
    const am = keyOf(9, 'minor');
    expect(nameHeld([62, 65, 69], am).fit).toBe('in');
    expect(nameHeld([64, 68, 71], am).fit).toBe('partly'); // E major in A minor: the G# is outside
    expect(nameHeld([61, 66], am).fit).toBe('out');
    expect(nameHeld([62, 65, 69]).fit).toBeNull();
    // Fit against the engine's B minor, spelled in your D minor: B flat, not A sharp.
    const r = nameHeld([58, 62, 65], keyOf(11, 'minor'), keyOf(2, 'minor'));
    expect(r.chord).toBe('Bb');
    expect(r.fit).toBe('partly');
  });
});

describe('the key from recent notes', () => {
  const play = (w: KeyWatch, notes: number[], t0: number, len = 0.5) => {
    notes.forEach((n, i) => { w.on(n, t0 + i * len, 0.8); w.off(n, t0 + i * len + len * 0.9); });
    return t0 + notes.length * len;
  };
  test('too little to go on gives no guess', () => {
    const w = new KeyWatch();
    w.on(62, 0); w.off(62, 1); w.on(69, 1); w.off(69, 2);
    expect(w.estimate(2)).toBeNull();
  });
  test('D minor from a D minor line and chords', () => {
    const w = new KeyWatch();
    let t = play(w, [62, 64, 65, 67, 69, 70, 72, 74, 69, 65, 62], 0);
    [[62, 65, 69], [58, 62, 65], [57, 61, 64], [62, 65, 69]].forEach((c) => { for (const n of c) w.on(n, t, 0.9); t += 1.5; for (const n of c) w.off(n, t); });
    const k = w.estimate(t)!;
    expect(k.name).toBe('D minor');
    expect(k.confidence).toBeGreaterThan(0.3);
  });
  test('old notes fade: after a change, the new key wins', () => {
    const w = new KeyWatch({ window: 12, halfLife: 3 });
    let t = play(w, [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60], 0, 0.6); // C major
    t += 2;
    t = play(w, [64, 66, 68, 69, 71, 73, 75, 76, 71, 68, 64, 76, 71, 64], t, 0.6); // E major
    expect(w.estimate(t)!.name).toBe('E major');
    expect(w.estimate(t + 60)).toBeNull(); // everything past the window is gone
    expect(w.size).toBe(0);
  });
  test('one chord alone is at most a guess', () => {
    const w = new KeyWatch();
    for (const n of [64, 67, 72]) w.on(n, 0, 1);
    expect(w.estimate(5)!.confidence).toBeLessThan(0.34);
  });
  test('a held note counts until released; release() lets everything go', () => {
    const w = new KeyWatch();
    w.on(62, 0);
    expect(w.weights(3)[0]!.weight).toBeGreaterThan(w.weights(1)[0]!.weight);
    w.release(3);
    expect(w.weights(13)[0]!.weight).toBeLessThan(w.weights(3)[0]!.weight);
  });
});

describe('you and the engine', () => {
  test('same, relative, near, other', () => {
    expect(compareKeys(keyOf(2, 'minor'), keyOf(2, 'minor'))).toBe('same');
    expect(compareKeys(keyOf(2, 'minor'), keyOf(5, 'major'))).toBe('relative');
    expect(compareKeys(keyOf(9, 'minor'), keyOf(4, 'minor'))).toBe('near');
    expect(compareKeys(keyOf(9, 'minor'), keyOf(3, 'major'))).toBe('other');
  });
  test('pages declare their key; the newest first; null takes it back', () => {
    engineKeys.declare('pipip', 'pipip', 'A minor');
    engineKeys.declare('other', 'other', 'not a key');
    expect(engineKeys.list().map((k) => `${k.label}: ${k.name}`)).toEqual(['pipip: A minor']);
    engineKeys.declare('pipip', 'pipip', 'Bb major');
    expect(engineKeys.list()[0]!.name).toBe('Bb major');
    engineKeys.declare('pipip', 'pipip', null);
    expect(engineKeys.list()).toEqual([]);
  });
  test('the auto-open setting is on by default and saved', () => {
    expect(autoOpenSetting.get()).toBe(true);
    autoOpenSetting.set(false);
    expect(autoOpenSetting.get()).toBe(false);
    autoOpenSetting.set(true);
  });
});
void C;

describe('pipip declares its key', () => {
  test("the song's own key, else a guess from its pitched notes", async () => {
    const { newSong, CHIPS } = { ...(await import('../synths/chip/song')), ...(await import('../synths/chip/chips')) };
    const { pipipKeyText } = await import('./pipipKey');
    const chip = Object.keys(CHIPS)[0] as Parameters<typeof newSong>[0];
    const s = newSong(chip);
    const names = CHIPS[chip].channels.map((c) => c.name);
    expect(pipipKeyText(s, names)).toBeNull(); // an empty song says nothing
    // A D minor line on the first channel.
    [62, 64, 65, 67, 69, 70, 72, 74, 69, 65, 62, 57, 62].forEach((n, i) => { s.channels[0]!.patterns['00']![i * 4]!.note = n; });
    expect(pipipKeyText(s, names)).toEqual({ text: 'D minor', guessed: true });
    expect(pipipKeyText({ ...s, key: 'A minor' }, names)).toEqual({ text: 'A minor', guessed: false });
  });
});
