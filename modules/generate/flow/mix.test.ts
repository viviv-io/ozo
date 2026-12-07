import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { clock, isQueue, mixToJson, moveBlock, parseMix, pomodoro, queueAt, queueSeconds, removeBlock, upcoming, validateState, type MixState } from './mix';

const known = {
  ids: ['ambient', 'lofi', 'downtempo', 'deephouse', 'synthwave', 'acid', 'techno', 'trance', 'dnb', 'classical', 'cinematic'],
  moods: ['calm', 'focus', 'uplift', 'rest', 'moody', 'night', 'deep'],
};

describe('mix state', () => {
  test('a full state round-trips', () => {
    const s: MixState = {
      version: 1, mood: 'focus', flow: 0.4, genre: { weights: { lofi: 0.25, ambient: 0.75 } }, key: { tonic: 2, mode: 'dorian' },
      modulation: 'functional', tempo: 80, soundscape: 0.3, binaural: { on: true, band: 'alpha', carrier: 200, beat: 10, level: 0.1 },
      cycle: { timeOfDay: true, ultradian: false }, seed: 42, volume: 0.6,
    };
    const r = parseMix(mixToJson(s), known);
    expect(r.ok && r.value).toEqual(s);
    expect(r.ok && r.warnings).toEqual([]);
  });
  test('clamps with a warning, drops unknown ids, normalises weights', () => {
    const r = validateState({ soundscape: 2, mood: 'party', genre: { weights: { lofi: 2, polka: 1, ambient: 2 } }, extra: 1 }, known);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.soundscape).toBe(1);
    expect(r.value.mood).toBeUndefined();
    expect(r.value.genre).toEqual({ weights: { lofi: 0.5, ambient: 0.5 } });
    expect(r.warnings.length).toBe(4);
  });
  test('errors name the path', () => {
    expect(parseMix('{', known)).toEqual({ ok: false, error: 'Not valid JSON' });
    const r = parseMix(JSON.stringify({ blocks: [{ minutes: 5, state: {} }, { minutes: 5, state: { soundscape: 'lots' } }] }), known);
    expect(r).toEqual({ ok: false, error: 'blocks[1].state.soundscape: expected a number' });
    expect(validateState({ key: { tonic: 0, mode: 'locrian' } }, known).ok).toBe(false);
    expect(validateState({ genre: { weights: { lofi: 0 } } }, known).ok).toBe(false);
  });
  test('the example mix in docs parses cleanly', () => {
    const r = parseMix(readFileSync(new URL('./fixtures/example-mix.json', import.meta.url), 'utf8'), known);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.warnings).toEqual([]); expect(isQueue(r.value)).toBe(true); }
  });
});

describe('queue', () => {
  const blocks = pomodoro(25, 5, 4, 20);
  test('pomodoro: four focus blocks, three short rests, a long rest', () => {
    expect(blocks.map((b) => b.label)).toEqual(['Focus 1', 'Rest', 'Focus 2', 'Rest', 'Focus 3', 'Rest', 'Focus 4', 'Long rest']);
    expect(queueSeconds(blocks)).toBe((4 * 25 + 3 * 5 + 20) * 60);
  });
  test('what plays when', () => {
    expect(queueAt(blocks, 0, false)?.index).toBe(0);
    const p = queueAt(blocks, 26 * 60, false)!;
    expect(p.index).toBe(1);
    expect(p.into).toBe(60);
    expect(p.left).toBe(240);
    expect(queueAt(blocks, queueSeconds(blocks), false)).toBeNull();
    const looped = queueAt(blocks, queueSeconds(blocks) + 30, true)!;
    expect(looped.index).toBe(0);
    expect(looped.lap).toBe(1);
  });
  test('upcoming blocks for the timeline, wrapping when looped', () => {
    const next = upcoming(blocks, 0, false, 2);
    expect(next.map((n) => [n.index, n.at])).toEqual([[1, 1500], [2, 1800]]);
    const end = upcoming(blocks, queueSeconds(blocks) - 10, true, 1);
    expect(end[0].index).toBe(0);
    expect(upcoming(blocks, queueSeconds(blocks) - 10, false, 3)).toEqual([]);
  });
  test('reorder and remove', () => {
    expect(moveBlock(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveBlock(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(removeBlock(['a', 'b', 'c'], 1)).toEqual(['a', 'c']);
  });
  test('clock', () => {
    expect(clock(65)).toBe('1:05');
    expect(clock(3725)).toBe('1:02:05');
  });
});
