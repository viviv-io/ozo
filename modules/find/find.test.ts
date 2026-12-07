// ⌘F in starfield: the chord, the mount, and that the empty offer reaches fetef with the same words.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { isFindKey } from './FindHost';

const ev = (o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }>) => ({ key: 'f', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });

describe('find key', () => {
  test('⌘F on the Mac and Ctrl+F elsewhere; not plain f, ⇧⌘F or ⌥⌘F', () => {
    expect(isFindKey(ev({ metaKey: true }), true)).toBe(true);
    expect(isFindKey(ev({ ctrlKey: true }), false)).toBe(true);
    expect(isFindKey(ev({}), true)).toBe(false);
    expect(isFindKey(ev({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isFindKey(ev({ metaKey: true, altKey: true }), true)).toBe(false);
  });
  test('starfield mounts it, and the empty offer opens fetef with the typed words', () => {
    const app = readFileSync(new URL('../../src/command-station/StationApp.tsx', import.meta.url), 'utf8');
    expect(app).toContain('<FindHost />');
    const host = readFileSync(new URL('./FindHost.tsx', import.meta.url), 'utf8');
    expect(host).toContain('fetef.open(text)');
    expect(host).toContain('Search everywhere in ⌘K');
  });
});
