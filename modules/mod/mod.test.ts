// cosoc (LFO) and cevec (CV): timing, shapes, depth and polarity, fades, safe limits, patching, sources, the bank host,
// the filter on cosoc, and nobon's LFOs.
import { describe, expect, it } from 'bun:test';
import { FILTER } from '../fx/effects/filter';
import { effectByType } from '../fx/effects/index';
import { RackHost } from '../fx/host';
import { Nobon, NOBON_LFO_FADE, stageMacros, stageRack } from '../fx/macro';
import { FxRack } from '../fx/rack';
import {
  Fade, PatchBay, attenuvert, audioSpan, canPatch, dcSample, fromPortSpec, modulate, repolar, toPortSpec, toVolts, type CvPort, type ModTarget,
} from './cv';
import { EffectLfo } from './fx';
import { LfoBankHost } from './host';
import { LFO_DIVISIONS, Lfo, LfoVoice, divisionBeats, fadeGain, lfoSpec, rateHz, shapeAt, shapeOut, shapeTable } from './lfo';
import { constSource, envelopeSource, motionSource, nobonSource } from './sources';

const SR = 48000;
const near = (a: number, b: number, e = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(e);

describe('cosoc: rates and divisions', () => {
  it('divisions: straight, dotted and triplet from 1/64 to 8 bars, sorted', () => {
    expect(divisionBeats('1/4')).toBe(1);
    expect(divisionBeats('1/8.')).toBe(0.75);
    expect(divisionBeats('1/8T')).toBeCloseTo(1 / 3);
    expect(divisionBeats('8 bars')).toBe(32);
    expect(divisionBeats('nope')).toBeNull();
    expect(LFO_DIVISIONS.length).toBe(30);
    for (let i = 1; i < LFO_DIVISIONS.length; i++) expect(LFO_DIVISIONS[i]!.beats).toBeGreaterThan(LFO_DIVISIONS[i - 1]!.beats);
  });
  it('synced rate follows the tempo; free rate is Hz, clamped', () => {
    expect(rateHz({ rate: 3, sync: null }, 120)).toBe(3);
    expect(rateHz({ rate: 3, sync: '1/4' }, 120)).toBe(2);
    expect(rateHz({ rate: 3, sync: '1 bar' }, 120)).toBe(0.5);
    expect(rateHz({ rate: 3, sync: '1/8T' }, 120)).toBeCloseTo(6);
    expect(rateHz({ rate: 1e9, sync: null }, 120)).toBe(2000);
    expect(rateHz({ rate: -4, sync: null }, 120)).toBe(0.001);
  });
  it('lfoSpec clamps everything and falls back on unknowns', () => {
    const s = lfoSpec({ shape: 'wobble' as never, depth: 5, offset: -9, pulseWidth: 2, phase: 1.25, sync: '1/7', points: [] });
    expect(s.shape).toBe('sine'); expect(s.depth).toBe(1); expect(s.offset).toBe(-1); expect(s.pulseWidth).toBe(0.98);
    expect(s.phase).toBeCloseTo(0.25); expect(s.sync).toBeNull(); expect(s.points.length).toBe(4);
  });
});

describe('cosoc: shapes', () => {
  const sp = lfoSpec({});
  it('the classic shapes at their landmarks', () => {
    near(shapeAt('sine', 0.25, 0, sp), 1); near(shapeAt('sine', 0.75, 0, sp), -1);
    near(shapeAt('triangle', 0, 0, sp), 0); near(shapeAt('triangle', 0.25, 0, sp), 1); near(shapeAt('triangle', 0.75, 0, sp), -1);
    near(shapeAt('saw-up', 0, 0, sp), -1); near(shapeAt('saw-up', 0.5, 0, sp), 0);
    near(shapeAt('saw-down', 0, 0, sp), 1);
    expect(shapeAt('square', 0.2, 0, { ...sp, pulseWidth: 0.25 })).toBe(1);
    expect(shapeAt('square', 0.3, 0, { ...sp, pulseWidth: 0.25 })).toBe(-1);
  });
  it('sample and hold: one value per cycle, repeatable by seed', () => {
    const a = shapeAt('sample-hold', 0.1, 3, sp), b = shapeAt('sample-hold', 0.9, 3, sp);
    expect(a).toBe(b);
    expect(shapeAt('sample-hold', 0.1, 4, sp)).not.toBe(a);
    expect(shapeAt('sample-hold', 0.1, 3, { ...sp, seed: 2 })).not.toBe(a);
    for (let c = 0; c < 200; c++) { const v = shapeAt('sample-hold', 0, c, sp); expect(v).toBeGreaterThanOrEqual(-1); expect(v).toBeLessThanOrEqual(1); }
  });
  it('smooth random joins up: the end of one cycle is the start of the next, no step', () => {
    for (let c = 0; c < 20; c++) near(shapeAt('smooth-random', 0.999999, c, sp), shapeAt('smooth-random', 0, c + 1, sp), 1e-4);
  });
  it('drawn interpolates and loops; steps hold', () => {
    const d = { ...sp, points: [0, 1, 0, -1] };
    near(shapeAt('drawn', 0.125, 0, d), 0.5); near(shapeAt('drawn', 0.875, 0, d), -0.5);
    expect(shapeAt('steps', 0.3, 0, d)).toBe(1);
    expect(shapeAt('steps', 0.99, 0, d)).toBe(-1);
  });
  it('a table for the scope has n points in -1..1', () => {
    const t = shapeTable(lfoSpec({ shape: 'triangle' }), 33);
    expect(t.length).toBe(33);
    for (const v of t) { expect(v).toBeGreaterThanOrEqual(-1); expect(v).toBeLessThanOrEqual(1); }
  });
});

describe('cosoc: depth, polarity, offset and fade', () => {
  it('bipolar spans ±depth; unipolar 0..depth; offset shifts; always clamped to -1..1', () => {
    expect(shapeOut({ polarity: 'bipolar', depth: 0.5, offset: 0 }, -1)).toBe(-0.5);
    expect(shapeOut({ polarity: 'unipolar', depth: 0.5, offset: 0 }, -1)).toBe(0);
    expect(shapeOut({ polarity: 'unipolar', depth: 0.5, offset: 0 }, 1)).toBe(0.5);
    expect(shapeOut({ polarity: 'bipolar', depth: 1, offset: 0.5 }, 1)).toBe(1);
    expect(shapeOut({ polarity: 'bipolar', depth: 1, offset: -0.5 }, -1)).toBe(-1);
  });
  it('fade-in is a smoothstep from 0 to 1 over its seconds', () => {
    expect(fadeGain(0, 2)).toBe(0); expect(fadeGain(1, 2)).toBe(0.5); expect(fadeGain(2, 2)).toBe(1); expect(fadeGain(5, 0)).toBe(1);
    const v = new LfoVoice({ shape: 'square', fade: 1 }, SR);
    v.trigger(); expect(v.value()).toBe(0);
    v.advance(0.5 / 1000); // still near the top of the square
    expect(Math.abs(v.value())).toBeLessThan(0.01);
    v.age = 1; expect(Math.abs(v.value())).toBe(1);
  });
  it('the fade never steps: per-sample change is small during a fade-in', () => {
    const v = new LfoVoice({ shape: 'square', rate: 0.1, fade: 0.5 }, SR);
    let prev = v.next(), worst = 0;
    for (let i = 0; i < SR / 2; i++) { const x = v.next(); worst = Math.max(worst, Math.abs(x - prev)); prev = x; }
    expect(worst).toBeLessThan(1e-3);
  });
});

describe('cosoc: timing', () => {
  it('free Hz: one cycle per 1/rate seconds, sample-accurate over a minute', () => {
    const v = new LfoVoice({ rate: 3 }, SR);
    for (let i = 0; i < SR * 60; i++) v.advance(1 / SR);
    // 2.88 million float steps: the whole-cycle count plus phase is 180 to within a millionth of a cycle.
    near(v.cycle + v.phase, 180, 1e-6);
  });
  it('synced and free-running: locked to the grid at any beat (a quarter note at beat 2.25 is a quarter through)', () => {
    const v = new LfoVoice({ sync: '1/4' }, SR);
    v.lock(2.25); expect(v.cycle).toBe(2); near(v.phase, 0.25);
    const bar = new LfoVoice({ sync: '1 bar', phase: 0.5 }, SR);
    bar.lock(4); expect(bar.cycle).toBe(1); near(bar.phase, 0.5);
  });
  it('render: a synced block lands on the beat it is given (zero crossing of a sine on the downbeat)', () => {
    const v = new LfoVoice({ sync: '1/4' }, SR);
    const out = new Float32Array(128);
    const bps = 120 / 60 / SR; // 120 BPM
    v.render(out, 128, 7, bps);
    near(out[0]!, 0, 1e-6);
    near(out[64]!, Math.sin(2 * Math.PI * 64 * bps), 1e-6);
  });
  it('retrigger restarts at the start phase; free-running ignores notes', () => {
    const l = new Lfo({ retrigger: true, phase: 0.25, rate: 1 }, SR);
    l.tick(0.3); expect(l.global.phase).not.toBeCloseTo(0.25);
    l.noteOn(); near(l.global.phase, 0.25);
    const f = new Lfo({ retrigger: false, rate: 1 }, SR);
    f.tick(0.3); f.noteOn(); near(f.global.phase, 0.3);
  });
  it('per-voice: each note has its own phase; global shares one', () => {
    const l = new Lfo({ voice: 'per-voice', retrigger: true, rate: 1 }, SR);
    l.noteOn(1); l.tick(0.25); l.noteOn(2);
    expect(l.voiceCount).toBe(2);
    near(l.value(1), 1, 1e-9); near(l.value(2), 0, 1e-9);
    l.voiceEnd(1); expect(l.voiceCount).toBe(1);
  });
  it('cheap: 64 LFOs for one second of samples in well under a second', () => {
    const vs = Array.from({ length: 64 }, (_, i) => new LfoVoice({ shape: (['sine', 'triangle', 'smooth-random', 'square'] as const)[i % 4], rate: 0.5 + i }, SR));
    const out = new Float32Array(128);
    const t0 = performance.now();
    for (let b = 0; b < SR / 128; b++) for (const v of vs) v.render(out, 128);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe('cosoc: the bank host (worklet core)', () => {
  it('renders each LFO on its own output, on the clock; a gate edge retriggers on its sample', () => {
    const h = new LfoBankHost(SR, [{ shape: 'saw-up', rate: 1, retrigger: true }, { sync: '1/4' }]);
    h.handle({ t: 'clock', bpm: 120, beat: 0, frame: 0 }, 0);
    const a = new Float32Array(128), b = new Float32Array(128), g = new Float32Array(128);
    g.fill(1, 64);
    h.process([a, b], 128, 0, [g, undefined]);
    near(a[0]!, -1, 1e-6);
    near(a[64]!, -1, 1e-6); // retriggered at sample 64
    expect(a[63]!).toBeGreaterThan(-1);
    near(b[0]!, 0, 1e-6);
  });
});

describe('cevec: ports', () => {
  const out = (kind: CvPort['kind'], rate: CvPort['rate'] = 'control'): CvPort => ({ id: 'o', label: 'Out', dir: 'out', kind, rate });
  const inp = (kind: CvPort['kind'], rate: CvPort['rate'] = 'control'): CvPort => ({ id: 'i', label: 'In', dir: 'in', kind, rate });
  it('patch rules, with a reason', () => {
    expect(canPatch(out('cv'), inp('cv')).ok).toBe(true);
    expect(canPatch(out('gate'), inp('trigger')).ok).toBe(true);
    expect(canPatch(out('cv'), inp('pitch')).ok).toBe(true);
    expect(canPatch(inp('cv'), inp('cv')).ok).toBe(false);
    expect(canPatch(out('cv'), inp('audio', 'audio')).ok).toBe(false);
    expect(canPatch(out('audio', 'audio'), inp('cv')).ok).toBe(false);
    expect(canPatch(out('audio', 'audio'), inp('cv', 'audio')).ok).toBe(true);
    const v = canPatch(out('pitch'), inp('gate'));
    expect(v.ok ? '' : v.reason).toContain('pitch');
  });
  it('the Playground port specs convert both ways (an fx pop mod port is a cevec CV input)', () => {
    const c = fromPortSpec({ id: 'mod:cutoff', label: 'Cutoff', dir: 'in', signal: 'mod', param: 'cutoff' });
    expect(c).toMatchObject({ kind: 'cv', range: 'bipolar', rate: 'audio', param: 'cutoff' });
    expect(toPortSpec({ ...c, kind: 'trigger' }).signal).toBe('gate');
  });
  it('volts and a DC-coupled sample: ±5 V CV, 5 V gates, 1 V per octave, clamped to the interface', () => {
    expect(toVolts('cv', -1)).toBe(-5); expect(toVolts('gate', 0.8)).toBe(5); expect(toVolts('gate', 0.1)).toBe(0); expect(toVolts('pitch', 2)).toBe(2);
    expect(dcSample(5, 10)).toBe(0.5); expect(dcSample(40, 10)).toBe(1); expect(dcSample(-12, 10)).toBe(-1);
  });
});

describe('cevec: depth and safety', () => {
  const lin: Pick<ModTarget, 'min' | 'max'> = { min: 0, max: 10 };
  it('attenuverter scales, inverts and offsets; repolar folds ranges', () => {
    expect(attenuvert(1, -0.5)).toBe(-0.5); expect(attenuvert(1, 2, 0.25)).toBe(1.25); expect(attenuvert(NaN, 1)).toBe(0);
    expect(repolar(-1, 'bipolar', 'unipolar')).toBe(0); expect(repolar(0, 'unipolar', 'bipolar')).toBe(-1); expect(repolar(0.3, 'bipolar', 'as-is')).toBe(0.3);
  });
  it('modulate: 1 is the whole range; never past min or max', () => {
    expect(modulate(lin, 5, 0.2)).toBeCloseTo(7);
    expect(modulate(lin, 5, 3)).toBe(10);
    expect(modulate(lin, 5, -3)).toBe(0);
    expect(modulate(lin, 5, NaN)).toBe(5);
  });
  it('a level never goes above its own knob', () => {
    const lvl = { min: 0, max: 2, level: true };
    expect(modulate(lvl, 0.8, 0.5)).toBe(0.8);
    expect(modulate(lvl, 0.8, -0.2)).toBeCloseTo(0.4);
  });
  it('log targets move by octaves', () => {
    const cut = { min: 20, max: 20480, log: true }; // 10 octaves
    expect(modulate(cut, 1000, 0.1)).toBeCloseTo(2000, 6);
  });
  it('audioSpan: the gain is cut so base + gain * x stays inside for every x', () => {
    for (const [base, amount, range, level] of [[0.9, 1, 'bipolar', false], [0.1, -1, 'bipolar', false], [0.5, 0.7, 'unipolar', false], [0.5, -0.9, 'unipolar', false], [0.6, 1, 'bipolar', true], [0.6, 1, 'unipolar', true]] as const) {
      const s = audioSpan({ base, min: 0, max: 1, amount, range, level });
      for (const x of range === 'bipolar' ? [-1, 0, 1] : [0, 1]) {
        const v = base + s.shift + s.gain * x;
        expect(v).toBeGreaterThanOrEqual(-1e-9); expect(v).toBeLessThanOrEqual(1 + 1e-9);
        if (level) expect(v).toBeLessThanOrEqual(base + 1e-9);
      }
    }
    expect(audioSpan({ base: 0.5, min: 0, max: 1, amount: 0.2, range: 'bipolar' }).gain).toBeCloseTo(0.2);
  });
  it('Fade: linear to its goal over its seconds', () => {
    const f = new Fade(0, 1, 0.4);
    f.step(0.1); expect(f.value).toBeCloseTo(0.25); f.step(1); expect(f.value).toBe(1); expect(f.settled).toBe(true);
    f.to(0, 0.2); f.step(0.1); expect(f.value).toBeCloseTo(0.5);
  });
});

describe('cevec: the patch bay', () => {
  const target = (o: Partial<ModTarget> = {}) => {
    const t = { id: 't', label: 'T', min: 0, max: 1, knob: 0.5, got: [] as number[], base() { return this.knob; }, set(v: number) { this.got.push(v); }, ...o };
    return t;
  };
  it('connecting fades the amount in; no first-tick jump', () => {
    const bay = new PatchBay(); const t = target();
    bay.addSource(constSource('k', 1)); bay.addTarget(t);
    bay.connect('k', 't', { amount: 0.4 }, 0.4);
    bay.tick(0.1); expect(t.got.at(-1)).toBeCloseTo(0.6);
    bay.tick(0.3); expect(t.got.at(-1)).toBeCloseTo(0.9);
    bay.tick(0.1); expect(t.got.at(-1)).toBeCloseTo(0.9);
  });
  it('cables add up and clamp; off fades out; disconnect fades then removes and gives the knob back', () => {
    const bay = new PatchBay(); const t = target();
    bay.addSource(constSource('a', 1)); bay.addSource(constSource('b', 1)); bay.addTarget(t);
    const a = bay.connect('a', 't', { amount: 0.4 }, 0); bay.connect('b', 't', { amount: 0.4 }, 0);
    bay.tick(0.01); expect(t.got.at(-1)).toBe(1);
    bay.setOn(a.id, false, 0.2); bay.tick(0.1); expect(t.got.at(-1)).toBeCloseTo(1); bay.tick(0.1); expect(t.got.at(-1)).toBeCloseTo(0.9);
    for (const c of bay.cableList) bay.disconnect(c.id, 0.1);
    bay.tick(0.2); bay.tick(0.01);
    expect(bay.cableList.length).toBe(0); expect(t.got.at(-1)).toBe(0.5);
  });
  it('writes only on change; reach gives the band for a meter; JSON round trip', () => {
    const bay = new PatchBay(); const t = target();
    bay.addSource(constSource('k', 0)); bay.addTarget(t);
    bay.connect('k', 't', { amount: 0.25 }, 0);
    bay.tick(0.01); bay.tick(0.01); expect(t.got.length).toBe(1);
    expect(bay.reach('t')).toEqual([0.25, 0.75]);
    const j = bay.toJSON();
    const bay2 = new PatchBay(); bay2.addSource(constSource('k', 0)); bay2.addTarget(target());
    expect(bay2.load(j)).toEqual([]); expect(bay2.cableList[0]!.amount).toBe(0.25);
    expect(new PatchBay().load(j)).toEqual([j.cables[0]!.id]);
  });
  it('refuses unknown ends with a plain reason', () => {
    const bay = new PatchBay();
    expect(() => bay.connect('x', 'y')).toThrow('no source x');
  });
});

describe('cevec: sources', () => {
  it('motion bus: the latest of one kind, slewed (no step)', () => {
    let fn: ((e: { kind: string; value: number; from: string }) => void) | null = null;
    const src = motionSource('m', 'intensity', (f) => { fn = f; return () => { fn = null; }; }, { slewMs: 100 });
    expect(src.read(0)).toBe(0);
    fn!({ kind: 'intensity', value: 1, from: 'kepek' }); fn!({ kind: 'colour', value: 0.2, from: 'kepek' });
    expect(src.latest).toBe(1);
    const a = src.read(0.01); expect(a).toBeGreaterThan(0); expect(a).toBeLessThan(1);
    expect(src.read(1)).toBeCloseTo(1, 3);
    src.dispose(); expect(fn).toBeNull();
  });
  it('nobon as CV out: its knob value from the node replies', () => {
    let fn: ((m: { t: string; values?: Record<string, number> }) => void) | null = null;
    const src = nobonSource('n', 'washout', (f) => { fn = f; return () => {}; }, { slewMs: 0 });
    fn!({ t: 'values', values: { washout: 0.7 } });
    expect(src.read(0)).toBe(0.7);
    expect(src.port).toMatchObject({ kind: 'cv', range: 'unipolar', dir: 'out' });
  });
  it('envelope: ADSR level from note-on, released on note-off', () => {
    const e = envelopeSource('e', { attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.1 });
    expect(e.read(0)).toBe(0);
    e.noteOn(1); expect(e.read(1.05)).toBeCloseTo(0.5); expect(e.read(3)).toBeCloseTo(0.5, 2);
    e.noteOff(3); expect(e.read(4)).toBeLessThan(0.01);
  });
});

describe('the filter on cosoc (the adapter proof)', () => {
  it('EffectLfo maps the effect options onto cosoc: shapes, sync index and tempo', () => {
    const l = new EffectLfo(SR, ['sine', 'triangle', 'square', 'sample-hold']);
    l.setSyncIndex(9); l.setTempo(120); expect(l.hz).toBe(2); // option 9 = 1/4
    l.setSyncIndex(0); l.setRate(5); expect(l.hz).toBe(5);
    l.setShapeIndex(2); expect(l.voice.spec.shape).toBe('square');
  });
  it('the filter still builds and runs with its LFO on cosoc', () => {
    const d = FILTER.create(SR);
    d.setParam('lfoDepth', 2); d.setParam('lfoShape', 1); d.setParam('lfoRate', 3);
    const l = new Float32Array(512).fill(0.1), r = l.slice();
    d.process(l, r, 512);
    for (const x of l) expect(Number.isFinite(x)).toBe(true);
  });
});

describe('nobon with LFOs', () => {
  const make = () => {
    const rack = new FxRack(SR, effectByType);
    rack.load(stageRack(effectByType));
    const n = new Nobon(rack, stageMacros());
    n.bpm = 120;
    return n;
  };
  const beatsPerSec = 2; // 120 BPM

  it('switching an LFO on fades its depth in: no jump on the first tick', () => {
    const n = make();
    n.set('washout', 0.5); n.tick(0);
    n.setLfos('washout', [{ id: 'a', on: true, spec: { shape: 'square', rate: 0.5, depth: 0.4 } }]);
    n.tick(0.02 * beatsPerSec);
    expect(Math.abs(n.value('washout') - 0.5)).toBeLessThan(0.05);
    n.tick(1 * beatsPerSec);
    expect(Math.abs(n.value('washout') - 0.5)).toBeCloseTo(0.4, 2);
  });
  it('the knob never leaves 0..1 however deep the LFOs stack', () => {
    const n = make();
    n.set('filter-drop', 0.9); n.tick(0);
    n.setLfos('filter-drop', [1, 2, 3].map((i) => ({ id: `l${i}`, on: true, spec: { shape: 'square' as const, rate: 2, depth: 1 } })));
    for (let b = 0; b < 40; b += 0.05) { n.tick(b); const v = n.value('filter-drop'); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
  it('switching off fades out over NOBON_LFO_FADE and comes back to the knob', () => {
    const n = make();
    n.set('space', 0.3); n.tick(0);
    n.setLfos('space', [{ id: 'a', on: true, spec: { shape: 'square', rate: 0.1, depth: 0.5, polarity: 'unipolar' } }]);
    n.tick(2);
    expect(n.value('space')).toBeCloseTo(0.8, 2);
    n.setLfos('space', [{ id: 'a', on: false, spec: { shape: 'square', rate: 0.1, depth: 0.5, polarity: 'unipolar' } }]);
    n.tick(2 + (NOBON_LFO_FADE / 2) * beatsPerSec);
    expect(n.value('space')).toBeCloseTo(0.55, 2);
    n.tick(2 + NOBON_LFO_FADE * beatsPerSec + 0.01);
    expect(n.value('space')).toBeCloseTo(0.3, 6);
  });
  it('synced: a 1/4 triangle peaks a quarter of a beat in, on every beat', () => {
    const n = make();
    n.set('space', 0.5); n.tick(0);
    n.setLfos('space', [{ id: 'a', on: true, spec: { shape: 'triangle', sync: '1/4', depth: 0.2 } }]);
    n.tick(10); // past the fade
    n.tick(12.25); expect(n.value('space')).toBeCloseTo(0.7, 6);
    n.tick(12.75); expect(n.value('space')).toBeCloseTo(0.3, 6);
  });
  it('modulation() gives the base, the band and phases; state saves and loads the LFOs', () => {
    const n = make();
    n.set('grit', 0.5); n.tick(0);
    n.setLfos('grit', [{ id: 'a', on: true, spec: { depth: 0.25 } }]);
    n.tick(4);
    const m = n.modulation().grit!;
    expect(m.base).toBe(0.5); expect(m.span[0]).toBeCloseTo(0.25); expect(m.span[1]).toBeCloseTo(0.75); expect(m.lfos).toBe(1);
    const s = n.state(); expect(s.lfos?.grit?.[0]?.id).toBe('a');
    const n2 = make(); n2.load(s); expect(n2.lfos('grit').length).toBe(1);
  });
  it('external CV adds and clamps; reset fades LFOs off and drops CV', () => {
    const n = make();
    n.set('width', 0.5); n.cv('width', 0.3); n.tick(0); expect(n.value('width')).toBeCloseTo(0.8);
    n.cv('width', 5); n.tick(0.1); expect(n.value('width')).toBe(1);
    n.setLfos('width', [{ id: 'a', on: true, spec: {} }]);
    n.reset(); expect(n.lfos('width')[0]!.on).toBe(false);
    n.tick(5); expect(n.value('width')).toBeCloseTo(0.5, 6);
  });
  it('the kerek host passes LFO messages and reports modulation', () => {
    const replies: { t: string; mods?: unknown }[] = [];
    const h = new RackHost(SR, (m) => replies.push(m));
    h.handle({ t: 'load', rack: stageRack(effectByType) }, 0);
    h.handle({ t: 'macros', state: { version: 1, macros: stageMacros() } }, 0);
    h.handle({ t: 'clock', bpm: 100, beat: 0, frame: 0 }, 0);
    h.handle({ t: 'lfos', id: 'space', lfos: [{ id: 'a', on: true, spec: { sync: '1/4' } }] }, 0);
    expect(h.nobon!.bpm).toBe(100);
    const l = new Float32Array(128), r = new Float32Array(128);
    for (let f = 0; f < SR / 10; f += 128) h.process(l, r, 128, f);
    expect(replies.some((m) => m.t === 'values' && m.mods)).toBe(true);
    expect(replies.some((m) => m.t === 'error')).toBe(false);
  });
});
