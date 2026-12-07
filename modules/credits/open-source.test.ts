import { describe, expect, it } from 'bun:test';
import { OPEN_SOURCE, creditsFor } from './openSource';

describe('open-source credits', () => {
  it('every entry has a credit line, a licence, a source address without a scheme, and no logo without a note', () => {
    for (const c of OPEN_SOURCE) {
      expect(c.credit.length).toBeGreaterThan(10);
      expect(c.licence).toBeTruthy();
      expect(c.url).toMatch(/^[a-z0-9.-]+\.[a-z]+\//);
      expect(JSON.stringify(c)).not.toMatch(/https?:\/\//);
      if (!c.logo) expect(c.logoNote).toBeTruthy();
    }
  });
  it('polop and rinir carry the eurorack credit', () => {
    expect(creditsFor('polop').map((c) => c.id)).toEqual(['eurorack-dsp']);
    expect(creditsFor('rinir').map((c) => c.id)).toEqual(['eurorack-dsp']);
  });
});
