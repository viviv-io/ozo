import { describe, expect, test } from 'bun:test';
import { AUTO_MOVES, defaultSound } from '../broadcast/sound';
import { Composer, type Phrase } from './compose';
import { ALL_GENRES } from './genres';
import {
  FAMILY_AUTO, MOVE_IDS, NEUTRAL, RISER_CAP, Q_CAP, FB_CAP, applyLane, autoFor, defaultAutomation, depthOf, duckPts, future, kickRows,
  planOutro, planPhrase, valueAt, type AutoPhrase, type AutomationSound, type Lane, type ParamLike, type Plan, type Pt,
} from './automation';

const ROW = 15 / 128;
const bar16 = (fn: (r: number) => boolean, vel = 0.9) => Array.from({ length: 32 }, (_, r) => (fn(r) ? [{ v: 'kick' as const, vel }] : []));
const phrase = (o: Partial<AutoPhrase> = {}): AutoPhrase => ({
  index: 10, section: 'full', genre: 'house-deep-house', tempo: 128, drums: bar16((r) => r % 4 === 0),
  acid: Array.from({ length: 32 }, () => ({ note: 36 })), ...o,
});
const settings = (o: Partial<AutomationSound> = {}, moves: Partial<AutomationSound['moves']> = {}): AutomationSound => {
  const d = defaultAutomation();
  return { ...d, ...o, moves: { ...d.moves, ...moves } };
};
const plan = (p: AutoPhrase, prev: AutoPhrase | null, next: AutoPhrase | null, s = settings(), t0 = 10): Plan => planPhrase(p, { t0, row: ROW, prev, next, settings: s });
const lane = (pl: Plan, strip: Lane['strip'], param: Lane['param']) => pl.lanes.find((l) => l.strip === strip && l.param === param)!;
const flat = (l: Lane) => l.pts.every((p) => Math.abs(p.v - NEUTRAL[l.param]) < 1e-6);
const allFlat = (pl: Plan) => pl.lanes.every(flat) && pl.events.length === 0 && pl.moves.length === 0;

describe('automation settings', () => {
  test('the move list and default match the stream sound settings', () => {
    expect([...MOVE_IDS]).toEqual(AUTO_MOVES.map((m) => m.id));
    expect(defaultAutomation()).toEqual(defaultSound().automation);
  });
  test('amount maps to depth: 0 none, 0.5 as designed, 1 deeper', () => {
    expect(depthOf(0)).toBe(0);
    expect(depthOf(0.5)).toBe(1);
    expect(depthOf(1)).toBeCloseTo(1.6);
  });
});

