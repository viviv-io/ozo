import { describe, expect, it } from 'bun:test';
import { adsrLevel, releaseTail } from './engine/adsr';
import { type ParamSpec, type Preset, fit, fromUnit, toUnit } from './engine/types';
import { VoiceAllocator } from './engine/voices';
import { PARAMS as OSC_PARAMS, PRESETS as OSC_PRESETS } from './three-osc/params';
import { PARAMS as WT_PARAMS, PRESETS as WT_PRESETS } from './wavetable/params';
import { FRAMES, LEVELS, SIZE, TABLES, buildTable, fft, levelFor, limit } from './wavetable/tables';

describe('voice allocation', () => {
  it('uses free slots, then steals the longest-released, then the oldest held', () => {
    const a = new VoiceAllocator(3);
    expect(a.noteOn(60, 0)).toEqual({ slot: 0, steal: false });
    expect(a.noteOn(62, 1)).toEqual({ slot: 1, steal: false });
    expect(a.noteOn(64, 2)).toEqual({ slot: 2, steal: false });
    // All held: the oldest (60) is stolen.
    expect(a.noteOn(65, 3)).toEqual({ slot: 0, steal: true });
    // Release 64 then 62 (both still ringing): the one released longest ago goes first.
    a.noteOff(64, 4, 10);
    a.noteOff(62, 5, 10);
    expect(a.noteOn(67, 6)).toEqual({ slot: 2, steal: true });
  });

  it('reuses a slot once its release tail has passed, and retriggers the same note in place', () => {
    const a = new VoiceAllocator(2);
    a.noteOn(60, 0);
    a.noteOff(60, 1, 0.5);
    expect(a.active(1.2)).toBe(1);
    expect(a.active(1.6)).toBe(0);
    expect(a.noteOn(72, 2)).toEqual({ slot: 0, steal: false });
    expect(a.noteOn(72, 2.1)).toEqual({ slot: 0, steal: true });
    expect(a.held()).toEqual([{ slot: 0, note: 72 }]);
    expect(a.noteOff(99, 3, 1)).toBeNull();
  });
});

describe('ADSR', () => {
  const env = { attack: 0.1, decay: 0.4, sustain: 0.5, release: 1 };
  it('ramps up, decays to sustain, and releases from where it was', () => {
    expect(adsrLevel(env, 0)).toBe(0);
    expect(adsrLevel(env, 0.05)).toBeCloseTo(0.5, 6);
    expect(adsrLevel(env, 0.1)).toBeCloseTo(1, 6);
    expect(adsrLevel(env, 0.5)).toBeCloseTo(0.5 + 0.5 * Math.exp(-4), 6);
    expect(adsrLevel(env, 10)).toBeCloseTo(0.5, 6);
    // Released mid-attack at 0.05 (level 0.5): falls from 0.5, never jumps to the peak.
    expect(adsrLevel(env, 0.05, 0.05)).toBeCloseTo(0.5, 6);
    expect(adsrLevel(env, 1.05, 0.05)).toBeCloseTo(0.5 * Math.exp(-4), 6);
    expect(adsrLevel(env, 0.05 + releaseTail(env), 0.05)).toBeLessThan(0.003);
  });
  it('never divides by zero on instant stages', () => {
    const z = { attack: 0, decay: 0, sustain: 0.3, release: 0 };
    expect(Number.isFinite(adsrLevel(z, 0.0005))).toBe(true);
    expect(adsrLevel(z, 1)).toBeCloseTo(0.3, 6);
  });
});

describe('wavetables', () => {
  it('has the expected sizes and normalises each frame to a peak of 1', () => {
    for (const def of TABLES) {
      const t = buildTable(def);
      expect(t.data.length).toBe(FRAMES * LEVELS * SIZE);
      for (const f of [0, 21, FRAMES - 1]) {
        const off = f * LEVELS * SIZE;
        let peak = 0;
        for (let i = 0; i < SIZE; i++) peak = Math.max(peak, Math.abs(t.data[off + i]!));
        expect(peak).toBeCloseTo(1, 4);
        // Narrower levels keep the same gain: only Gibbs overshoot can lift them a little.
        for (let l = 1; l < LEVELS; l++) {
          let p = 0;
          for (let i = 0; i < SIZE; i++) p = Math.max(p, Math.abs(t.data[off + l * SIZE + i]!));
          expect(p).toBeLessThan(1.3);
        }
      }
    }
  });

  it('keeps every mip level free of harmonics above its limit', () => {
    for (const def of TABLES) {
      const t = buildTable(def);
      for (const f of [0, 32, FRAMES - 1]) {
        for (let l = 0; l < LEVELS; l++) {
          const off = (f * LEVELS + l) * SIZE;
          const re = Float64Array.from(t.data.subarray(off, off + SIZE)), im = new Float64Array(SIZE);
          fft(re, im);
          let inBand = 0, above = 0;
          for (let k = 1; k <= SIZE / 2; k++) {
            const m = Math.hypot(re[k]!, im[k]!);
            if (k <= limit(l)) inBand = Math.max(inBand, m); else above = Math.max(above, m);
          }
          expect(inBand).toBeGreaterThan(0);
          expect(above / inBand).toBeLessThan(1e-4);
        }
      }
    }
  });

  it('picks a level whose top harmonic stays under Nyquist', () => {
    for (const hz of [27.5, 110, 440, 1760, 4186]) {
      const l = levelFor(hz, 48000);
      expect(limit(l) * hz).toBeLessThan(24000);
      if (l > 0) expect(limit(l - 1) * hz).toBeGreaterThanOrEqual(24000);
    }
  });
});

describe('params and presets', () => {
  const check = (params: readonly ParamSpec[], presets: readonly Preset[]) => {
    const ids = new Set(params.map((p) => p.id));
    expect(ids.size).toBe(params.length);
    for (const p of params) {
      expect(p.min).toBeLessThan(p.max);
      expect(p.default).toBeGreaterThanOrEqual(p.min);
      expect(p.default).toBeLessThanOrEqual(p.max);
      expect(fit(p, p.default)).toBeCloseTo(p.default, 6);
      if (p.options) expect(p.options.length).toBe(p.max - p.min + 1);
      if (p.curve === 'log') {
        expect(p.min).toBeGreaterThan(0);
        expect(fromUnit(p, toUnit(p, p.default))).toBeCloseTo(p.default, 6);
      }
    }
    expect(presets.length).toBeGreaterThanOrEqual(3);
    expect(new Set(presets.map((p) => p.name)).size).toBe(presets.length);
    for (const preset of presets) {
      for (const [id, v] of Object.entries(preset.values)) {
        const p = params.find((x) => x.id === id);
        expect(p, `${preset.name}: ${id}`).toBeDefined();
        expect(v).toBeGreaterThanOrEqual(p!.min);
        expect(v).toBeLessThanOrEqual(p!.max);
      }
    }
  };
  it('3-Osc stays in range', () => check(OSC_PARAMS, OSC_PRESETS));
  it('Wavetable stays in range', () => check(WT_PARAMS, WT_PRESETS));
});
