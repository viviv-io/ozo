// modom in Generate: curves land on bar lines, the bus never zips, and nothing sticks after a genre switch.
import { describe, expect, test } from 'bun:test';
import { MOODS, NEUTRAL, TRANSITIONS, type MacroState } from '../../moods';
import { FakeContext } from '../flow/test/fakeAudio';
import { Generator } from '../generator';
import type { GenIndex } from '../genindex';
import { stationApi } from '../voices/api';
import { GENRE_IDS } from '../voices/genres';
import { GENRE_MOODS, nearestMood } from './driver';
import { DEZIP, normalised, paramsFor, type ParamValues } from './stage';

const emptyIndex: GenIndex = { version: 1, made: 'test', counts: { rows: 0, playable: 0, by_role: {}, excluded: {} }, rows: [] };
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

type Logged = { kind: string; v: number; t: number };
type FakeP = { log: Logged[]; value: number };

async function harness() {
  const ctx = new FakeContext();
  const gen = new Generator({ index: emptyIndex, seed: 7, sink: null, timers: false, primeMs: 0, context: () => ctx as unknown as AudioContext, voiceFactory: () => new Promise(() => undefined) });
  const bars: { bar: number; time: number; barSeconds: number }[] = [];
  gen.voices.onBar((b) => bars.push({ bar: b.bar, time: b.time, barSeconds: b.barSeconds }));
  // Watch the stage's params: wrap its targets after build (play makes the nodes).
  gen.modom.stage.history = true;
  await gen.play();
  let clock = 0;
  const run = async (seconds: number, step = 0.05) => {
    const to = clock + seconds;
    for (; clock < to; clock += step) { ctx.currentTime = clock; gen.flow.pumpNow(); if (Math.round(clock / step) % 20 === 0) await flush(); }
  };
  const targets = (gen.modom.stage as unknown as { targets: { name: keyof ParamValues; params: FakeP[]; map?: (v: number) => number }[] }).targets;
  return { ctx, gen, api: stationApi(gen), bars, run, targets, now: () => clock };
}

/** Sample the knob timeline at audio rate: the largest step between two samples. */
function maxKnobStep(gen: Generator, from: number, to: number, sr = 8000): { step: number; kindJump: number } {
  const tl = gen.modom.stage.timeline;
  let prev = tl.knobsAt(from), step = 0, kindJump = 0;
  for (let i = 1, n = Math.ceil((to - from) * sr); i <= n; i++) {
    const k = tl.knobsAt(from + i / sr);
    for (const m of ['brightness', 'space', 'grit', 'width', 'density', 'energy', 'transition'] as const) step = Math.max(step, Math.abs(k[m] - prev[m]));
    if (k.kind !== prev.kind) kindJump = Math.max(kindJump, k.transition, prev.transition);
    prev = k;
  }
  return { step, kindJump };
}

describe('modom stage', () => {
  test('neutral macros and every transition at 0 leave the bus as it was', () => {
    const flat: ParamValues = { hp: 20, cutoff: 20000, shelf: 0, dry: 1, wet: 0, side: 1, send: 0, level: 1 };
    expect(paramsFor({ ...NEUTRAL, transition: 0, kind: null })).toEqual(flat);
    for (const id of Object.keys(TRANSITIONS)) expect(paramsFor({ ...NEUTRAL, transition: 0, kind: id })).toEqual(flat);
    // and each transition at full does something
    for (const id of Object.keys(TRANSITIONS)) expect(paramsFor({ ...NEUTRAL, transition: 1, kind: id })).not.toEqual(flat);
  });

  test('every genre has a home mood modom knows', () => {
    for (const g of GENRE_IDS) expect(MOODS[GENRE_MOODS[g]!]).toBeDefined();
  });
});

