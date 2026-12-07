// beleb as a kerek (FX rack) effect: type 'beleb', 8 bands as flat params (`b1.freq`, `b1.gain`, ...). A rack slot has
// no key input, so dynamic bands listen to their own signal, and the rack has no latency compensation, so the phase
// modes on offer are Zero latency and Analog match. kerek's owner adds this to modules/fx/effects/index.ts.
import type { EffectDef, EffectDsp, ParamSpec } from '../fx/core';
import { BAND_LABELS, BAND_TYPES, type Band, type BandType, PLACEMENTS, PLACEMENT_LABELS, SLOPES, defaultQ, makeBand } from './design';
import { BelebDsp } from './dsp';

export const KEREK_BANDS = 8;
const START: readonly [BandType, number][] = [['lowCut', 30], ['lowShelf', 100], ['bell', 250], ['bell', 600], ['bell', 1500], ['bell', 3500], ['highShelf', 8000], ['highCut', 18000]];

function bandParams(i: number): ParamSpec[] {
  const g = `Band ${i + 1}`, p = `b${i + 1}.`, [type, freq] = START[i]!;
  return [
    { id: `${p}on`, label: 'On', group: g, min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
    { id: `${p}type`, label: 'Type', group: g, min: 0, max: BAND_TYPES.length - 1, step: 1, default: BAND_TYPES.indexOf(type), options: BAND_TYPES.map((t) => BAND_LABELS[t]) },
    { id: `${p}freq`, label: 'Freq', group: g, min: 20, max: 20000, step: 1, default: freq, unit: 'Hz', curve: 'log' },
    { id: `${p}gain`, label: 'Gain', group: g, min: -24, max: 24, step: 0.1, default: 0, unit: 'dB' },
    { id: `${p}q`, label: 'Q', group: g, min: 0.1, max: 18, step: 0.01, default: defaultQ(type), curve: 'log' },
    { id: `${p}slope`, label: 'Slope', group: g, min: 0, max: 2, step: 1, default: 1, options: SLOPES.map((s) => `${s} dB/oct`) },
    { id: `${p}place`, label: 'Placement', group: g, min: 0, max: PLACEMENTS.length - 1, step: 1, default: 0, options: PLACEMENTS.map((x) => PLACEMENT_LABELS[x]) },
    { id: `${p}dyn`, label: 'Dynamic', group: g, min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
    { id: `${p}thr`, label: 'Threshold', group: g, min: -60, max: 0, step: 0.1, default: -30, unit: 'dB' },
    { id: `${p}range`, label: 'Range', group: g, min: -24, max: 24, step: 0.1, default: -6, unit: 'dB' },
    { id: `${p}ratio`, label: 'Ratio', group: g, min: 1, max: 20, step: 0.1, default: 4, curve: 'log' },
    { id: `${p}attack`, label: 'Attack', group: g, min: 0.5, max: 200, step: 0.1, default: 10, unit: 'ms', curve: 'log' },
    { id: `${p}release`, label: 'Release', group: g, min: 10, max: 2000, step: 1, default: 120, unit: 'ms', curve: 'log' },
  ];
}

export const BELEB_PARAMS: readonly ParamSpec[] = [
  ...Array.from({ length: KEREK_BANDS }, (_, i) => bandParams(i)).flat(),
  { id: 'mode', label: 'Phase', group: 'Output', min: 0, max: 1, step: 1, default: 0, options: ['Zero latency', 'Analog match'] },
  { id: 'auto', label: 'Auto gain', group: 'Output', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
  { id: 'output', label: 'Output', group: 'Output', min: -24, max: 24, step: 0.1, default: 0, unit: 'dB' },
];

/** Safety only, as kerek's other EQ does: linear to +-3, then eases into +-4 (stacked +24 dB bells on loud input). */
const guard = (x: number): number => (x > 3 ? 3 + Math.tanh(x - 3) : x < -3 ? -3 + Math.tanh(x + 3) : x);

class BelebEffect implements EffectDsp {
  private readonly dsp: BelebDsp;
  private readonly bands: Band[] = START.map(([t, f], i) => ({ ...makeBand(i, t, f), on: false }));
  private readonly sent = new Array<boolean>(KEREK_BANDS).fill(false);

  constructor(sr: number) { this.dsp = new BelebDsp(sr); }

  setParam(id: string, v: number): void {
    if (id === 'mode') return this.dsp.setMode(v >= 1 ? 'analog' : 'zero');
    if (id === 'auto') return this.dsp.setAutoGain(v >= 1);
    if (id === 'output') return this.dsp.setOutDb(v);
    const m = /^b(\d+)\.(\w+)$/.exec(id);
    if (!m) return;
    const i = Number(m[1]) - 1, b = this.bands[i];
    if (!b) return;
    switch (m[2]) {
      case 'on': b.on = v >= 1; break;
      case 'type': b.type = BAND_TYPES[Math.round(v)] ?? b.type; break;
      case 'freq': b.freq = v; break;
      case 'gain': b.gain = v; break;
      case 'q': b.q = v; break;
      case 'slope': b.slope = SLOPES[Math.round(v)] ?? 24; break;
      case 'place': b.place = PLACEMENTS[Math.round(v)] ?? 'stereo'; break;
      case 'dyn': b.dyn = { ...b.dyn, on: v >= 1 }; break;
      case 'thr': b.dyn = { ...b.dyn, threshold: v }; break;
      case 'range': b.dyn = { ...b.dyn, range: v }; break;
      case 'ratio': b.dyn = { ...b.dyn, ratio: v }; break;
      case 'attack': b.dyn = { ...b.dyn, attack: v }; break;
      case 'release': b.dyn = { ...b.dyn, release: v }; break;
      default: return;
    }
    // A band that has never been on costs nothing: it reaches the dsp the first time it is switched on.
    if (b.on || this.sent[i]) { this.sent[i] = true; this.dsp.setBand({ ...b, dyn: { ...b.dyn } }); }
  }
  process(l: Float32Array, r: Float32Array, n: number): void {
    this.dsp.process(l, r, n);
    for (let i = 0; i < n; i++) { l[i] = guard(l[i]!); r[i] = guard(r[i]!); }
  }
  reset(): void { this.dsp.reset(); }
  snap(): void { this.dsp.snap(); }
}

export const BELEB_EFFECT: EffectDef = {
  type: 'beleb', name: 'beleb dynamic EQ',
  line: 'Eight-band dynamic EQ: bells, shelves, cuts, notch, band pass and tilt, each on stereo, left, right, mid or side, with its own threshold and range.',
  params: BELEB_PARAMS, tail: 0, create: (sr) => new BelebEffect(sr),
};
