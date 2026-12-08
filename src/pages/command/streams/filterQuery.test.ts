import { describe, expect, test } from 'bun:test';
import { filterByQuery, filterWords, matchesFilter } from './filterQuery';

describe('filterQuery', () => {
  test('words split and lower', () => {
    expect(filterWords('  Prism  breathe ')).toEqual(['prism', 'breathe']);
    expect(filterWords('')).toEqual([]);
  });

  test('every word must match', () => {
    expect(matchesFilter('Prism breathe · prism-breathe', 'prism')).toBe(true);
    expect(matchesFilter('Prism breathe · prism-breathe', 'PRISM breath')).toBe(true);
    expect(matchesFilter('Prism breathe', 'prism voxel')).toBe(false);
    expect(matchesFilter('anything', '  ')).toBe(true);
  });

  test('filterByQuery keeps order and empty query', () => {
    const items = [
      { id: 'prism-breathe', name: 'Prism breathe' },
      { id: 'newsreel-1938', name: 'Newsreel 1938' },
      { id: 'chrome-voxel-garden', name: 'Chrome voxel garden' },
    ];
    expect(filterByQuery(items, '', (x) => `${x.name} ${x.id}`)).toEqual(items);
    expect(filterByQuery(items, 'voxel', (x) => `${x.name} ${x.id}`).map((x) => x.id)).toEqual(['chrome-voxel-garden']);
    expect(filterByQuery(items, '1938 news', (x) => `${x.name} ${x.id}`).map((x) => x.id)).toEqual(['newsreel-1938']);
  });
});
