import { describe, expect, test } from 'bun:test';
import { FakeContext } from './test/fakeAudio';
import { FlowSource } from './engine';
import { GENRES } from './genres';
import { MOODS } from './moods';

const ANCHORS = [...MOODS, ...GENRES];

/** Runs the real scheduler against a fake AudioContext, advancing its clock by hand. */
function harness() {
  const ctx = new FakeContext();
  const src = new FlowSource(ANCHORS, MOODS[0], { context: () => ctx as unknown as AudioContext, timers: false });
  return { ctx, src };
}

describe('the scheduler plays forever', () => {
  test('a direct Drum & bass pick produces kick and snare hits', async () => {
    const { ctx, src } = harness();
    await src.play();
    src.setMood('dnb', 1);
    for (let t = 0; t < 20; t += 0.02) {
      ctx.currentTime = t;
      src.pumpNow();
    }

    const sequence = src.sequencer();
    const kick = sequence.lanes.find((lane) => lane.name === 'kick');
    const snare = sequence.lanes.find((lane) => lane.name === 'snare');
    expect(kick?.cells.some((cell) => cell.prob > 0)).toBe(true);
    expect(snare?.cells.some((cell) => cell.prob > 0)).toBe(true);
    expect(sequence.history.some((bar) => bar[0].some((hit) => hit > 0))).toBe(true);
    expect(sequence.history.some((bar) => bar[1].some((hit) => hit > 0))).toBe(true);
  });

  test('six simulated hours of blends, key changes and soundscape moves never stop or throw', async () => {
    const { ctx, src } = harness();
    await src.play();
    const errors: unknown[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    let lastStarted = 0;
    let silentChunks = 0;
    const hours = 6;
    const step = 0.05;
    let n = 0;
    for (let t = 0; t < hours * 3600; t += step) {
      ctx.currentTime = t;
      src.pumpNow();
      n += 1;
      // Every 3 minutes: a new blend somewhere in the space; every 7: soundscape; every 11: tonic.
      if (n % 3600 === 0) {
        const g = ANCHORS[(n / 3600) % ANCHORS.length];
        src.setMood(g, 30);
      }
      if (n % 8400 === 0) src.setSoundscape(((n / 8400) % 5) / 4);
      if (n % 13200 === 0) src.setTonic(40 + ((n / 13200) % 12));
      if (n % 1200 === 0) {
        // Something must have started in every minute of music.
        if (ctx.started === lastStarted) silentChunks += 1;
        lastStarted = ctx.started;
      }
    }
    console.error = orig;
    expect(errors).toEqual([]);
    expect(silentChunks).toBe(0);
    expect(ctx.started).toBeGreaterThan(hours * 3600 * 2);
    const snap = src.snapshot();
    expect(Number.isFinite(snap.felt)).toBe(true);
    expect(snap.felt).toBeGreaterThan(40);
  }, 120_000);

  test('a tick that throws is logged and skipped, and the clock keeps moving', async () => {
    const { ctx, src } = harness();
    await src.play();
    const before = src.tickTime();
    const orig = console.error;
    let logged = 0;
    console.error = () => { logged += 1; };
    (src as unknown as { setMix: () => void }).setMix = () => { throw new Error('boom'); };
    for (let i = 0; i < 40; i++) { ctx.currentTime += 0.05; src.pumpNow(); }
    console.error = orig;
    expect(logged).toBeGreaterThan(0);
    expect(src.tickTime()).toBeGreaterThan(before + 1);
  });

  test('after a long stall the scheduler skips ahead instead of bursting', async () => {
    const { ctx, src } = harness();
    await src.play();
    ctx.currentTime = 600; // ten minutes with no timer callbacks (a frozen tab)
    const startedBefore = ctx.started;
    src.pumpNow();
    expect(src.tickTime()).toBeGreaterThan(600);
    expect(ctx.started - startedBefore).toBeLessThan(200);
  });
});

describe('key and mode changes', () => {
  function run(src: FlowSource, ctx: FakeContext, seconds: number, each?: (s: ReturnType<FlowSource['snapshot']>) => void) {
    const end = ctx.currentTime + seconds;
    while (ctx.currentTime < end) { ctx.currentTime += 0.02; src.pumpNow(); each?.(src.snapshot()); }
  }

  test('a transposition lands at bar lines only, one fifth at a time', async () => {
    const { ctx, src } = harness();
    await src.play();
    run(src, ctx, 5);
    src.setTonic(9);
    src.setMode('major', 'jump', 4);
    run(src, ctx, 20);
    expect(src.snapshot().key).toEqual({ tonic: 9, mode: 'major' });
    src.transpose(2, 'fifths', 8); // A -> E -> B
    const seen: number[] = [];
    let lastBar = src.snapshot().bar;
    let lastTonic = 9;
    run(src, ctx, 60, (s) => {
      if (s.key.tonic !== lastTonic) {
        expect(s.bar).not.toBe(lastBar); // the change came with a new bar
        seen.push(s.key.tonic);
        lastTonic = s.key.tonic;
      }
      lastBar = s.bar;
    });
    expect(seen).toEqual([4, 11]);
  });

  test('a Classical blend plays its own chords and the flow returns to ambient cleanly', async () => {
    const { ctx, src } = harness();
    await src.play();
    src.setMood('classical', 10);
    const chords = new Set<string>();
    run(src, ctx, 60, (s) => { if (s.leader === 'classical') chords.add(s.chord); });
    expect(src.snapshot().leader).toBe('classical');
    // C.. A major home (tonic 9): I IV V7 vi etc. are A, D, E7, F#m...
    expect([...chords].some((c) => c === 'E7' || c === 'D' || c === 'F#m' || c === 'Bm')).toBe(true);
    src.setWeights({ classical: 0.5, ambient: 0.5 }, 20);
    run(src, ctx, 40);
    const w = src.snapshot().weights;
    expect(w.classical).toBeCloseTo(0.5, 1);
    expect(w.ambient).toBeCloseTo(0.5, 1);
  });

  test('mood and flow drive the space; getState reports it', async () => {
    const { ctx, src } = harness();
    await src.play();
    src.setMood('deep');
    src.setFlow(0.9, 4);
    run(src, ctx, 30);
    const st = src.getState();
    expect(st.mood).toBe('deep');
    expect(st.flow).toBeCloseTo(0.9);
    expect(src.snapshot().energy).toBeGreaterThan(0.5);
    expect(src.sequencer().lanes.length).toBeGreaterThan(1);
  });
});

describe('explicit key moves survive the style', () => {
  test('a semitone transposition and a mode jump arrive even under Classical (which wanders)', async () => {
    const { ctx, src } = harness();
    await src.play();
    src.setMood('classical', 4);
    const step = async (s: number) => { const end = ctx.currentTime + s; while (ctx.currentTime < end) { ctx.currentTime += 0.02; src.pumpNow(); } };
    await step(20);
    src.setTonic(9);
    src.setModulation('drift');
    await step(60);
    expect(src.snapshot().key).toEqual({ tonic: 9, mode: 'major' });
    src.transpose(1, 'semitones', 4);
    await step(20);
    expect(src.snapshot().key.tonic).toBe(10);
    src.setMode('dorian', 'jump', 4);
    await step(20);
    expect(src.snapshot().key).toEqual({ tonic: 10, mode: 'dorian' });
  });
});
