// nemen (code name catcher): the pure maths, the ring worklet shell and the engine on a fake AudioContext. Every sound
// is made in the test; no recorded audio, no devices.
import { describe, expect, it, mock } from 'bun:test';
import { defaults, fit } from '../engine/types';
import { FakeContext, FakeGain, FakeParam, installFakeAudio, settle } from '../testing/fake-audio';
import { RingCore, cut, measure, randomRegion, seeded, trimSilence, varispeedSplit } from './dsp';
import { CHARACTERS, LOFI_MAP, MODES, PARAMS, PRESETS } from './params';
import { urlAllowed } from './sources';

(FakeContext.prototype as any).createBiquadFilter = () => Object.assign(new FakeGain(), { type: 'lowpass', frequency: new FakeParam(), Q: new FakeParam(), detune: new FakeParam() });
mock.module('./ring.ts?worker&url', () => ({ default: 'nemen-ring.js' }));
mock.module('../granular/processor.ts?worker&url', () => ({ default: 'granular-processor.js' }));
mock.module('../../fx/worklet.ts?worker&url', () => ({ default: 'kerek-rack.js' }));

const SR = 48000;
const sine = (n: number, hz: number, amp = 0.5) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
const pad = (x: Float32Array, before: number, after: number) => { const o = new Float32Array(before + x.length + after); o.set(x, before); return o; };
let seed = 7;
const noise = (n: number, amp = 0.3) => Float32Array.from({ length: n }, () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return amp * ((seed / 4294967296) * 2 - 1); });

describe('params and presets', () => {
  it('every param is sane and every preset stays in range', () => {
    const ids = new Set<string>();
    for (const p of PARAMS) {
      expect(ids.has(p.id)).toBe(false); ids.add(p.id);
      expect(p.min).toBeLessThanOrEqual(p.default); expect(p.default).toBeLessThanOrEqual(p.max);
      if (p.curve === 'log') expect(p.min).toBeGreaterThan(0);
      if (p.options) expect(p.max).toBe(p.options.length - 1);
    }
    for (const pr of PRESETS) for (const [k, v] of Object.entries(pr.values)) {
      const spec = PARAMS.find((p) => p.id === k)!;
      expect(spec).toBeDefined(); expect(fit(spec, v)).toBe(v);
    }
    expect(MODES).toEqual(['One-shot', 'Keys', 'Slices', 'Freeze']);
    for (const id of Object.keys(LOFI_MAP)) expect(ids.has(id)).toBe(true);
    expect(CHARACTERS.length).toBe(6);
  });
});

describe('the ring', () => {
  it('keeps the last N seconds in order across the wrap, and its wave columns', () => {
    const r = new RingCore(1000, 2); // 2000 frames
    const block = new Float32Array(128);
    for (let k = 0; k < 30; k++) { block.fill(k); r.write(block, block, 128); } // 3840 frames: wrapped
    expect(r.filled).toBe(2000);
    const [l] = r.snapshot(256);
    expect(l.length).toBe(256);
    expect(l[0]).toBe(28); expect(l[255]).toBe(29);
    expect(r.snapshot(10_000)[0].length).toBe(2000);
    const p = r.peaks();
    expect(p.count).toBe(r.cols);
    expect(p.hi[p.count - 1]).toBe(29);
    r.clear();
    expect(r.filled).toBe(0); expect(r.snapshot(100)[0].length).toBe(0); expect(r.peaks().count).toBe(0);
  });

  it('the worklet shell writes its input, answers snap and mark, and turns gate edges into messages', async () => {
    const g = globalThis as any;
    const made: Record<string, any> = {};
    g.sampleRate = SR;
    g.AudioWorkletProcessor = class { port = { onmessage: null as any, sent: [] as any[], postMessage(m: unknown) { this.sent.push(m); } }; };
    g.registerProcessor = (name: string, ctor: unknown) => { made[name] = ctor; };
    await import('./ring');
    const ring = new made['nemen-ring']({ processorOptions: { seconds: 2 } });
    const a = Float32Array.from({ length: 128 }, (_, i) => i / 128);
    const lo = new Float32Array(128), hi = new Float32Array(128).fill(1);
    for (let k = 0; k < 400; k++) expect(ring.process([[a, a], [k === 10 ? hi : lo], [k === 20 ? hi : lo]])).toBe(true);
    expect(ring.port.sent.filter((m: any) => m.type === 'gate').map((m: any) => m.which)).toEqual(['catch', 'dice']);
    expect(ring.port.sent.some((m: any) => m.type === 'level' && m.peak > 0.9)).toBe(true);
    ring.port.onmessage({ data: { type: 'snap', id: 3, frames: 256 } });
    const snap = ring.port.sent.find((m: any) => m.type === 'snap');
    expect(snap.id).toBe(3); expect(snap.channels[0].length).toBe(256); expect(snap.channels[0][255]).toBeCloseTo(127 / 128, 5);
    ring.port.onmessage({ data: { type: 'mark', id: 4 } });
    expect(ring.port.sent.find((m: any) => m.type === 'mark').written).toBe(400 * 128);
    // No input plugged in: it still keeps time (silence), so "the last N seconds" stays true.
    expect(ring.process([[], [], []])).toBe(true);
    ring.port.onmessage({ data: { type: 'end' } });
    expect(ring.process([[a]])).toBe(false);
  });
});

