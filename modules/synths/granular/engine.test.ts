// dusud's engine on a fake AudioContext (no sound): voices, params reaching the worklet, sources and stealing.
// processor.ts?worker&url is a Vite import; here it is mocked to a plain string.
import { describe, expect, it, mock } from 'bun:test';
import { FakeContext, FakeGain, FakeParam, installFakeAudio, settle } from '../testing/fake-audio';

// The shared fake has no filter node; the voice tail (engine/chain.ts) needs one.
(FakeContext.prototype as any).createBiquadFilter = () => Object.assign(new FakeGain(), { type: 'lowpass', frequency: new FakeParam(), Q: new FakeParam(), detune: new FakeParam() });

mock.module('./processor.ts?worker&url', () => ({ default: 'granular-processor.js' }));

describe('dusud engine', () => {
  it('makes a stereo worklet voice per note with the values, source and root; params reach live voices', async () => {
    const fake = installFakeAudio();
    const { GranularEngine } = await import('./engine');
    const e = new GranularEngine(2);
    expect(e.name).toBe('dusud');
    e.start();
    await settle(); await e.ready;
    const feed = fake.nodes.find((n) => n.name === 'granular-feed')!;
    expect(feed).toBeDefined();
    // A Pool sound arrives as mono mip levels; the root comes from the catalog key when it names a note.
    const s = e.addSound('vt-pad-0001', [new Float32Array(48000).map((_, i) => Math.sin(i / 20))], 48000, 'C2');
    expect(s.root).toBe(36);
    expect(feed.messages.some((m) => m.type === 'source' && m.id === 'vt-pad-0001' && m.levels.length === 5)).toBe(true);
    e.usePool('vt-pad-0001');
    let played = '';
    e.onPlay = (id) => { played = id; };
    e.noteOn(48, 0.9);
    const v = fake.nodes.filter((n) => n.name === 'granular-voice');
    expect(v.length).toBe(1);
    expect(v[0]!.options.outputChannelCount).toEqual([2]);
    expect(v[0]!.options.processorOptions).toMatchObject({ source: 'vt-pad-0001', note: 48, root: 36 });
    expect(played).toBe('vt-pad-0001');
    e.setParam('size', 300);
    expect(v[0]!.messages).toContainEqual({ type: 'set', id: 'size', value: 300 });
    e.setParam('amp.release', 2);
    expect(v[0]!.messages.some((m) => m.id === 'amp.release')).toBe(false);
    // Freeze also holds the live ring.
    e.setParam('freeze', 1);
    expect(feed.messages).toContainEqual({ type: 'freeze', on: true });
    // Every preset loads.
    for (const p of e.presets) e.loadPreset(p.name);
    // Two voices: a third note steals.
    e.noteOn(50); e.noteOn(52);
    expect(fake.nodes.filter((n) => n.name === 'granular-voice').length).toBe(3);
    e.allOff();
  });
});

describe('dusud worklet shells', () => {
  it('feed stores a sound and writes its input; a voice reads it, posts the scope, and gives its grains back', async () => {
    const g = globalThis as any;
    const made: Record<string, any> = {};
    g.sampleRate = 48000;
    g.AudioWorkletProcessor = class { port = { onmessage: null as any, sent: [] as any[], postMessage(m: unknown) { this.sent.push(m); } }; };
    g.registerProcessor = (name: string, ctor: unknown) => { made[name] = ctor; };
    await import('./processor');
    const { BUDGET } = await import('./dsp');
    const { buildMips } = await import('../sampler/dsp');
    const feed = new made['granular-feed']({ processorOptions: { live: 'live-shell' } });
    const x = Float32Array.from({ length: 48000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / 48000));
    feed.port.onmessage({ data: { type: 'source', id: 'vt-test-0001', rate: 48000, levels: buildMips(x, 5) } });
    expect(feed.port.sent).toContainEqual({ type: 'stored', id: 'vt-test-0001' });
    const block = Float32Array.from({ length: 128 }, (_, i) => Math.sin(i / 5));
    for (let k = 0; k < 50; k++) expect(feed.process([[block, block]])).toBe(true);
    const { defaults } = await import('../engine/types');
    const { PARAMS } = await import('./params');
    for (const src of ['vt-test-0001', 'live-shell']) {
      const v = new made['granular-voice']({ processorOptions: { values: defaults(PARAMS), source: src, note: 60, root: 60, seed: 2, scope: true } });
      const L = new Float32Array(128), R = new Float32Array(128);
      let energy = 0;
      for (let k = 0; k < 200; k++) { feed.process([[block]]); v.process([], [[L, R]]); for (const s of L) energy += s * s; }
      expect(energy).toBeGreaterThan(0.01);
      expect(v.port.sent.some((m: any) => m.type === 'grains' && m.pts.length > 0)).toBe(true);
      v.port.onmessage({ data: { type: 'end' } });
      expect(v.process([], [[L, R]])).toBe(false);
    }
    expect(BUDGET.active).toBe(0);
    feed.port.onmessage({ data: { type: 'end' } });
    expect(feed.process([[block]])).toBe(false);
  });
});