describe('modom inside Generate', () => {
  test('sections start on bar lines (build and breakdown on phrase lines) and the knob follows modom\'s curve', async () => {
    const h = await harness();
    await h.run(6);
    expect(h.api.breakdown(8).ok).toBe(true);
    await h.run(30);
    const seg = h.gen.modom.stage.timeline.list('transition').find((s) => s.kind === 'space-out' && s.to === 1)!;
    expect(seg).toBeDefined();
    const bar = h.bars.find((b) => Math.abs(b.time - seg.t0) < 1e-6)!;
    expect(bar).toBeDefined();
    expect(bar.bar % 4).toBe(0);
    // the curve ends exactly 8 bars later, on a bar line
    expect(seg.t1).toBeCloseTo(bar.time + 8 * bar.barSeconds, 6);
    expect(seg.shape).toBe(TRANSITIONS['space-out']!.shape);
    // the drop: filter closes on the next bar line, opens one bar later
    expect(h.api.drop(4).ok).toBe(true);
    await h.run(8);
    const fd = h.gen.modom.stage.timeline.list('transition').find((s) => s.kind === 'filter-drop' && s.to === 1)!;
    expect(h.bars.some((b) => Math.abs(b.time - fd.t0) < 1e-6)).toBe(true);
    expect(h.bars.some((b) => Math.abs(b.time - fd.t1) < 1e-6)).toBe(true);
  });

  test('no zipper noise: every knob moves smoothly at audio rate, and every node ramp is a straight line within limits', async () => {
    const h = await harness();
    await h.run(4);
    const t0 = h.now();
    h.api.build(4); await h.run(14);
    h.gen.setGenre('ambient'); await h.run(5);
    h.api.nudge('grittier'); h.api.rewind(); await h.run(8);
    h.api.breakdown(4); await h.run(3);
    h.gen.setGenre('neurofunk'); await h.run(20);
    // knob level: no sample-to-sample step bigger than a full-scale move over modom's 10 ms DEZIP
    const { step, kindJump } = maxKnobStep(h.gen, t0, h.now());
    expect(step).toBeLessThanOrEqual(1 / (DEZIP * 8000) + 1e-6);
    // a transition only hands the knob to another when it is at 0
    expect(kindJump).toBeLessThan(1e-3);
    // node level: ramps only (no instant sets after the first), and no ramp faster than full scale in 10 ms
    for (const tg of h.targets) for (const p of tg.params) {
      const ev = p.log.filter((e) => e.t >= t0).sort((a, b) => a.t - b.t);
      for (let i = 1; i < ev.length; i++) {
        const dt = ev[i]!.t - ev[i - 1]!.t;
        const dn = Math.abs(normalised(tg.name, ev[i]!.v) - normalised(tg.name, ev[i - 1]!.v));
        if (dt < 1e-9) expect(dn).toBeLessThan(0.02);
        else expect(dn / dt).toBeLessThanOrEqual(1 / DEZIP + 1e-6);
      }
    }
  });

  test('no stuck macros after a genre switch in the middle of a transition', async () => {
    const h = await harness();
    await h.run(4);
    h.api.breakdown(8);
    await h.run(12); // the space-out is mid-way
    expect(h.gen.modom.stage.timeline.knobsAt(h.now()).transition).toBeGreaterThan(0.05);
    h.gen.setGenre('techno');
    await h.run(40);
    const k = h.gen.modom.stage.timeline.knobsAt(h.now());
    expect(k.transition).toBe(0);
    // the section ended and handed the macros back: they rest on a target, not half way through a curve
    const target = h.gen.modom.macros;
    for (const m of ['brightness', 'space', 'grit', 'width'] as const) expect(k[m]).toBeCloseTo(target[m], 6);
    expect(h.gen.modom.stage.timeline.end()).toBeLessThan(h.now());
    // the nodes' last values are the target's
    const want = paramsFor({ ...(target as MacroState), transition: 0, kind: null });
    for (const tg of h.targets) for (const p of tg.params) {
      const last = p.log[p.log.length - 1];
      if (!last) continue;
      const v = tg.map ? tg.map(want[tg.name]) : want[tg.name];
      expect(last.v).toBeCloseTo(v, 4);
    }
    expect(h.api.state().section.kind).toBe('normal');
  });

  test('a genre switch carries the macros to its home mood with the transition modom picks', async () => {
    const h = await harness();
    await h.run(4);
    h.gen.setGenre('ambient');
    await h.run(14);
    expect(nearestMood(h.gen.modom.macros)).toBe('dreamy');
    const kinds = h.gen.modom.stage.timeline.list('transition').map((s) => s.kind);
    expect(kinds).toContain('washout'); // energy falls from neutral 0.5 to dreamy 0.3: a wash, not a full space-out
    h.gen.setGenre('keygen');
    await h.run(14);
    expect(h.gen.modom.stage.timeline.list('transition').map((s) => s.kind)).toContain('riser');
    expect(h.gen.mood().dials.brightness).toBeCloseTo(MOODS.bright!.targets.brightness, 1);
  });

  test('build rises into the drop on its own; rewind restarts the motif on the downbeat after the tape stop', async () => {
    const h = await harness();
    await h.run(4);
    h.api.build(4);
    await h.run(30);
    const sections = h.gen.log.pending().filter((e) => e.type === 'section').map((e) => String(e.section));
    expect(sections).toContain('build');
    expect(sections).toContain('drop');
    let seeded = 0;
    const orig = h.gen.flow.setSeed.bind(h.gen.flow);
    h.gen.flow.setSeed = (s: number) => { seeded++; return orig(s); };
    h.api.rewind();
    await h.run(2);
    expect(seeded).toBe(0); // still in the tape stop
    await h.run(10);
    expect(seeded).toBe(1);
  });

  test('nudges step toward their mood, and drift moves only on its phrase lines', async () => {
    const h = await harness();
    await h.run(4);
    const before = h.gen.modom.macros.brightness;
    expect(h.api.nudge('darker').ok).toBe(true);
    expect(h.api.nudge('sparklier').ok).toBe(false);
    expect(h.gen.modom.macros.brightness).toBeLessThan(before);
    h.api.drift(true, 8);
    await h.run(120);
    const drifts = h.gen.log.pending().filter((e) => e.type === 'mood' && String(e.why).startsWith('drift'));
    expect(drifts.length).toBeGreaterThan(1);
    for (const d of drifts) expect(Number(d.bar) % 8).toBe(0);
  });
});