describe('per-genre table', () => {
  test('every family of the genre map has a row, every genre resolves', () => {
    for (const g of ALL_GENRES) {
      expect(FAMILY_AUTO[g.family]).toBeDefined();
      const a = autoFor(g.id);
      for (const v of [a.build, a.riser, a.pump, a.throws, a.wobble, a.breakdown, a.rides, a.swap]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    }
  });
  test('sidechain is deep for house and future bass, subtle for ambient and dub techno', () => {
    for (const deep of ['house-deep-house', 'future-bass', 'melodic-dubstep']) expect(autoFor(deep).pump).toBeGreaterThanOrEqual(0.5);
    for (const soft of ['ambient-drone', 'dub-techno', 'dub-reggae']) expect(autoFor(soft).pump).toBeLessThanOrEqual(0.15);
  });
  test('wobble only in the wobbling bass genres; dub genres throw dub-style', () => {
    for (const w of ['riddim', 'deep-dubstep', 'psybass']) { expect(autoFor(w).wobble).toBeGreaterThan(0); expect(autoFor(w).rates.length).toBeGreaterThan(0); }
    for (const n of ['house-deep-house', 'techno', 'ambient-drone', 'liquid-dnb']) expect(autoFor(n).wobble).toBe(0);
    expect(autoFor('dub-techno').dub).toBe(true);
    expect(autoFor('techno').dub).toBe(false);
  });
});

describe('sections', () => {
  test('a build raises the high-pass toward the drop and the drop snaps it open', () => {
    const brk = phrase({ section: 'break', index: 6 }), build = phrase({ section: 'build', index: 7 }), drop = phrase({ section: 'groove', index: 8 });
    const pb = plan(brk, phrase({ index: 5 }), build), pl = plan(build, brk, drop), pd = plan(drop, build, phrase({ index: 9 }));
    const hpBreak = lane(pb, 'pad', 'hp').pts, hp = lane(pl, 'pad', 'hp').pts;
    expect(hp.at(-1)!.v).toBeGreaterThan(300);
    for (let i = 1; i < hp.length; i++) expect(hp[i]!.v).toBeGreaterThanOrEqual(hp[i - 1]!.v - 1e-9);
    // the break is the first half of the window: it ends where the build starts
    expect(hpBreak.at(-1)!.v).toBeCloseTo(hp[0]!.v, 3);
    // the low-pass opens across the window
    expect(lane(pb, 'pad', 'lp').pts[0]!.v).toBeLessThan(lane(pl, 'pad', 'lp').pts.at(-1)!.v);
    expect(pl.moves).toContain('filterBuild');
    // the drop: 12 ms in, everything open again
    const dropHp = lane(pd, 'pad', 'hp').pts[0]!;
    expect(dropHp.t - 10).toBeLessThan(0.02);
    expect(dropHp.v).toBe(NEUTRAL.hp);
    expect(lane(pd, 'pad', 'hpQ').pts[0]!.v).toBe(NEUTRAL.hpQ);
    // resonance is only a hint
    for (const p of lane(pl, 'pad', 'hpQ').pts) expect(p.v).toBeLessThanOrEqual(Q_CAP);
  });
  test('a build into a drop has a riser, a snare roll and an impact on the drop, all capped', () => {
    const build = phrase({ section: 'build', index: 7 }), drop = phrase({ section: 'full', index: 8 });
    const pl = plan(build, phrase({ index: 6 }), drop), pd = plan(drop, build, null);
    const riser = pl.events.find((e) => e.kind === 'riser')!;
    expect(riser).toBeDefined();
    expect(riser.t + (riser as { dur: number }).dur).toBeCloseTo(10 + 32 * ROW, 6);
    const snares = pl.events.filter((e) => e.kind === 'snare');
    expect(snares.length).toBeGreaterThan(8);
    // denser at the end: 32nds in the last four rows
    expect(snares.filter((e) => e.t >= 10 + 28 * ROW).length).toBeGreaterThanOrEqual(4);
    const impact = pd.events.find((e) => e.kind === 'impact')!;
    expect(impact.t).toBe(10);
    const loud = plan(build, phrase({ index: 6 }), drop, settings({ amount: 1 }));
    for (const e of [...loud.events, ...plan(drop, build, null, settings({ amount: 1 })).events]) if (e.kind !== 'snare') expect(e.peak).toBeLessThanOrEqual(RISER_CAP);
  });
  test('a break fades the drums and opens the pads into the reverb; the build brings the drums back', () => {
    const brk = phrase({ section: 'break', index: 6 }), build = phrase({ section: 'build', index: 7 });
    const pb = plan(brk, phrase({ index: 5 }), build), pl = plan(build, brk, phrase({ index: 8 }));
    expect(lane(pb, 'drums', 'level').pts.at(-1)!.v).toBeLessThan(0.7);
    expect(lane(pb, 'pad', 'verb').pts.at(-1)!.v).toBeGreaterThan(0.1);
    expect(lane(pl, 'drums', 'level').pts.at(-1)!.v).toBeCloseTo(1, 5);
  });
  test('an intro opens its low-pass; a plain groove only rides', () => {
    const pi = plan(phrase({ section: 'intro', index: 0 }), null, phrase({ index: 1 }));
    const lp = lane(pi, 'chip', 'lp').pts;
    expect(lp[0]!.v).toBeLessThan(lp.at(-1)!.v);
    const pg = plan(phrase({ section: 'groove', index: 1 }), phrase({ index: 0 }), phrase({ index: 2 }));
    expect(pg.moves).not.toContain('filterBuild');
    expect(pg.moves).toContain('rides');
  });
});

describe('sidechain', () => {
  test('pads duck on every kick, deeper for house than for dub techno', () => {
    const p = plan(phrase(), null, null);
    const duck = lane(p, 'pad', 'duck').pts;
    for (const r of [0, 4, 8, 12, 16]) { const t = 10 + r * ROW; expect(valueAt(duck, t + 0.004, 1)).toBeLessThan(0.75); }
    const min = (pl: Plan) => Math.min(...lane(pl, 'pad', 'duck').pts.map((x) => x.v));
    const dub = plan(phrase({ genre: 'dub-techno' }), null, null);
    expect(min(p)).toBeLessThan(min(dub));
    expect(min(dub)).toBeGreaterThan(0.8);
  });
  test('the envelope never steps: each kick starts from the value the release had reached', () => {
    const pts = duckPts([0, 0.1, 0.2], 0.4, 0.004, 0.25, 0);
    const second = pts.find((p) => p.t === 0.1)!;
    expect(second.v).toBeCloseTo(valueAt(pts.filter((p) => p.t < 0.1), 0.1, 1), 1);
    for (const p of pts) { expect(p.v).toBeGreaterThanOrEqual(0.4 - 1e-9); expect(p.v).toBeLessThanOrEqual(1); }
  });
  test('kicks come from tumut or from pipip\'s noise column', () => {
    expect(kickRows({ drums: bar16((r) => r % 8 === 0) })).toEqual([0, 8, 16, 24]);
    const rows = Array.from({ length: 32 }, (_, r) => `--- . .. ...|--- . .. ...|--- . .. ...|${r % 16 === 0 ? 'C-3 8 38 ...' : '--- . .. ...'}`);
    expect(kickRows({ drums: Array.from({ length: 32 }, () => []), rows })).toEqual([0, 16]);
  });
});

describe('wobble', () => {
  test('a riddim drop wobbles wubuw\'s filter on the tempo grid; house does not', () => {
    const p = plan(phrase({ genre: 'riddim' }), null, null);
    expect(p.moves).toContain('wobble');
    const w = lane(p, 'bass', 'wob').pts;
    expect(w.length).toBeGreaterThan(16);
    expect(Math.min(...w.map((x) => x.v))).toBeLessThan(2000);
    // open on every grid line of its rate: an eighth at most per cycle, so the bar's downbeat is open
    expect(valueAt(w, 10 + 16 * ROW, 0)).toBeGreaterThan(2000);
    expect(plan(phrase(), null, null).moves).not.toContain('wobble');
    expect(flat(lane(plan(phrase(), null, null), 'bass', 'wob'))).toBe(true);
  });
});

describe('throws', () => {
  test('the last lead note before a gap is thrown; dub genres ring the feedback up (never past the cap)', () => {
    const lead = { notes: [{ row: 0, len: 2, arp: false }, { row: 4, len: 4, arp: false }] };
    let found: Plan | null = null;
    for (let i = 0; i < 40 && !found; i++) { const pl = plan(phrase({ genre: 'dub-techno', index: i, lead }), null, null, settings({ amount: 1 })); if (pl.moves.includes('throws')) found = pl; }
    expect(found).not.toBeNull();
    const dly = lane(found!, 'lead', 'dly').pts;
    expect(Math.max(...dly.map((x) => x.v))).toBeGreaterThan(0.4);
    // the send opens on the note (row 4) and closes after it
    expect(valueAt(dly, 10 + 5 * ROW, 0)).toBeGreaterThan(0.4);
    expect(dly.at(-1)!.v).toBe(0);
    const fb = lane(found!, 'fx', 'fb').pts;
    expect(Math.max(...fb.map((x) => x.v))).toBeGreaterThan(0.6);
    expect(Math.max(...fb.map((x) => x.v))).toBeLessThanOrEqual(FB_CAP);
    expect(fb.at(-1)!.v).toBe(NEUTRAL.fb);
  });
});

describe('transitions', () => {
  test('a genre change: the outgoing bar cuts the bass and echoes out; the incoming bar reopens', () => {
    const out = plan(phrase({ index: 4 }), null, phrase({ index: 5, genre: 'techno' }));
    expect(out.moves).toContain('transitions');
    expect(lane(out, 'bass', 'hp').pts.at(-1)!.v).toBeGreaterThan(150);
    expect(Math.max(...lane(out, 'lead', 'dly').pts.map((x) => x.v))).toBeGreaterThan(0.3);
    const inc = plan(phrase({ index: 5, genre: 'techno' }), phrase({ index: 4 }), phrase({ index: 6, genre: 'techno' }));
    expect(inc.moves).toContain('transitions');
    // the incoming bass is in on the downbeat
    expect(lane(inc, 'bass', 'hp').pts[0]!.v).toBe(NEUTRAL.hp);
    expect(lane(inc, 'pad', 'lp').pts[0]!.v).toBeLessThan(lane(inc, 'pad', 'lp').pts.at(-1)!.v);
    // no change, no transition
    expect(plan(phrase({ index: 4 }), phrase({ index: 3 }), phrase({ index: 5 })).moves).not.toContain('transitions');
  });
  test('a deck outro closes the filters and cuts the bass', () => {
    const o = planOutro(5, ROW, 2, defaultAutomation(), 'techno');
    const bass = o.lanes.find((l) => l.strip === 'bass' && l.param === 'hp')!.pts;
    expect(bass.at(-1)!.v).toBeGreaterThan(150);
    const lp = o.lanes.find((l) => l.strip === 'pad' && l.param === 'lp')!.pts;
    expect(lp.at(-1)!.v).toBeLessThan(2000);
    expect(planOutro(5, ROW, 2, settings({ on: false }), 'techno').lanes.length).toBe(0);
  });
});

describe('off and amount 0 are flat', () => {
  const brk = phrase({ section: 'break', index: 6 }), build = phrase({ section: 'build', index: 7, lead: { notes: [{ row: 2, len: 2, arp: false }] } }), drop = phrase({ section: 'groove', index: 8, genre: 'riddim' });
  const cases: [AutoPhrase, AutoPhrase | null, AutoPhrase | null][] = [[brk, null, build], [build, brk, drop], [drop, build, phrase({ genre: 'techno' })]];
  test('amount 0', () => { for (const [p, a, b] of cases) expect(allFlat(plan(p, a, b, settings({ amount: 0 })))).toBe(true); });
  test('automation off', () => { for (const [p, a, b] of cases) expect(allFlat(plan(p, a, b, settings({ on: false })))).toBe(true); });
  test('each move off is flat for that move', () => {
    for (const m of MOVE_IDS) for (const [p, a, b] of cases) expect(plan(p, a, b, settings({ amount: 1 }, { [m]: false })).moves).not.toContain(m);
    // filter build off: the build's high-pass stays put
    expect(flat(lane(plan(build, brk, drop, settings({}, { filterBuild: false })), 'pad', 'hp'))).toBe(true);
    expect(flat(lane(plan(phrase(), null, null, settings({}, { sidechain: false })), 'pad', 'duck'))).toBe(true);
  });
});

describe('scheduling', () => {
  class FakeParam implements ParamLike {
    value = 20; calls: { kind: string; t: number; v?: number }[] = [];
    cancelScheduledValues(t: number) { this.calls.push({ kind: 'cancel', t }); }
    cancelAndHoldAtTime(t: number) { this.calls.push({ kind: 'hold', t }); }
    setValueAtTime(v: number, t: number) { this.calls.push({ kind: 'set', t, v }); }
    linearRampToValueAtTime(v: number, t: number) { this.calls.push({ kind: 'ramp', t, v }); }
  }
  test('nothing is ever scheduled in the past, even for a phrase planned late', () => {
    const pl = plan(phrase({ section: 'build', index: 7 }), phrase({ section: 'break' }), phrase({ index: 8 }));
    for (const l of pl.lanes) {
      const p = new FakeParam();
      const now = 10.3; // the clock is already 0.3 s into the phrase
      applyLane(p, [], l.pts, pl.t0, now);
      for (const c of p.calls) expect(c.t).toBeGreaterThan(now);
    }
    expect(future([{ t: 1, v: 0 }, { t: 3, v: 2 }], 2, 0)).toEqual([{ t: 2, v: 1 }, { t: 3, v: 2 }]);
  });
  test('each lane holds where the last one left the param (continuous), and a flat lane schedules nothing', () => {
    const p = new FakeParam();
    const a: Pt[] = [{ t: 1, v: 100 }, { t: 2, v: 200 }];
    const prev = applyLane(p, [], a, 1, 0);
    const next = applyLane(p, prev, [{ t: 2.5, v: 50 }], 2, 0.5);
    expect(next[0]).toEqual({ t: 2, v: 200 });
    const before = p.calls.length;
    applyLane(p, next, [{ t: 3, v: 50 }], 2.6, 0.5);
    expect(p.calls.length).toBe(before);
  });
  test('every lane is time-ordered with no two points at the same time; plans never reach before t0', () => {
    const c = new Composer(42);
    let prev: Phrase | null = null, cur = c.next(), t = 3;
    for (let i = 0; i < 48; i++) {
      const next = c.next();
      const pl = planPhrase(cur, { t0: t, row: 15 / cur.tempo, prev, next, settings: settings({ amount: 1 }) });
      for (const l of pl.lanes) for (let j = 0; j < l.pts.length; j++) { expect(l.pts[j]!.t).toBeGreaterThanOrEqual(t); if (j) expect(l.pts[j]!.t).toBeGreaterThan(l.pts[j - 1]!.t); expect(Number.isFinite(l.pts[j]!.v)).toBe(true); }
      for (const e of pl.events) expect(e.t).toBeGreaterThanOrEqual(t);
      t += 32 * (15 / cur.tempo); prev = cur; cur = next;
    }
  });
});
