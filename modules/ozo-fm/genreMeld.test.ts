// Genre meld: every pair of genres (voice-led ones included) has a meld path with sensible tempo and key handling,
// the composer follows it, and a kept moment made mid-meld rebuilds note for note.
import { describe, expect, test } from 'bun:test';
import TRANSITIONS from './transitions.gen.json';
import { ALL_GENRES, GENRES, lead } from './genres';
import { blendOfCode, foldFor, meldBlend, meldCode, meldPuck, meldS, meldWords, planMeld } from './genreMeld';
import { Composer, meldMode, meldTonic, MODES } from './compose';
import { rebuild, withColour, type Moment, type PathPoint } from './moments';

describe('genre meld', () => {
  test('every genre pair has a meld path that lands on the other genre', () => {
    let pairs = 0;
    for (const a of ALL_GENRES) for (const b of ALL_GENRES) {
      if (a.id === b.id) { expect(planMeld(a.id, b.id)).toBeNull(); continue; }
      const plan = planMeld(a.id, b.id)!;
      expect(plan).not.toBeNull();
      pairs++;
      expect(plan.phrases).toBeGreaterThanOrEqual(4);
      expect(plan.phrases).toBeLessThanOrEqual(16);
      expect(Object.keys(TRANSITIONS)).toContain(plan.fx);
      let lastFelt = plan.felt[0], lastS = 0;
      for (let k = 1; k <= plan.phrases; k++) {
        const s = meldS(plan, k), bl = meldBlend(plan, s);
        expect(s).toBeGreaterThanOrEqual(lastS);
        lastS = s;
        // weights add to one, and only A and B are in it
        expect(bl.weights.reduce((x, w) => x + w.w, 0)).toBeCloseTo(1, 6);
        for (const w of bl.weights) expect([a.id, b.id]).toContain(w.genre.id);
        // the felt tempo glides: never more than 8 BPM a phrase
        const felt = s < 0.5 ? bl.tempo : bl.tempo * plan.fold;
        expect(Math.abs(felt - lastFelt)).toBeLessThanOrEqual(8);
        lastFelt = felt;
        expect(bl.tempo).toBeGreaterThanOrEqual(50);
        expect(bl.tempo).toBeLessThanOrEqual(240); // chip deathcore is 200: a half-time meld into it can pass a little over it
        // the puck stays on the map, on the line between them
        const p = meldPuck(plan, s);
        expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(1);
      }
      const end = meldBlend(plan, 1);
      expect(lead(end).id).toBe(b.id);
      expect(end.tempo).toBe(b.tempo);
      expect(meldWords(plan)).toContain(`${plan.phrases * 2} bars`);
    }
    expect(pairs).toBe(ALL_GENRES.length * (ALL_GENRES.length - 1));
  });

  test('tempo bridging: half or double time only when it is clearly nearer', () => {
    expect(foldFor(86, 172)).toBe(0.5);
    expect(foldFor(172, 86)).toBe(2);
    expect(foldFor(125, 140)).toBe(1);
    expect(foldFor(125, 174)).toBe(1);
    const p = planMeld('gamelan-voices', 'jungle')!;
    expect(p.fold).toBe(0.5);
    // at the hand-over the clock doubles exactly: the pulse is kept
    const before = meldBlend(p, 0.49), after = meldBlend(p, 0.5);
    expect(Math.abs(after.tempo / 2 - before.tempo)).toBeLessThan(2);
  });

  test('key handling: shared modes keep the tonic, a brightness swap goes relative, else a fifth', () => {
    const keep = planMeld('house-deep-house', 'techno')!;
    expect(keep.key).toBe('keep');
    expect(meldTonic(11, 'keep', 'minor', 'minor')).toBe(11);
    expect(meldTonic(9, 'relative', 'minor', 'major')).toBe(0);
    expect(meldTonic(0, 'relative', 'major', 'minor')).toBe(9);
    expect(meldTonic(0, 'fifth', 'minor', 'dorian')).toBe(7);
    // B's mode is the one nearest the scale now
    expect(meldMode('minor', ['major', 'dorian'])).toBe('dorian');
    for (const g of ALL_GENRES) for (const m of g.modes) expect(m in MODES).toBe(true);
  });

  test('the composer follows a meld: planned tempo, key moved only at the hand-over, B leading at the end', () => {
    const plan = planMeld('ambient-drone', 'jungle')!;
    const c = new Composer(7, { x: plan.from.x, y: plan.from.y });
    c.setBlend(meldBlend(plan, 0)); c.next();
    const keys: string[] = [];
    let last = c.next();
    for (let k = 1; k <= plan.phrases; k++) {
      c.setBlend(meldBlend(plan, meldS(plan, k)));
      last = c.next();
      expect(last.tempo).toBe(Math.round(meldBlend(plan, meldS(plan, k)).tempo));
      expect(last.meld?.to).toBe('jungle');
      keys.push(last.key);
    }
    expect(last.genre).toBe(plan.to.label);
    expect(last.tempo).toBe(plan.to.tempo);
    expect(new Set(keys).size).toBeLessThanOrEqual(2);
  });

  test('a moment kept mid-meld rebuilds note for note from its codes', () => {
    // started while lo-fi was still at 150 BPM (a glide not finished): the code carries the start tempo
    const plan = planMeld('lo-fi-hip-hop', 'neurofunk', 150)!;
    expect(meldCode(plan, 0.5)).toContain('~150');
    expect(Math.abs(meldBlend(plan, meldS(plan, 1)).tempo - 150)).toBeLessThanOrEqual(8);
    const path: PathPoint[] = [];
    const c = new Composer(42, { x: plan.from.x, y: plan.from.y });
    const out = [];
    for (let k = 0; k <= 6; k++) {
      const s = meldS(plan, k), p = meldPuck(plan, s);
      path.push([p.x, p.y, 1, 1, meldCode(plan, s)]);
      c.setBlend(blendOfCode(meldCode(plan, s))!);
      out.push(withColour(c.next(), 42, 1, 1));
    }
    const m = { v: 2, id: 'm', name: 'm', savedAt: '', seed: 42, origin: { x: plan.from.x, y: plan.from.y }, path, sounding: 5, next: 6, rows: 0, meld: null, travel: false, info: { genre: '', blend: '', key: '', tempo: 0, bar: 0, layers: '' } } as Moment;
    const r = rebuild(m);
    expect(r.sounding.rows).toEqual(out[5]!.rows);
    expect(r.sounding.tempo).toBe(out[5]!.tempo);
    expect(r.next.key).toBe(out[6]!.key);
  });

  test('every genre this build plays is reachable and in the map', () => {
    const ids = new Set(GENRES.map((g) => g.id));
    expect(ids.size).toBe(GENRES.length);
    // the public build: everything but the voice-led genres, which wait on vovov (vox-gate.ts)
    expect(GENRES.length).toBe(ALL_GENRES.filter((g) => !g.voice).length);
    expect(GENRES.some((g) => g.id === 'glitch')).toBe(true);
    expect(ALL_GENRES.filter((g) => g.voice).length).toBe(7);
  });
});
