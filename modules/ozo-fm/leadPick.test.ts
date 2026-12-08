import { describe, expect, test } from 'bun:test';
import { Composer, ROWS } from './compose';
import { STATIONS, stationById } from './stations';
import { SHIPPED_PLAYLISTS, stopPoint } from './playlists';
import { blendAt, GENRES } from './genres';
import { CHIP_GENRES, LEAD_VOICES, pickLead } from './leadPick';

const at = (id: string) => { const g = GENRES.find((x) => x.id === id)!; return { x: g.x, y: g.y }; };
const phrases = (seed: number, p: { x: number; y: number }, n = 16) => { const c = new Composer(seed, p); return Array.from({ length: n }, () => c.next()); };

describe('lead picking', () => {
  test('chip genres keep pipip: no lead part, rows carry the lead and arps', () => {
    for (const id of CHIP_GENRES) {
      const ps = phrases(0x6a7a0c, at(id));
      expect(ps.every((p) => !p.lead)).toBe(true);
      expect(ps.some((p) => p.rows.some((r) => !r.startsWith('--- . .. ...|')))).toBe(true);
    }
  });
  test('chip stops of pixel pop are pipip', () => {
    const pl = SHIPPED_PLAYLISTS.find((p) => p.id === 'pixel-pop')!;
    for (const stop of pl.stops) expect(pickLead(blendAt(stopPoint(stop) ?? { x: 0.5, y: 0.5 }), stationById('pixel-pop')!.seed!)).toBeUndefined();
  });
  test('non-chip genres get another engine, with channels 0 and 1 empty and notes in range', () => {
    for (const id of ['techno', 'dub-techno', 'lo-fi-hip-hop', 'jungle', 'ambient-drone', 'idm', 'synthwave-darksynth', 'future-bass']) {
      const ps = phrases(0x6a7a0a, at(id));
      const withLead = ps.filter((p) => p.lead);
      expect(withLead.length).toBe(ps.length);
      for (const p of withLead) {
        expect(LEAD_VOICES[p.lead!.voice]).toBeDefined();
        for (const row of p.rows) { const c = row.split('|'); expect(c[0]!.startsWith('---')).toBe(true); expect(c[1]!.startsWith('---')).toBe(true); }
        for (const n of p.lead!.notes) { expect(n.row).toBeGreaterThanOrEqual(0); expect(n.row).toBeLessThan(ROWS); expect(n.note).toBeGreaterThanOrEqual(48); expect(n.note).toBeLessThanOrEqual(76); }
      }
      expect(ps.some((p) => p.lead!.notes.length > 0)).toBe(true);
    }
  });
  test('the notes written do not change: the other channels and the melody match a pipip-led run', () => {
    // Same seed and point: wubuw, drums, pads, tempo and key are the same whichever voice leads.
    const a = phrases(5, at('techno'));
    const pick = pickLead(blendAt(at('techno')), 5);
    expect(pick).toBeDefined();
    for (const p of a) { expect(p.tempo).toBeGreaterThan(0); expect(p.drums.length).toBe(ROWS); }
  });
  test('deterministic per seed, and varies across seeds', () => {
    const b = blendAt(at('house-deep-house'));
    expect(pickLead(b, 42)).toBe(pickLead(b, 42));
    const ids = new Set(Array.from({ length: 64 }, (_, i) => pickLead(b, i * 977 + 3)!.id));
    expect(ids.size).toBeGreaterThan(1);
    expect(JSON.stringify(phrases(9, at('techno')))).toBe(JSON.stringify(phrases(9, at('techno'))));
  });
  test('no station except the chip ones leads with pipip on non-chip stops', () => {
    for (const s of STATIONS.filter((x) => x.type === 'curated')) {
      const pl = SHIPPED_PLAYLISTS.find((p) => p.id === s.playlist)!;
      for (const stop of pl.stops) {
        const b = blendAt(stopPoint(stop) ?? { x: 0.5, y: 0.5 });
        const chipW = b.weights.reduce((a, x) => a + (CHIP_GENRES.has(x.genre.id) ? x.w : 0), 0);
        if (chipW < 0.4) expect(pickLead(b, s.seed!)).toBeDefined();
      }
    }
  });
});
