import { describe, expect, it } from 'bun:test';
import type { ParamSpec } from '../synths/engine/types';
import { divisionHz, lfoSample, modulated, ModRunner, readMod } from './modulate';
import { musicFrom, musicPlaying, musicTempo } from './music';
import { mapMidi } from './midi';

const span: ParamSpec = { id: 'timbre', label: 'Timbre', group: 'Oscillator', min: 0, max: 1, step: 0.001, default: 0.5 };

describe('LFOs', () => {
  it('sine, triangle, square and saw sit where a cycle says they do', () => {
    expect(lfoSample('sine', 0)).toBeCloseTo(0);
    expect(lfoSample('sine', 0.25)).toBeCloseTo(1);
    expect(lfoSample('sine', 0.5)).toBeCloseTo(0);
    expect(lfoSample('triangle', 0)).toBeCloseTo(-1);
    expect(lfoSample('triangle', 0.25)).toBeCloseTo(0);
    expect(lfoSample('triangle', 0.5)).toBeCloseTo(1);
    expect(lfoSample('square', 0.1)).toBe(1);
    expect(lfoSample('square', 0.6)).toBe(-1);
    expect(lfoSample('saw', 0)).toBeCloseTo(-1);
    expect(lfoSample('saw', 0.5)).toBeCloseTo(0);
    expect(lfoSample('random', 0.2, 0.4)).toBeCloseTo(0.4);
  });

  it('a quarter note at 120 is 2 Hz, a bar is a quarter of that', () => {
    expect(divisionHz(120, '1/4')).toBeCloseTo(2);
    expect(divisionHz(120, '1')).toBeCloseTo(0.5);
    expect(divisionHz(90, '1/8t')).toBeCloseTo(90 / 60 / (1 / 3));
  });

  it('swings around the knob and the wheel lifts it, both staying inside the range', () => {
    expect(modulated(span, 0.5, 1, 0)).toBeCloseTo(1);
    expect(modulated(span, 0.5, -1, 0)).toBeCloseTo(0);
    expect(modulated(span, 0.2, 0, 1)).toBeCloseTo(1);
    expect(modulated(span, 0.5, 0, 0)).toBeCloseTo(0.5);
  });

  it('writes the moved parameter and keeps the knob as the centre when it is turned', () => {
    const spec = span;
    const r = new ModRunner();
    r.state.lfos[0] = { on: true, shape: 'sine', rate: 1, sync: false, division: '1/4', dest: 'timbre', amount: 1 };
    r.capture(() => 0.5, ['timbre']);
    const got: number[] = [];
    r.step(0.25, null, [spec], (id, v) => got.push(v)); // phase 0.25, sine = 1, full swing to the top
    expect(got.at(-1)).toBeCloseTo(1);
    r.rebase('timbre', 0.2);
    r.step(0, null, [spec], (id, v) => got.push(v)); // same phase, new centre: 0.2 + half the span
    expect(got.at(-1)).toBeCloseTo(0.7);
  });

  it('sync uses the music tempo instead of the free rate', () => {
    const r = new ModRunner();
    r.state.lfos[0] = { on: true, shape: 'saw', rate: 0.01, sync: true, division: '1/4', dest: 'timbre', amount: 1 };
    r.capture(() => 0, ['timbre']);
    const got: number[] = [];
    r.step(0.4, 120, [span], (_id, v) => got.push(v)); // 2 Hz * 0.4 s = phase 0.8, saw is 0.6 of the way up
    expect(got.at(-1)).toBeCloseTo(0.3);
  });

  it('reads a saved assignment and drops a bad one', () => {
    const m = readMod(JSON.stringify({ lfos: [{ on: true, shape: 'square', rate: 3, sync: true, division: '1/8', dest: 'morph', amount: 0.4 }], wheel: { dest: 'colour', amount: 0.8 } }));
    expect(m.lfos[0]).toMatchObject({ on: true, shape: 'square', dest: 'morph', sync: true, division: '1/8' });
    expect(m.lfos[1]!.dest).toBeNull();
    expect(m.wheel).toEqual({ dest: 'colour', amount: 0.8 });
    expect(readMod('nope').lfos).toHaveLength(3);
  });
});

describe('music for sync', () => {
  it('playing is a fresh report that is not silent', () => {
    expect(musicPlaying(1000, 0)).toBe(true);
    expect(musicPlaying(1000, 5)).toBe(false);
    expect(musicPlaying(20_000, 0)).toBe(false);
  });

  it('tempo follows the genre on air, else the heaviest in the blend', () => {
    expect(musicTempo('jungle', {})).toBeGreaterThan(40);
    expect(musicTempo(null, { jungle: 0.2, 'deep-dubstep': 0.8 })).toBe(musicTempo('deep-dubstep', null));
    expect(musicTempo(null, {})).toBeNull();
  });

  it('a silent or stale page does not offer a tempo', () => {
    const live = musicFrom({ now: 10_000, page: { t: 9_000, audio: { silentFor: 0 } } }, { effective: { jungle: 1 }, now: [{ genre: 'jungle', at: 9_500 }] });
    expect(live.playing).toBe(true);
    expect(live.bpm).toBe(musicTempo('jungle', null));
    const quiet = musicFrom({ now: 10_000, page: { t: 9_000, audio: { silentFor: 9 } } }, { effective: { jungle: 1 } });
    expect(quiet).toEqual({ playing: false, bpm: null });
  });
});

describe('mod wheel bytes', () => {
  it('CC 1 is the wheel, 0 at the bottom and 1 at the top', () => {
    expect(mapMidi([0xb0, 1, 0])).toEqual({ kind: 'wheel', value: 0, channel: 0 });
    expect(mapMidi([0xb1, 1, 127])).toEqual({ kind: 'wheel', value: 1, channel: 1 });
    expect(mapMidi([0xb0, 74, 60])).toBeNull();
  });
});
