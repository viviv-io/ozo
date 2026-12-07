import { expect, test } from 'bun:test';
import { azimuths, buildSpace, correlation, CROSSOVER_HZ, position, type SpaceCtx } from './space';
import { MIMES, pickMime } from './engine-mime';

// A fake Web Audio graph that records nodes and connections.
class Param { value = 0; setTargetAtTime(v: number) { this.value = v; } cancelScheduledValues() {} }
let ids = 0;
class Node {
  id = ids++; out: { to: Node; output: number }[] = []; channelCount = 2; channelCountMode = 'max'; channelInterpretation = 'speakers';
  constructor(readonly kind: string) {}
  connect(to: Node, output = 0) { this.out.push({ to, output }); return to; }
}
class Gain extends Node { gain = new Param(); constructor() { super('gain'); this.gain.value = 1; } }
class Biquad extends Node { type = 'lowpass'; frequency = new Param(); Q = new Param(); constructor() { super('biquad'); } }
class Panner extends Node { panningModel = 'equalpower'; distanceModel = 'inverse'; refDistance = 1; maxDistance = 10000; rolloffFactor = 1; positionX = new Param(); positionY = new Param(); positionZ = new Param(); constructor() { super('panner'); } }
const ctx = { currentTime: 0, createGain: () => new Gain(), createBiquadFilter: () => new Biquad(), createChannelSplitter: () => new Node('splitter'), createChannelMerger: () => new Node('merger'), createPanner: () => new Panner() } as unknown as SpaceCtx;

/** Every path from `from` to `to`, as node lists. */
function paths(from: Node, to: Node, seen: Node[] = []): Node[][] {
  if (from === to) return [[...seen, to]];
  if (seen.includes(from)) return [];
  return from.out.flatMap((e) => paths(e.to, to, [...seen, from]));
}

for (const kind of ['texture', 'song'] as const) {
  test(`${kind}: the low end below ${CROSSOVER_HZ} Hz is summed to mono and never panned`, () => {
    const s = buildSpace(ctx, kind);
    const all = paths(s.input as unknown as Node, s.output as unknown as Node);
    const low = all.filter((p) => p.some((n) => n instanceof Biquad && n.type === 'lowpass'));
    expect(low.length).toBeGreaterThan(0);
    for (const p of low) {
      const lps = p.filter((n) => n instanceof Biquad) as Biquad[];
      expect(lps.length).toBe(2);                                       // 4th-order crossover
      expect(lps.every((f) => f.type === 'lowpass' && f.frequency.value === CROSSOVER_HZ)).toBe(true);
      const mono = p.find((n) => n.channelCount === 1 && n.channelCountMode === 'explicit');
      expect(mono).toBeTruthy();
      expect(p.some((n) => n instanceof Panner || n.kind === 'splitter' || n.kind === 'merger')).toBe(false);
    }
    // the high band never passes through a lowpass, and every panner sits on a highpass path
    const high = all.filter((p) => p.some((n) => n instanceof Biquad && n.type === 'highpass'));
    expect(high.every((p) => !p.some((n) => n instanceof Biquad && n.type === 'lowpass'))).toBe(true);
    for (const p of all.filter((p) => p.some((n) => n instanceof Panner))) expect(p.some((n) => n instanceof Biquad && n.type === 'highpass')).toBe(true);
  });
}

test('off by default: the bypass carries everything, the space path is closed', () => {
  const s = buildSpace(ctx, 'texture');
  const inp = s.input as unknown as Node;
  const [bypass, into] = inp.out.map((e) => e.to as Gain);
  expect(bypass.gain.value).toBe(1); expect(into.gain.value).toBe(0);
  s.set(true, 0.5);
  expect(bypass.gain.value).toBe(0); expect(into.gain.value).toBe(1);
});
test('texture uses two HRTF panners that drift; a song gets none (only gentle widening)', () => {
  const t = buildSpace(ctx, 'texture'), so = buildSpace(ctx, 'song');
  expect(t.panners.length).toBe(2);
  expect(t.panners.every((p) => p.panningModel === 'HRTF' && p.channelCount === 1)).toBe(true);
  expect(so.panners.length).toBe(0);
  t.set(true, 1);
  const a0 = azimuths(0, 1), a1 = azimuths(20, 1);
  expect(a0[0]).toBeLessThan(0); expect(a0[1]).toBeGreaterThan(0);
  expect(a1[0]).not.toBe(a0[0]);                                         // it moves
  expect(Math.max(...[0, 10, 20, 30, 40].flatMap((x) => azimuths(x, 1).map(Math.abs)))).toBeLessThan(70); // small width
  t.tick(10);
  const q = position(azimuths(10, 1)[0]);
  expect((t.panners[0].positionX as unknown as Param).value).toBeCloseTo(q.x, 6);
  expect(Math.hypot(q.x, q.z)).toBeCloseTo(1, 6);
});
test('correlation: mono 1, opposite -1, silence null', () => {
  const a = Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 7));
  expect(correlation(a, a)).toBeCloseTo(1, 6);
  expect(correlation(a, a.map((x) => -x))).toBeCloseTo(-1, 6);
  expect(correlation(new Float32Array(64), a)).toBeNull();
});
test('recorder format: H.264/AAC MP4 first, WebM when MP4 is missing, or when asked', () => {
  expect(pickMime(() => true)).toBe(MIMES[0]);
  expect(pickMime((m) => m.startsWith('video/webm'))).toBe('video/webm;codecs=vp9,opus');
  expect(pickMime(() => true, 'webm')).toBe('video/webm;codecs=vp9,opus');
  expect(pickMime(() => false)).toBe('');
});
