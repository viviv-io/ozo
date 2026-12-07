import { describe, expect, it } from 'bun:test';
import { PROGRESSION_KEYS, PROGRESSION_SETTINGS, progressionPicks } from './ProgressionsPanel';
import { CLIP_LIBRARY, parseKey } from 'theory';

describe('Progressions panel', () => {
  it('lists the curated picks in their own keys, filtered by mood', () => {
    expect(progressionPicks('', '').length).toBe(CLIP_LIBRARY.length);
    const dark = progressionPicks('dark', '');
    expect(dark.length).toBeGreaterThan(2);
    expect(dark.every((p) => p.words.some((w) => w.includes('dark')))).toBe(true);
  });

  it('lists the whole library in one key, keeping the picks\' seeds and sevenths', () => {
    for (const k of PROGRESSION_KEYS) expect(parseKey(k)).not.toBeNull();
    const bm = progressionPicks('', 'B minor');
    expect(bm.length).toBeGreaterThan(5);
    expect(bm.find((p) => p.progression === 'minor-axis')?.sevenths).toBe(true);
  });

  it('declares every control as script (no model)', () => {
    expect(PROGRESSION_SETTINGS.every((s) => s.runs_on === 'script' && s.model === null)).toBe(true);
  });
});
