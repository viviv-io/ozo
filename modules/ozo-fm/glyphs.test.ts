// ozo fm's station glyphs: one per station in every style, drawn from data, in the viviv spectrum, A by default.
import { describe, expect, it } from 'bun:test';
import { DEFAULT_GLYPH_STYLE, GLYPH_STYLES, pixelParts } from 'maia-ui';
import { GLYPH_DATA, stationGlyph, stationTones } from './glyphs';
import { STATIONS } from './stations';

const SPECTRUM = ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a'];

describe('station glyphs', () => {
  it('has exactly three styles, A (line) the default', () => {
    expect(GLYPH_STYLES.map((s) => s.id)).toEqual(['A', 'B', 'C']);
    expect(DEFAULT_GLYPH_STYLE).toBe('A');
    expect(GLYPH_STYLES.map((s) => s.look)).toEqual(['line', 'duo', 'hub']);
  });
  it('every one of the sixteen stations has a glyph in every style', () => {
    expect(STATIONS.length).toBe(16);
    STATIONS.forEach((s, i) => { for (const st of GLYPH_STYLES) { const g = stationGlyph(s.id, st.id, i); expect(g).not.toBeNull(); expect(g!.parts.length).toBeGreaterThan(0); } });
    expect(stationGlyph('nope', 'A', 0)).toBeNull();
  });
  it('pixel glyphs are 12 by 12 grids, and no two stations share one', () => {
    const seen = new Set<string>();
    for (const s of STATIONS) {
      const rows = GLYPH_DATA.PIXEL[s.id]!;
      expect(rows.length).toBe(12);
      for (const r of rows) expect(r).toMatch(/^[#+.]{12}$/);
      expect(seen.has(rows.join())).toBe(false);
      seen.add(rows.join());
    }
    const lines = new Set(STATIONS.map((s) => JSON.stringify(GLYPH_DATA.LINE[s.id])));
    expect(lines.size).toBe(16);
  });
  it('pixel cells become squares on the 48 grid, "+" in the second tone', () => {
    const p = pixelParts(['#+', '..']);
    expect(p.length).toBe(2);
    expect(p[0]!.a.x).toBe(0);
    expect(p[1]!.a.x).toBe(24);
    expect(p[1]!.dim).toBe(0.6);
  });
  it('tones come from the viviv spectrum, main and second different, neighbours different', () => {
    for (let i = 0; i < 16; i++) {
      const t = stationTones(i);
      expect(SPECTRUM).toContain(t.tint);
      expect(SPECTRUM).toContain(t.ink);
      expect(t.tint).not.toBe(t.ink);
      expect(stationTones(i + 1).tint).not.toBe(t.tint);
    }
  });
});
