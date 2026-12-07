import { expect, test } from 'bun:test';
import { createPalette, searchIn } from './registry';

test('palette search: every word starts a word, titles first', () => {
  const p = createPalette();
  p.register([
    { id: 'a', title: 'Play or Pause', area: 'Audio', run: async () => 1 },
    { id: 'b', title: 'Open Library', area: 'Go', keywords: ['sounds'], run: async () => 2 },
    { id: 'c', title: 'Smear Playing', area: 'Audio', keywords: ['pause'], run: async () => 3 },
  ]);
  expect(p.search('pla').map((c) => c.id)).toEqual(['a', 'c']);
  expect(p.search('sou').map((c) => c.id)).toEqual(['b']);
  expect(p.search('pau').map((c) => c.id)[0]).toBe('a');
  void searchIn;
});

test('a command registered twice is refused', () => {
  const p = createPalette();
  p.register([{ id: 'x', title: 'X', area: 'A', run: async () => 0 }]);
  expect(() => p.register([{ id: 'x', title: 'X', area: 'A', run: async () => 0 }])).toThrow();
});
