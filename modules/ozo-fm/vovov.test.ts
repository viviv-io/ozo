import { describe, expect, it } from 'bun:test';
import { SYLLABLES as VOX_SYLLABLES, STYLES } from '../vox/data.gen';
import { Composer, MODES, type Phrase } from './compose';
import { ALL_GENRES, GENRES, blendAt } from './genres';
import { bands, renderFm } from './offline';
import { renderVox } from './vovov-offline';
import { SYLLABLES, VOX_FIT, mix, parseKey, voxWeight, writeVox } from './vovov';

const at = (id: string) => { const g = GENRES.find((x) => x.id === id)!; return { x: g.x, y: g.y }; };
const run = (seed: number, n: number, where: { x: number; y: number }): Phrase[] => {
  const c = new Composer(seed, where);
  c.setBlend(blendAt(where));
  return Array.from({ length: n }, () => c.next());
};

describe('vovov in ozo fm: the part', () => {
  it('every genre it names is on the matrix, every style is a vovov style', () => {
    for (const [id, f] of Object.entries(VOX_FIT)) {
      expect(ALL_GENRES.some((g) => g.id === id)).toBe(true);
      for (const u of [f.main, f.soft]) expect(STYLES.some((s) => s.id === u.style)).toBe(true);
    }
  });

  it('sings only clean, non-lyrical syllables vovov knows, with no sibilant or clicky onsets', () => {
    for (const s of SYLLABLES) {
      if (s.startsWith(':')) expect(/^:[^:]+:$/.test(s)).toBe(true);
      else expect(VOX_SYLLABLES[s]).toBeDefined();
      expect(/s|z|ch|sh|^t|^k|yeah|hey|no$/.test(s)).toBe(false);
    }
    for (const f of Object.values(VOX_FIT)) for (const u of [f.main, f.soft]) for (const s of u.syl) expect(SYLLABLES).toContain(s);
  });

  it('is pure and seeded: the same phrase and seed give the same part', () => {
    const ps = run(11, 24, at('future-bass'));
    for (const p of ps) expect(writeVox(p, 11)).toEqual(writeVox(p, 11));
    expect(mix(1, 2, 3)).toBe(mix(1, 2, 3));
  });

  it('stays out of genres it does not fit', () => {
    for (const id of ['techno', 'acid-lines', 'neurofunk', 'chiptune-keygen-tracker']) {
      const ps = run(5, 32, at(id));
      if (voxWeight(ps[0]!.blend) === 0) expect(ps.every((p) => writeVox(p, 5) === null)).toBe(true);
    }
  });

  it('shows up where it fits, in the key, mode and register', () => {
    for (const id of ['future-bass', 'hyperpop', 'uk-garage-2-step', 'future-garage', 'melodic-dubstep', 'trance', 'psytrance', 'ambient-drone', 'footwork']) {
      const ps = run(3, 32, at(id));
      const parts = ps.map((p) => writeVox(p, 3));
      expect(parts.filter(Boolean).length).toBeGreaterThan(8);
      ps.forEach((p, i) => {
        const v = parts[i];
        if (!v) return;
        const { tonic, mode } = parseKey(p.key);
        for (const n of v.notes) {
          expect((MODES[mode] as readonly number[]).includes((((n.note - tonic) % 12) + 12) % 12)).toBe(true);
          expect(n.note).toBeGreaterThanOrEqual(48);
          expect(n.note).toBeLessThanOrEqual(74);
          expect(n.row + n.len).toBeLessThanOrEqual(32);
        }
        expect(new Set(v.notes.filter((n) => n.row === 0).map((n) => n.note)).size).toBeLessThanOrEqual(3);
      });
    }
  });

  it('a boost (the test station) turns it up, never on where it does not fit', () => {
    const ps = run(9, 32, at('future-bass'));
    const plain = ps.filter((p) => writeVox(p, 9)).length, boosted = ps.filter((p) => writeVox(p, 9, { boost: 3 })).length;
    expect(boosted).toBeGreaterThanOrEqual(plain);
    const tech = run(9, 8, at('techno'));
    if (voxWeight(tech[0]!.blend) === 0) expect(tech.every((p) => writeVox(p, 9, { boost: 3 }) === null)).toBe(true);
  });
});

describe('vovov in ozo fm is not harsh', () => {
  // Thirty seconds of each vovov corner, vovov through its bus (de-ess shelf, low-pass) added to the page's other
  // cores: the 8-14 kHz band and everything above 8 kHz stay 15 dB under 200 Hz-2 kHz, and vovov alone too.
  for (const id of ['future-bass', 'hyperpop', 'uk-garage-2-step', 'trance', 'psytrance']) {
    it(`${id}: 8-14 kHz at least 15 dB under 200 Hz-2 kHz with vovov boosted`, () => {
      const sr = 32000, secs = 30;
      const r = renderFm(secs, at(id), { sr, seed: 7 });
      const v = renderVox(r.phrases, 7, secs, sr, { boost: 3 });
      expect(v.parts.filter(Boolean).length).toBeGreaterThan(1);
      const both = new Float32Array(r.mix.length);
      for (let i = 0; i < both.length; i++) both[i] = r.mix[i]! + (v.mix[i] ?? 0);
      const all = bands(both, sr), alone = bands(v.mix, sr);
      expect(alone.peak).toBeGreaterThan(0.01);
      expect(all.hiUnderMid).toBeGreaterThanOrEqual(15);
      expect(all.above8kUnderMid).toBeGreaterThanOrEqual(15);
      expect(alone.hiUnderMid).toBeGreaterThanOrEqual(15);
    }, 120000);
  }
});
