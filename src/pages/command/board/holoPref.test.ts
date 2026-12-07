import { describe, expect, test } from 'bun:test';
import { HOLO_KEY, holoState, parseHolo, setHolo } from './holoPref';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe('holo foil preference', () => {
  test('on by default, off only when saved as 0', () => {
    expect(parseHolo(null)).toBe(true);
    expect(parseHolo('1')).toBe(true);
    expect(parseHolo('0')).toBe(false);
    expect(parseHolo('junk')).toBe(true);
  });
  test('setHolo saves and holoState reads it back', () => {
    const s = mem();
    expect(holoState(s)).toBe(true);
    setHolo(false, s);
    expect(s.getItem(HOLO_KEY)).toBe('0');
    expect(holoState(s)).toBe(false);
    setHolo(true, s);
    expect(holoState(s)).toBe(true);
  });
  test('no storage still answers on', () => { expect(holoState(null)).toBe(true); });
});
