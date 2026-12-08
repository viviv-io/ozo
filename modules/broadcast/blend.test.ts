import { describe, expect, test } from 'bun:test';
import { activeWeights, applyBlendPatch, barsText, BLEND_DEFAULTS, blendStep, densityAt, fmDensityBias, morphScale, nearness, resolveGenre, BlendStore, ChatNudges, effectiveWeights, Evolver, holdBars, pickNext, type BlendSettings } from './blend';

const S = (p: Partial<BlendSettings> = {}): BlendSettings => ({ ...BLEND_DEFAULTS, on: true, ...p, weights: p.weights ?? { jungle: 1, halftime: 1, ambient: 1 } });
/** A repeatable random: a fixed list, cycled. */
const seq = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]; };
const BAR_MS_AT_120 = 2000;

describe('settings', () => {
  test('unknown genres are dropped, 0 or null takes a genre out, numbers are clamped', () => {
    const s = applyBlendPatch(S(), { weights: { jungle: 0, nope: 1, techno: 3, halftime: null }, drift: 7, chatPull: -1, minBars: 1 });
    expect(s.weights).toEqual({ ambient: 1, techno: 1 });
    expect(s.drift).toBe(1); expect(s.chatPull).toBe(0); expect(s.minBars).toBe(4);
  });
  test('min never passes max: raising the min alone lifts the max with it', () => {
    expect(applyBlendPatch(S({ minBars: 16, maxBars: 64 }), { minBars: 100 })).toMatchObject({ minBars: 100, maxBars: 100 });
    expect(applyBlendPatch(S({ minBars: 16, maxBars: 64 }), { maxBars: 8 })).toMatchObject({ minBars: 8, maxBars: 8 });
  });
});

