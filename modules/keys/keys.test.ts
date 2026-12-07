import { describe, expect, it } from 'bun:test';
import { qwertyNote } from './qwerty';
import { SETTINGS } from './KeysView';

describe('Keys', () => {
  it('maps computer keys to notes from the base octave', () => {
    expect(qwertyNote('a', 4)).toBe(60);
    expect(qwertyNote('W', 4)).toBe(61);
    expect(qwertyNote('k', 3)).toBe(60);
    expect(qwertyNote("'", 4)).toBe(77);
    expect(qwertyNote('q', 4)).toBeNull();
  });

  it('declares every control as script (no model)', () => {
    expect(SETTINGS.every((s) => s.runs_on === 'script' && s.model === null)).toBe(true);
  });
});
