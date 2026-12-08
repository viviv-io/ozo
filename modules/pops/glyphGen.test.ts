// Generated pop glyphs: every pop resolves to an icon, generated ones are valid path data inside the viewBox, the same
// every run, and a hand-made glyph (the pop's own, or its engine's) always wins.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import './index';
import { engineByName } from '../../src/brand/engine-icons';
import { GLYPH_NAMES } from '../../src/ui/glyphs';
import { ACCENTS, CORNERS, MOTIFS, genGlyphPath, generatedGlyph, glyphName, glyphSpec, isGeneratedGlyph, parseGlyphName, parsePath, samplePath } from './glyphGen';
import { popIcon, popIconById, popIconForCommand } from './icons';
import { popGlyph } from './library';
import { pops } from './registry';

/** Half the house stroke (1.4) inside the 16 grid: nothing a generated glyph draws is cut by the edge. */
const LO = 0.7, HI = 15.3;
const inView = (d: string) => samplePath(d).every(([x, y]) => x >= LO && x <= HI && y >= LO && y <= HI);
const drawable = (name: string) => GLYPH_NAMES.includes(name) || (name.startsWith('engine:') && !!engineByName(name.slice(7))) || !!genGlyphPath(name);

describe('generated pop glyphs', () => {
  test('every registered pop resolves to a drawable icon, never the bare pop glyph', () => {
    const all = pops.library();
    expect(all.length).toBeGreaterThan(20);
    for (const p of all) {
      const icon = popIcon(p);
      expect(icon).not.toBe('pop');
      expect({ id: p.id, ok: drawable(icon) }).toEqual({ id: p.id, ok: true });
    }
  });

  test('the pops with their own DockWindow (listed in src/ui/popListings.ts, once Helpers.tsx) name glyphs that exist', () => {
    const src = ['../../src/ui/popListings.ts', '../../src/ui/Helpers.tsx'].map((f) => readFileSync(join(import.meta.dir, f), 'utf8')).join('\n');
    const listed = [...src.matchAll(/pops\.listing\(\{[^}]*?glyph: '([^']+)'/g)].map((m) => m[1]!);
    expect(listed.length).toBeGreaterThanOrEqual(3);
    for (const g of listed) expect(GLYPH_NAMES).toContain(g);
  });

  test('every motif, accent and corner makes valid path data inside the viewBox', () => {
    for (const m of Object.keys(MOTIFS)) for (const a of Object.keys(ACCENTS)) for (const corner of CORNERS) {
      const name = glyphName({ motif: m, accent: a, corner });
      const d = genGlyphPath(name)!;
      expect(d.startsWith('M')).toBe(true);
      expect(() => parsePath(d)).not.toThrow();
      expect({ name, inView: inView(d) }).toEqual({ name, inView: true });
    }
    for (const [n, m] of Object.entries(MOTIFS)) expect({ n, inView: inView(m.d) }).toEqual({ n, inView: true });
  });

  test('path data: relative commands, shorthands and bad input', () => {
    expect(parsePath('M1 1h2v2H1z').map((s) => s.c)).toEqual(['M', 'L', 'L', 'L', 'Z']);
    expect(parsePath('M1 2c1 1 2 2 3 3s1 1 2 2').at(-1)!.v).toEqual([5, 6, 5, 6, 6, 7]);
    expect(() => parsePath('L1 1')).toThrow();
    expect(() => parsePath('M1 1 Lx 2')).toThrow();
    expect(genGlyphPath('gen:nope.dot.br')).toBeUndefined();
    expect(genGlyphPath('radio')).toBeUndefined();
    expect(parseGlyphName('gen:eq.dot.xx')).toBeUndefined();
  });

  test('deterministic per pop id, whatever else is registered', () => {
    const p = { id: 'fx-eq', title: 'EQ', line: 'Three-band EQ', keywords: ['effect', 'eq'] };
    expect(generatedGlyph(p)).toBe(generatedGlyph({ ...p }));
    expect(glyphSpec(p).motif).toBe('eq');
    // the corner follows the id, the motif follows the words
    expect(glyphSpec({ ...p, id: 'another-eq' }).motif).toBe('eq');
    // nothing matched: still a glyph, picked by the id
    const odd = generatedGlyph({ id: 'zzq', title: 'zzq', line: 'qqq' });
    expect(isGeneratedGlyph(odd) && !!genGlyphPath(odd)).toBe(true);
    expect(generatedGlyph({ id: 'zzq', title: 'zzq', line: 'qqq' })).toBe(odd);
  });

  test('the generated glyphs of the registered pops are all different', () => {
    const gen = pops.library().map(popIcon).filter(isGeneratedGlyph);
    expect(gen.length).toBeGreaterThan(10);
    expect(new Set(gen).size).toBe(gen.length);
  });

  test('derived from what the pop is', () => {
    const spec = (id: string) => parseGlyphName(popIconById(id)!)!;
    expect(spec('fx-beleb').motif).toBe('eq');
    expect(spec('fx-beleb').accent).toBe('press');
    expect(spec('dilid').motif).toBe('stretch');
    expect(spec('fx-delay').motif).toBe('echo');
    expect(spec('fx-space').motif).toBe('head');
    expect(spec('gigig').motif).toBe('chord');
  });

  test('hand-made glyphs always win over generated ones', () => {
    const has = (n: string) => n === 'kuruk';
    // its own glyph, even when its words would call a motif
    expect(popGlyph({ id: 'x-eq', title: 'EQ', line: 'bands', glyph: 'radio' }, has)).toBe('radio');
    // its engine's glyph
    expect(popGlyph({ id: 'x-crush', title: 'kuruk · Crush', line: 'bits' }, has)).toBe('engine:kuruk');
    // only then a generated one
    expect(isGeneratedGlyph(popGlyph({ id: 'x-eq', title: 'EQ', line: 'bands' }, has))).toBe(true);
    // the registry's own: every pop with a glyph keeps it
    for (const p of pops.library()) if (p.glyph) expect(popIcon(p)).toBe(p.glyph);
    expect(popIconById('radio')).toBe('radio');
    expect(popIconById('kekek')).toBe('keys');
    expect(popIconById('fx-bbd')).toBe('engine:wobow');
  });

  test('a pop command finds its pop\'s icon (fetef)', () => {
    expect(popIconForCommand('pop.fx-eq')).toBe(popIconById('fx-eq'));
    expect(popIconForCommand('pop.nope')).toBeUndefined();
    const off = pops.listing({ id: 't-own-cmd', title: 'own', line: 'y', glyph: 'tape', command: 'own.toggle' });
    expect(popIconForCommand('own.toggle')).toBe('tape');
    off();
  });
});