describe('measure and trim', () => {
  it('trims silence on both ends, keeps a little pad, and finds nothing in silence', () => {
    const x = pad(sine(SR / 2, 440), SR, SR);
    const [a, b] = trimSilence([x], SR);
    expect(a).toBeGreaterThan(SR - SR * 0.03); expect(a).toBeLessThanOrEqual(SR);
    expect(b).toBeGreaterThanOrEqual(SR + SR / 2); expect(b).toBeLessThan(SR + SR / 2 + SR * 0.03);
    expect(trimSilence([new Float32Array(SR)], SR)).toEqual([0, 0]);
    expect(cut([x, x], a, b)[1]!.length).toBe(b - a);
  });

  it('a held A3 is tonal, the right note, loop length, medium loud; noise has no pitch', () => {
    const m = measure([sine(SR * 2, 220, 0.3)], SR);
    expect(m.pitch?.name).toBe('A3');
    expect(Math.abs(m.pitch!.hz - 220)).toBeLessThan(1);
    expect(m.seconds).toBe(2);
    expect(m.peakDb).toBeCloseTo(20 * Math.log10(0.3), 1);
    expect(m.loudDb).toBeCloseTo(20 * Math.log10(0.3 / Math.SQRT2), 0);
    expect(m.tags).toContain('tonal · A3');
    expect(m.tags).toContain('loop length');
    const n = measure([noise(SR / 2)], SR);
    expect(n.pitch).toBeNull();
    expect(n.tags).toContain('one-shot');
    expect(n.tags).toContain('noisy or chordal');
  });

  it('counts the hits of a beat', () => {
    const beat = new Float32Array(SR * 2);
    for (let k = 0; k < 8; k++) { const at = k * (SR / 4); for (let i = 0; i < 2400; i++) beat[at + i] = Math.exp(-i / 300) * (i % 7 < 3 ? 0.8 : -0.8); }
    const m = measure([beat], SR);
    expect(m.hits).toBeGreaterThanOrEqual(6);
    expect(m.tags.some((t) => t.endsWith('hits'))).toBe(true);
  });
});

describe('dice and varispeed', () => {
  it('the dice stay inside the capture, start before end, and repeat for the same seed', () => {
    const r = seeded(9);
    for (let i = 0; i < 500; i++) {
      const g = randomRegion(r);
      expect(g.start).toBeGreaterThanOrEqual(0); expect(g.end).toBeLessThanOrEqual(1);
      expect(g.end - g.start).toBeGreaterThanOrEqual(0.0399);
    }
    expect(randomRegion(seeded(3))).toEqual(randomRegion(seeded(3)));
  });

  it('tape speed splits into semitones and cents', () => {
    expect(varispeedSplit(1)).toEqual({ semis: 0, cents: 0 });
    expect(varispeedSplit(0.5)).toEqual({ semis: -12, cents: 0 });
    expect(varispeedSplit(2)).toEqual({ semis: 12, cents: 0 });
    const v = varispeedSplit(1.1);
    expect(v.semis * 100 + v.cents).toBe(Math.round(1200 * Math.log2(1.1)));
    expect(Math.abs(v.cents)).toBeLessThanOrEqual(50);
  });

  it('URLs: this machine always, the internet only when allowed', () => {
    const o = 'http://127.0.0.1:5847';
    expect(urlAllowed('/sounds/a.wav', false, o)).toBe(true);
    expect(urlAllowed('http://localhost:8737/x.wav', false, o)).toBe(true);
    expect(urlAllowed('https://example.com/x.mp3', false, o)).toBe(false);
    expect(urlAllowed('https://example.com/x.mp3', true, o)).toBe(true);
    expect(urlAllowed('file:///etc/passwd', true, o)).toBe(false);
    expect(urlAllowed('javascript:alert(1)', true, o)).toBe(false);
  });
});

