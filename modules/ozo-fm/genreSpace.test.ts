// The genre matrix in Space: energy and atmosphere per genre, the taste record's loved rows, Explore's next stop.
import { describe, expect, test } from 'bun:test';
import { GENRES } from './genres';
import { genreW, genreZ, genresHeard, listenAt, lovedGenres, nextUnheard, spacePoints, tasteWhat } from './genreSpace';

describe('genre space', () => {
  test('energy and atmosphere are 0..1 for every genre, and energy opens up spots the map squashes', () => {
    for (const g of GENRES) { expect(genreZ(g)).toBeGreaterThanOrEqual(0); expect(genreZ(g)).toBeLessThanOrEqual(1); expect(genreW(g)).toBeGreaterThanOrEqual(0); expect(genreW(g)).toBeLessThanOrEqual(1); }
    const by = (label: string) => GENRES.find((g) => g.label.toLowerCase().startsWith(label))!;
    const amb = by('ambient'), dub = by('dub reggae');
    if (amb && dub) expect(Math.abs(genreZ(amb) - genreZ(dub))).toBeGreaterThan(0.3);
  });
  test('points: every family and genre, with heat and loved', () => {
    const g = GENRES[0]!;
    const pts = spacePoints({ [g.id]: 600 }, new Set([g.id]));
    const p = pts.find((x) => x.id === g.id)!;
    expect(p.heat).toBe(1);
    expect(p.loved).toBe(true);
    expect(pts.filter((x) => !x.parent).length).toBeGreaterThan(3);
  });
  test('the taste record: only ozo fm rows, matched to genres by name', () => {
    const csv = 'at,kind,what,his words,where,how to get back\n2026-12-06,station,"Deep house, B melodic minor, 121 BPM","amazing","ozo fm",x\n2026-12-06,take,"Sub 37 bass","nice","Live",y\n';
    const rows = tasteWhat(csv);
    expect(rows).toEqual(['Deep house, B melodic minor, 121 BPM']);
    const loved = lovedGenres([], rows);
    expect([...loved].map((id) => GENRES.find((g) => g.id === id)!.label.toLowerCase())[0]).toContain('deep house');
  });
  test('listening and Explore', () => {
    const at = { x: GENRES[0]!.x, y: GENRES[0]!.y };
    let log = {};
    for (let i = 0; i < 30; i++) log = listenAt(log, at, 1);
    expect(genresHeard(log)).toBeGreaterThanOrEqual(1);
    const next = nextUnheard(log, at)!;
    expect(next).not.toBeNull();
    expect((log as Record<string, number>)[next.id] ?? 0).toBeLessThan(20);
  });
});