describe('chat nudges', () => {
  test('a viewer counts once (their latest vote) and votes fade with the half-life', () => {
    let t = 0; const n = new ChatNudges(() => t);
    n.vote('a', 'jungle'); n.vote('a', 'ambient'); n.vote('b', 'ambient');
    expect(n.strengths(5)).toEqual({ ambient: 2 });
    t = 5 * 60_000; expect(n.strengths(5).ambient).toBeCloseTo(1, 5);
    t = 60 * 60_000; expect(n.strengths(5)).toEqual({});
  });
  test('chat leans the blend, never replaces it, and only inside it', () => {
    const s = S({ chatPull: 0.5 });
    const none = effectiveWeights(s);
    expect(Object.values(none).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    const lots = effectiveWeights(s, { ambient: 20, techno: 50 });
    // ambient gains, the others keep a share, techno (not in the blend) gets nothing
    expect(lots.ambient).toBeGreaterThan(none.ambient);
    expect(lots.jungle).toBeGreaterThan(0.2);
    expect(lots.techno).toBeUndefined();
    // at most chatPull of the blend's weight: 1 + 0.5*3 = 2.5 of 4.5
    expect(lots.ambient).toBeCloseTo(2.5 / 4.5, 9);
  });
  test('one vote is a lean, not the full pull', () => {
    const s = S({ chatPull: 1 });
    expect(effectiveWeights(s, { ambient: 1 }).ambient).toBeLessThan(effectiveWeights(s, { ambient: 4 }).ambient);
  });
  test('chat pull 0 ignores chat', () => {
    const s = S({ chatPull: 0 });
    expect(effectiveWeights(s, { ambient: 9 })).toEqual(effectiveWeights(s));
  });
});

describe('picking and holding', () => {
  test('never picks the current genre; null when nothing else is in the blend', () => {
    for (let r = 0; r < 1; r += 0.05) expect(pickNext({ jungle: 0.5, halftime: 0.5 }, 'jungle', [], 0.5, r)).toBe('halftime');
    expect(pickNext({ jungle: 1 }, 'jungle', [], 0, 0.3)).toBeNull();
  });
  test('smoothing prefers a neighbour in energy (jungle → dnb over ambient)', () => {
    const w = { dnb: 0.5, ambient: 0.5 };
    const count = (smooth: number) => { let d = 0; for (let i = 0; i < 100; i++) if (pickNext(w, 'jungle', [], smooth, i / 100) === 'dnb') d++; return d; };
    expect(count(1)).toBeGreaterThan(80);
    expect(Math.abs(count(0) - 50)).toBeLessThanOrEqual(1);
  });
  test('hold stays between the least and the most; more drift holds shorter', () => {
    for (const r of [0, 0.5, 1]) for (const w of [0.1, 1]) {
      const h = holdBars(S({ minBars: 16, maxBars: 64, drift: 0.3 }), w, 1, r);
      expect(h).toBeGreaterThanOrEqual(16); expect(h).toBeLessThanOrEqual(64);
    }
    expect(holdBars(S({ drift: 1 }), 1, 1, 0.5)).toBeLessThan(holdBars(S({ drift: 0 }), 1, 1, 0.5));
  });
});

describe('the evolver', () => {
  test('off: never moves', () => {
    const e = new Evolver(seq(0.5)); const s = S({ on: false });
    for (let t = 0; t < 1000 * BAR_MS_AT_120; t += 1000) expect(e.tick(t, 120, s, effectiveWeights(s))).toBeNull();
  });
  test('on: moves on by itself, never holds past the most, never repeats back to back', () => {
    const e = new Evolver(seq(0.1, 0.7, 0.4, 0.9, 0.25)); const s = S({ minBars: 8, maxBars: 16, drift: 0.5 }); const w = effectiveWeights(s);
    e.adopt('jungle', s, w, 'start');
    const moves: { t: number; id: string }[] = [];
    for (let t = 0; t <= 400 * BAR_MS_AT_120; t += 250) { const m = e.tick(t, 120, s, w); if (m) moves.push({ t, id: m }); }
    expect(moves.length).toBeGreaterThan(20);
    let prevT = 0, prev = 'jungle';
    for (const m of moves) {
      expect(m.id).not.toBe(prev);
      expect((m.t - prevT) / BAR_MS_AT_120).toBeLessThanOrEqual(16.2);
      expect((m.t - prevT) / BAR_MS_AT_120).toBeGreaterThanOrEqual(7.8);
      prevT = m.t; prev = m.id;
    }
    // every genre in the blend gets played
    expect(new Set(moves.map((m) => m.id))).toEqual(new Set(['jungle', 'halftime', 'ambient']));
  });
  test('a start genre outside the blend gives way after the least', () => {
    const e = new Evolver(seq(0.5)); const s = S({ minBars: 8, maxBars: 64 }); const w = effectiveWeights(s);
    e.adopt('techno', s, w, 'start');
    let moved: number | null = null;
    for (let t = 0; t < 100 * BAR_MS_AT_120 && moved === null; t += 250) if (e.tick(t, 120, s, w)) moved = t;
    expect(moved! / BAR_MS_AT_120).toBeCloseTo(8, 0);
  });
  test('lowering the most takes effect on the playing genre at once', () => {
    const e = new Evolver(seq(0.99)); const s = S({ minBars: 64, maxBars: 128, drift: 0 }); const w = effectiveWeights(s);
    e.adopt('jungle', s, w, 'start'); e.tick(0, 120, s, w);
    const tight = { ...s, minBars: 4, maxBars: 4 };
    let moved = null as string | null;
    for (let t = 250; t <= 4 * BAR_MS_AT_120 && !moved; t += 250) moved = e.tick(t, 120, tight, w);
    expect(moved).not.toBeNull();
  });
  test('the dashboard\'s next genre moves at once', () => {
    const e = new Evolver(seq(0.5)); const s = S(); const w = effectiveWeights(s);
    e.adopt('jungle', s, w, 'start'); e.tick(0, 120, s, w, 3);
    expect(e.tick(250, 120, s, w, 3)).toBeNull();
    expect(e.tick(500, 120, s, w, 4)).not.toBeNull();
  });
});

test('bars read with their time', () => {
  expect(barsText(32)).toBe('32 bars · ~53 s');
  expect(barsText(128)).toBe('128 bars · ~3.5 min');
});

describe('the store', () => {
  test('saved settings replace the default blend; votes count only when on and in the blend', () => {
    let saved: BlendSettings | null = null;
    const b = new BlendStore({ weights: { techno: 0.5 } }, (s) => { saved = s; });
    expect(b.settings.weights).toEqual({ techno: 0.5 });
    expect(b.vote('u', 'techno')).toBe('off');
    b.set({ on: true });
    expect(saved!.on).toBe(true);
    expect(b.vote('u', 'jungle')).toBe('not-in-blend');
    expect(b.vote('u', 'techno')).toBe('counted');
    expect(b.view().chat).toEqual({ techno: 1 });
  });
  test('no saved file: the default blend', () => {
    expect(new BlendStore(null).settings.weights).toEqual(BLEND_DEFAULTS.weights);
  });
  test('reports go stale after 15 s', () => {
    let t = 0; const b = new BlendStore(null, () => {}, () => t);
    b.report({ stream: 'ozo-d', genre: 'jungle', held: 3, hold: 40, by: 'blend' });
    expect(b.view().now).toHaveLength(1);
    t = 16_000; expect(b.view().now).toHaveLength(0);
  });
});

describe('the page step', () => {
  const view = (s: BlendSettings, skip = 0) => ({ settings: s, effective: effectiveWeights(s), chat: {}, skip, now: [] });
  test('a move the owner path applies a bar late is not taken for an owner pick', () => {
    const e = new Evolver(seq(0.5)); const v = view(S({ minBars: 4, maxBars: 4 }));
    let owner: string | null = 'jungle', seen: string | null = null, move: string | null = null, t = 0;
    ({ seen } = blendStep(e, v, owner, seen, 120, t));
    expect(e.state).toMatchObject({ current: 'jungle', by: 'start' });
    while (!move) { t += 250; ({ seen, move } = blendStep(e, v, owner, seen, 120, t)); }
    // the owner's genre still reads jungle for a moment (the switch waits for the bar line)
    t += 250; ({ seen } = blendStep(e, v, owner, seen, 120, t));
    expect(e.state.current).toBe(move);
    owner = move; t += 250; ({ seen } = blendStep(e, v, owner, seen, 120, t));
    expect(e.state).toMatchObject({ current: move, by: 'blend' });
  });
  test('an owner pick is adopted and holds; songs pause the clock', () => {
    const e = new Evolver(seq(0.5)); const v = view(S({ minBars: 8, maxBars: 8 }));
    let seen: string | null = null;
    ({ seen } = blendStep(e, v, 'jungle', seen, 120, 0));
    ({ seen } = blendStep(e, v, 'ambient', seen, 120, 250));
    expect(e.state).toMatchObject({ current: 'ambient', by: 'owner' }); expect(e.state.held).toBeLessThan(0.2);
    for (let t = 500; t < 100 * BAR_MS_AT_120; t += 250) expect(blendStep(e, v, 'ambient', seen, null, t).move).toBeNull();
  });
});

describe('fm genres, density and morph', () => {
  test('fm has its own weights; the engine picks which play', () => {
    const s = applyBlendPatch(S(), { engine: 'fm', fmWeights: { amapiano: 0.7, 'liquid-dnb': 0.3, halftime: 1, gospel_nope: 1 } });
    expect(s.engine).toBe('fm');
    expect(s.fmWeights.amapiano).toBe(0.7);
    expect(s.fmWeights.halftime).toBeUndefined(); // not an fm id
    expect(activeWeights(s)).toBe(s.fmWeights);
    expect(Object.keys(effectiveWeights(s))).toContain('amapiano');
    expect(Object.keys(effectiveWeights(s))).not.toContain('halftime'); // Generate's list rests while fm plays
  });
  test('words resolve against the catalogue playing; voice-led fm genres are left out', () => {
    expect(resolveGenre('generate', 'ukg')).toBe('future-garage');
    expect(resolveGenre('fm', 'amapiano')).toBe('amapiano');
    expect(resolveGenre('fm', 'lofi')).toBe('lo-fi-hip-hop');
    expect(resolveGenre('fm', 'gospel')).toBeNull();
    expect(resolveGenre('generate', 'amapiano')).toBeNull();
  });
  test('fm neighbours are close on its map', () => {
    expect(nearness('fm', 'liquid-dnb', 'rolling-dnb')!.d).toBeLessThan(nearness('fm', 'liquid-dnb', 'ambient-drone')!.d);
    expect(nearness('fm', 'liquid-dnb', 'rolling-dnb')!.same).toBe(true);
  });
  test('morph: twice as long at 0, the meld\'s own at 0.5, half at 1', () => {
    expect(morphScale(0)).toBeCloseTo(2); expect(morphScale(0.5)).toBeCloseTo(1); expect(morphScale(1)).toBeCloseTo(0.5);
  });
  test('density stays in range, wanders only with drift, and maps to fm\'s lean', () => {
    for (let t = 0; t < 3600; t += 37) {
      const d = densityAt({ density: 0.9, densityDrift: 1 }, t); expect(d).toBeGreaterThanOrEqual(0); expect(d).toBeLessThanOrEqual(1);
      expect(densityAt({ density: 0.4, densityDrift: 0 }, t)).toBe(0.4);
    }
    const seen = new Set<number>(); for (let t = 0; t < 1200; t += 60) seen.add(Math.round(densityAt({ density: 0.5, densityDrift: 1 }, t) * 10));
    expect(seen.size).toBeGreaterThan(3);
    expect(fmDensityBias(0.5)).toBeCloseTo(1);
  });
  test('chat votes resolve against fm while fm plays', () => {
    const b = new BlendStore(null);
    b.set({ on: true, engine: 'fm' });
    expect(b.vote('u', 'liquid')).toBe('counted');
    expect(b.vote('v', 'amapiano')).toBe('not-in-blend');
    expect(b.view().chat).toEqual({ 'liquid-dnb': 1 });
  });
  test('the evolver moves through fm genres', () => {
    const s = applyBlendPatch(S({ minBars: 4, maxBars: 4 }), { engine: 'fm' }); const w = effectiveWeights(s);
    let x = 7; const lcg = () => (x = (x * 48271) % 2147483647) / 2147483647;
    const e = new Evolver(lcg); const seen = new Set<string>();
    for (let t = 0; t < 1000 * BAR_MS_AT_120; t += 250) { const m = e.tick(t, 120, s, w); if (m) seen.add(m); }
    for (const id of seen) expect(s.fmWeights[id]).toBeGreaterThan(0);
    expect(seen.size).toBe(Object.keys(s.fmWeights).length);
  });
});