describe('nemen engine', () => {
  it('hosts lupul and dusud, takes a capture, plays it by mode, forwards params, rolls dice, and answers Playground gates', async () => {
    const fake = installFakeAudio();
    // lupul's voices read a 'rate' AudioParam.
    const Base = (globalThis as any).AudioWorkletNode;
    (globalThis as any).AudioWorkletNode = class extends Base { constructor(...a: any[]) { super(...a); this.parameters.set('rate', new FakeParam(1)); } };
    const { CatcherEngine, PORTS, lofiRack } = await import('./engine');
    const e = new CatcherEngine();
    expect(e.name).toBe('nemen');
    expect(e.port('in')).toBeNull();
    e.start();
    for (let i = 0; i < 5; i++) await settle();
    await e.ready;
    const ring = fake.nodes.find((n) => n.name === 'nemen-ring')!;
    expect(ring.options.numberOfInputs).toBe(3);
    expect(fake.nodes.some((n) => n.name === 'kerek-rack')).toBe(true);
    expect(PORTS.map((p) => p.id)).toEqual(['in', 'catch', 'dice', 'out']);
    for (const p of PORTS) expect(e.port(p.id)).not.toBeNull();
    expect(e.port('catch')).toEqual({ node: ring as any, index: 1 });

    // A capture: half a second of A3 inside silence, trimmed, measured, given to both players.
    const cap = e.take([pad(sine(SR / 2, 220), SR / 2, SR / 2)], SR, 'test tone', 'file');
    expect(cap.channels[0]!.length).toBeLessThan(SR * 0.6);
    expect(cap.measure.pitch?.name).toBe('A3');
    expect(cap.root).toBe(57);
    // Quiet captures come up to -1 dBFS peak (the measure keeps the level it came in at).
    expect(Math.max(...Array.from(cap.channels[0]!, Math.abs))).toBeCloseTo(0.891, 2);
    expect(cap.measure.peakDb).toBeCloseTo(20 * Math.log10(0.5), 1);
    expect(e.sampler.getZones()).toEqual([{ sound: cap.id, lo: 0, hi: 127, root: 57, velLo: 0, velHi: 1 }]);
    expect(e.grains.source).toEqual({ kind: 'pool', id: cap.id });
    expect(() => e.take([new Float32Array(SR)], SR, 'silence', 'ring')).toThrow('silent');

    // Keys on lupul, Freeze on dusud.
    e.noteOn(60, 0.8);
    expect(fake.nodes.filter((n) => n.name === 'sampler-voice' && n.options.processorOptions?.voice).length).toBe(1);
    e.noteOff(60);
    e.setParam('mode', 3);
    e.noteOn(62, 0.8);
    expect(fake.nodes.filter((n) => n.name === 'granular-voice').length).toBe(1);
    e.allOff();
    e.setParam('mode', 0);
    expect(e.sampler.getParam('mode')).toBe(1);

    // Params reach the players and the lofi rack.
    e.setParam('speed', 0.5);
    expect(e.sampler.getParam('pitch.semis')).toBe(-12);
    expect(e.grains.getParam('pitch.semis')).toBe(-12);
    e.setParam('reverse', 1);
    expect(e.sampler.getParam('reverse')).toBe(1);
    expect(e.grains.getParam('reverse')).toBe(1);
    e.setParam('grain.size', 300);
    expect(e.grains.getParam('size')).toBe(300);
    const rack = fake.nodes.find((n) => n.name === 'kerek-rack')!;
    e.setParam('lofi.bits', 8);
    expect(rack.messages).toContainEqual({ t: 'param', slot: 'crush', id: 'bits', v: 8 });
    e.setParam('lofi.on', 0);
    expect(rack.messages).toContainEqual({ t: 'on', slot: 'wear', on: false });
    expect(lofiRack(defaults(PARAMS)).slots.map((s) => s.type)).toEqual(['retro', 'crush', 'filter']);
    for (const p of PRESETS) e.loadPreset(p.name);

    // The dice: a region and the grains' position.
    const r = e.dice();
    expect(e.getParam('region.start')).toBe(r.start);
    expect(e.sampler.getParam('region.end')).toBe(r.end);
    expect(e.grains.getParam('pos')).toBeCloseTo(r.start, 3);

    // Catch: the engine asks the ring for the last N seconds and takes what comes back.
    e.setParam('catch.seconds', 2);
    const p = e.catchLast();
    await settle();
    const ask = ring.messages.find((m) => m.type === 'snap')!;
    expect(ask.frames).toBe(2 * SR);
    (ring.port as any).onmessage({ data: { type: 'snap', id: ask.id, channels: [sine(SR, 330), sine(SR, 330)], rate: SR } });
    const caught = await p;
    expect(caught.source).toBe('ring');
    expect(e.captures[0]).toBe(caught);
    expect(e.captures.length).toBe(2);

    // A Playground gate on dice rolls a new region.
    const before = e.getParam('region.start');
    (ring.port as any).onmessage({ data: { type: 'gate', which: 'dice' } });
    await settle();
    expect(e.getParam('region.start')).not.toBe(before);

    // Sources: listening shows up for the badge, and stopping releases it.
    let released = false;
    const id = e.listenNode(new FakeGain() as any, 'bus', 'Master bus', () => { released = true; });
    expect(e.liveInputs()).toEqual([{ id, kind: 'bus', label: 'Master bus' }]);
    e.dispose();
    expect(released).toBe(true);
    expect(e.liveInputs()).toEqual([]);
    expect(ring.messages).toContainEqual({ type: 'clear' });
  });
});
