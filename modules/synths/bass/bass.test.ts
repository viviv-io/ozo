import { describe, expect, it } from 'bun:test';
import { fit } from '../engine/types';
import { PARAMS as FM_PARAMS, PRESETS as FM_PRESETS } from '../fm/params';
import { PARAMS as MACRO_PARAMS, PRESETS as MACRO_PRESETS } from '../macro-osc/params';
import { PARAMS as SUB_PARAMS, PRESETS as SUB_PRESETS } from '../sub37/params';
import { PARAMS as THREE_PARAMS, PRESETS as THREE_PRESETS } from '../three-osc/params';
import { PARAMS as WAVE_PARAMS, PRESETS as WAVE_PRESETS } from '../wavetable/params';
import { ANALOGFILTER_PARAMS, ANALOGFILTER_PRESETS } from '../../fx/effects/analogfilter';
import { effectByType } from '../../fx/effects/index';
import { BASS_BY_INSTRUMENT, BASS_FAMILIES, EARLIER_BASS, bassByFamily, bassFamily, bassPresetNames } from './index';

const ENGINES = {
  sub37: { params: SUB_PARAMS, presets: SUB_PRESETS }, fm: { params: FM_PARAMS, presets: FM_PRESETS },
  'macro-osc': { params: MACRO_PARAMS, presets: MACRO_PRESETS }, 'three-osc': { params: THREE_PARAMS, presets: THREE_PRESETS },
  wavetable: { params: WAVE_PARAMS, presets: WAVE_PRESETS },
} as const;

describe('bass presets', () => {
  it('has 20 to 30 of them across five engines, every family used', () => {
    const all = Object.values(BASS_BY_INSTRUMENT).flat();
    expect(all.length).toBeGreaterThanOrEqual(20);
    expect(all.length).toBeLessThanOrEqual(30);
    for (const f of BASS_FAMILIES) expect(all.some((p) => p.family === f), f).toBe(true);
    expect(bassByFamily().map((g) => g.family)).toEqual([...BASS_FAMILIES]);
  });

  it('is in each engine\'s PRESETS, tagged bass and its family, with a why and a source, names unique', () => {
    for (const [id, list] of Object.entries(BASS_BY_INSTRUMENT)) {
      const eng = ENGINES[id as keyof typeof ENGINES];
      const names = eng.presets.map((p) => p.name);
      expect(new Set(names).size, id).toBe(names.length);
      for (const p of list) {
        expect(names, `${id} ${p.name}`).toContain(p.name);
        expect(p.tags).toEqual(['bass', p.family]);
        expect(p.why.length, p.name).toBeGreaterThan(40);
        // Where an idea came from is never kept in shipped code.
        expect(p.from, p.name).toBeUndefined();
      }
      for (const e of EARLIER_BASS[id] ?? []) expect(names, `${id} ${e.name}`).toContain(e.name);
    }
  });

  it('sets only real params, every value already inside its range and on its step', () => {
    for (const [id, list] of Object.entries(BASS_BY_INSTRUMENT)) {
      const params = ENGINES[id as keyof typeof ENGINES].params;
      for (const p of list) {
        for (const [k, v] of Object.entries(p.values)) {
          const spec = params.find((s) => s.id === k);
          expect(spec, `${id} ${p.name}: ${k}`).toBeDefined();
          expect(v, `${id} ${p.name}: ${k}`).toBeGreaterThanOrEqual(spec!.min);
          expect(v, `${id} ${p.name}: ${k}`).toBeLessThanOrEqual(spec!.max);
          expect(Math.abs(fit(spec!, v) - v), `${id} ${p.name}: ${k} off its step`).toBeLessThan(1e-6);
        }
      }
    }
  });

  it('keeps resonance modest (his most repeated note on the Sub 37 takes was "too resonant")', () => {
    for (const p of BASS_BY_INSTRUMENT.sub37!) expect(p.values['filter.res'] ?? 0.2, p.name).toBeLessThanOrEqual(0.45);
    for (const p of [...BASS_BY_INSTRUMENT['three-osc']!, ...BASS_BY_INSTRUMENT.wavetable!]) expect(p.values['filter.res'] ?? 2, p.name).toBeLessThanOrEqual(8);
    for (const p of ANALOGFILTER_PRESETS.filter((x) => x.tags?.includes('bass'))) expect(p.values.resonance ?? 0.3, p.name).toBeLessThanOrEqual(0.4);
  });

  it('builds every kerek chain from real effects and params', () => {
    for (const p of Object.values(BASS_BY_INSTRUMENT).flat()) {
      for (const s of p.chain?.slots ?? []) {
        const def = effectByType(s.type);
        expect(def, `${p.name}: ${s.type}`).toBeDefined();
        for (const k of Object.keys(s.params)) expect(def!.params.some((x) => x.id === k), `${p.name}: ${s.type}.${k}`).toBe(true);
      }
    }
    for (const p of ANALOGFILTER_PRESETS.filter((x) => x.tags)) for (const k of Object.keys(p.values)) expect(ANALOGFILTER_PARAMS.some((x) => x.id === k), `${p.name}: ${k}`).toBe(true);
  });

  it('answers a picker: names by instrument, new first, and a family for each', () => {
    expect(bassPresetNames('sub37')[0]).toBe(BASS_BY_INSTRUMENT.sub37![0]!.name);
    expect(bassPresetNames('sub37')).toContain('Tar Floor');
    expect(bassPresetNames('drums')).toEqual([]);
    expect(bassFamily('sub37', 'Twin Reese')).toBe('reese');
    expect(bassFamily('three-osc', 'Pillar Sub')).toBe('sub');
    expect(bassFamily('fm', 'Lantern Bell')).toBeNull();
  });
});
