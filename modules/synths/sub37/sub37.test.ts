import { describe, expect, it } from 'bun:test';
import { adsrLevel } from '../engine/adsr';
import { defaults, fit } from '../engine/types';
import { installFakeAudio, settle, stats, zeroCrossingHz } from '../testing/fake-audio';
import { BASS_PRESETS } from './bass';
import { PARAMS, PRESETS } from './params';
import {
  Downsampler, Env, Ladder, Lfo, MOD_DESTS, OscBank, SYNC_BEATS, SYNC_DIVS, Sub37Core, Upsampler, halfband, midiHz, multidrive, naive, shapeOf,
} from './processor.js';

const SR = 48000;
const vals = (over: Record<string, number> = {}) => ({ ...defaults(PARAMS), ...over });
const cents = (hz: number, want: number) => 1200 * Math.log2(hz / want);

/** A plain, open patch: osc 1 only, filter wide open with no drive, envelope full. */
const OPEN = { 'mix.osc2': 0, 'filter.cutoff': 20000, 'filter.res': 0, 'filter.drive': 0, 'filter.kb': 0, 'filter.env': 0, 'aenv.sustain': 1, 'aenv.vel': 0 };

interface Step { at: number; on?: number; off?: number; vel?: number; set?: [string, number] }
/** Renders the core for `seconds`, applying events at their times (seconds). Returns the buffer and the core. */
function render(values: Record<string, number>, seconds: number, events: Step[], probe?: (c: Sub37Core, i: number) => void) {
  const c = new Sub37Core(SR, vals(values));
  const out = new Float32Array(Math.round(seconds * SR));
  const evs = [...events].sort((a, b) => a.at - b.at);
  let k = 0;
  for (let i = 0; i < out.length; i++) {
    while (k < evs.length && evs[k]!.at * SR <= i) {
      const e = evs[k++]!;
      if (e.set) c.set(e.set[0], e.set[1]);
      if (e.on !== undefined) c.noteOn(e.on, e.vel ?? 1);
      if (e.off !== undefined) c.noteOff(e.off);
    }
    c.render(out, i, i + 1);
    probe?.(c, i);
  }
  return { out, core: c };
}
const hold = (values: Record<string, number>, note: number, seconds = 1, vel = 1) => render(values, seconds, [{ at: 0, on: note, vel }]).out;

describe('wubuw oscillators', () => {
  it('morphs triangle, saw, square and a narrowing pulse, all without DC', () => {
    expect(shapeOf(0)).toMatchObject({ t: 1, s: 0, p: 0 });
    expect(shapeOf(1)).toMatchObject({ t: 0, s: 1, p: 0 });
    expect(shapeOf(2)).toMatchObject({ s: 0, p: 1, pw: 0.5 });
    expect(shapeOf(3).pw).toBeCloseTo(0.08, 6);
    expect(shapeOf(2, 0.9).pw).toBe(0.96);
    for (const w of [0, 0.5, 1, 1.5, 2, 2.5, 3]) {
      const sh = shapeOf(w);
      let sum = 0;
      for (let i = 0; i < 10000; i++) sum += naive((i + 0.5) / 10000, sh);
      expect(Math.abs(sum / 10000)).toBeLessThan(1e-3);
    }
  });

  it('plays in tune (within a cent) from A0 to C8 on every wave', () => {
    for (const wave of [0, 1, 2]) {
      for (const note of [21, 33, 45, 57, 69, 81, 96, 108]) {
        const b = hold({ ...OPEN, 'osc1.wave': wave }, note, 0.6);
        expect(Math.abs(cents(zeroCrossingHz(b, SR, 4800), midiHz(note))), `wave ${wave} note ${note}`).toBeLessThan(1);
      }
    }
  });

  it('follows octave, interval and beat on osc 2', () => {
    const b = hold({ ...OPEN, 'mix.osc1': 0, 'mix.osc2': 1, 'osc2.wave': 0, 'osc2.oct': -1, 'osc2.semi': 7, 'osc2.fine': 10 }, 60, 0.8);
    expect(Math.abs(cents(zeroCrossingHz(b, SR, 4800), midiHz(60 - 12 + 7 + 0.1)))).toBeLessThan(1);
  });

  it('band-limits: the polyBLEP saw keeps far less energy between harmonics than a naive one at a high note', () => {
    // 3.11 kHz saw (not a divisor of 48 kHz, so aliases land between harmonics, on exact 10 Hz bins): the energy that
    // is not at a multiple of f, by DFT.
    const f = 3110, n = 4800;
    const bank = new OscBank();
    const sh = shapeOf(1);
    const blep = new Float64Array(n), raw = new Float64Array(n);
    let p = 0;
    for (let i = 0; i < n + 64; i++) {
      bank.step(f / SR, 0, sh, sh, false, 1);
      p = (p + f / SR) % 1;
      if (i >= 64) { blep[i - 64] = bank.o1; raw[i - 64] = naive(p, sh); }
    }
    const offHarmonic = (x: Float64Array) => {
      let e = 0;
      for (let k = 1; k < n / 2; k++) {
        const hz = (k * SR) / n;
        if (Math.abs(hz / f - Math.round(hz / f)) < 0.02) continue;
        let re = 0, im = 0;
        for (let i = 0; i < n; i++) { const a = (2 * Math.PI * k * i) / n; re += x[i]! * Math.cos(a); im += x[i]! * Math.sin(a); }
        e += re * re + im * im;
      }
      return e;
    };
    expect(offHarmonic(blep)).toBeLessThan(offHarmonic(raw) * 0.1);
  });

  it('hard sync locks osc 2 to the period of osc 1, and the sub is locked an octave (or two) below', () => {
    const P = 160; // 300 Hz
    const bank = new OscBank();
    const o2: number[] = [], sub: number[] = [];
    for (let i = 0; i < P * 12; i++) { bank.step(1 / P, 1.37 / P, shapeOf(1), shapeOf(1.5), true, 1); o2.push(bank.o2); sub.push(bank.os); }
    let worst = 0, subWorst = 0, subHalf = 0;
    for (let i = P * 4; i < P * 8; i++) {
      worst = Math.max(worst, Math.abs(o2[i]! - o2[i + P]!));
      subWorst = Math.max(subWorst, Math.abs(sub[i]! - sub[i + 2 * P]!));
      subHalf = Math.max(subHalf, Math.abs(sub[i]! + sub[i + P]!));
    }
    expect(worst).toBeLessThan(1e-3);
    expect(subWorst).toBeLessThan(1e-3);
    expect(subHalf).toBeLessThan(1e-3); // half a sub cycle later it is the opposite sign: a square at f / 2
  });
});

describe('wubuw oversampling and ladder', () => {
  it('builds a half-band filter whose up and down paths pass the band at unity and reject images', () => {
    const h = halfband();
    expect(h[23]).toBe(0.5);
    for (let k = 1; k < h.length; k += 2) if (k !== 23) expect(h[k]).toBe(0);
    // 1 kHz through up then down: unity gain.
    const up = new Upsampler(), down = new Downsampler();
    let peak = 0;
    for (let i = 0; i < 4800; i++) { up.push(Math.sin((2 * Math.PI * 1000 * i) / SR)); const y = down.push(up.a, up.b); if (i > 200) peak = Math.max(peak, Math.abs(y)); }
    expect(peak).toBeGreaterThan(0.99); expect(peak).toBeLessThan(1.01);
    // 15 kHz upsampled: the image at 33 kHz (at 96 kHz) must be at least 60 dB down.
    const f = 15000, sr2 = 2 * SR, u = new Upsampler(), s: number[] = [];
    for (let i = 0; i < 9600; i++) { u.push(Math.sin((2 * Math.PI * f * i) / SR)); s.push(u.a, u.b); }
    const amp = (hz: number) => { let re = 0, im = 0; for (let i = 1000; i < s.length; i++) { re += s[i]! * Math.cos((2 * Math.PI * hz * i) / sr2); im += s[i]! * Math.sin((2 * Math.PI * hz * i) / sr2); } return Math.hypot(re, im); };
    expect(20 * Math.log10(amp(SR - f) / amp(f))).toBeLessThan(-60);
  });

  const gainAt = (hz: number, cutoff: number, res: number, slope: number, level = 0.01) => {
    const l = new Ladder(SR * 2);
    l.set(cutoff, res, slope);
    let peak = 0;
    const n = SR * 2;
    for (let i = 0; i < n; i++) { const y = l.tick(level * Math.sin((2 * Math.PI * hz * i) / (SR * 2))); if (i > n / 2) peak = Math.max(peak, Math.abs(y)); }
    return 20 * Math.log10(peak / level);
  };

  it('falls 6, 12, 18 or 24 dB per octave by slope', () => {
    const drop = [0, 1, 2, 3].map((s) => gainAt(4000, 250, 0, s) - gainAt(8000, 250, 0, s));
    drop.forEach((d, i) => expect(Math.abs(d - 6 * (i + 1)), `slope ${i}: ${d.toFixed(1)} dB`).toBeLessThan(1));
  });

  it('thins the bass as resonance rises, like a transistor ladder', () => {
    const clean = gainAt(80, 1000, 0, 3), res = gainAt(80, 1000, 0.9, 3);
    expect(clean).toBeGreaterThan(-0.5);
    expect(clean - res).toBeGreaterThan(3);
    expect(clean - res).toBeLessThan(9);
  });

  it('self-oscillates in tune with key tracking from C2 to C8', () => {
    const base = { 'mix.osc1': 0, 'mix.osc2': 0, 'filter.cutoff': midiHz(60), 'filter.res': 1, 'filter.drive': 0, 'filter.kb': 1, 'filter.env': 0 };
    const got: number[] = [];
    for (const note of [36, 48, 60, 72, 84, 96, 108]) {
      const b = hold(base, note, 3);
      const tail = b.subarray(2 * SR);
      expect(stats(tail).rms, `note ${note} rings`).toBeGreaterThan(0.05);
      const hz = zeroCrossingHz(tail, SR);
      got.push(hz);
      expect(Math.abs(cents(hz, midiHz(note))), `note ${note}: ${hz.toFixed(2)} Hz`).toBeLessThan(5);
    }
    for (let i = 1; i < got.length; i++) expect(Math.abs(cents(got[i]! / got[i - 1]!, 2))).toBeLessThan(3);
  });

  it('multidrive is near unity for small signals and bounded for big ones', () => {
    expect(multidrive(0.3, 0)).toBe(0.3);
    for (const a of [0.2, 0.6, 1]) {
      expect(Math.abs(multidrive(0, a))).toBeLessThan(1e-12);
      expect(Math.abs(multidrive(50, a))).toBeLessThan(2);
    }
  });
});

describe('wubuw level safety', () => {
  const HOT = {
    'mix.osc1': 1, 'mix.osc2': 1, 'mix.sub': 1, 'mix.noise': 1, 'mix.fb': 1, 'filter.drive': 1, 'filter.res': 1, 'drive.multi': 1,
    'out.level': 1, 'aenv.attack': 0.001, 'aenv.sustain': 1, 'aenv.vel': 0, 'filter.env': 6, 'fenv.attack': 0.001, 'osc2.sync': 1,
  };

  it('stays under the ceiling at max drive, resonance and feedback, low to high, on every slope', () => {
    for (const slope of [0, 1, 2, 3]) {
      for (const note of [12, 36, 60, 96, 127]) {
        for (const cutoff of [20, 400, 20000]) {
          const s = stats(hold({ ...HOT, 'filter.slope': slope, 'filter.cutoff': cutoff }, note, 0.4));
          expect(s.nan).toBe(0);
          expect(s.peak, `slope ${slope} note ${note} cutoff ${cutoff}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('every preset at five keys and two velocities: finite, under 1, no DC, not silent', () => {
    for (const p of PRESETS) {
      for (const note of [24, 36, 48, 60, 84]) {
        for (const vel of [0.4, 1]) {
          const { out } = render(p.values, 1.2, [{ at: 0, on: note, vel }, { at: 0.8, off: note }]);
          const s = stats(out);
          expect(s.nan).toBe(0);
          expect(s.peak).toBeLessThanOrEqual(1);
          expect(Math.abs(s.mean), `${p.name} ${note}`).toBeLessThan(0.015);
          expect(stats(out, 0, Math.round(0.8 * SR)).rms, `${p.name} ${note} sounds`).toBeGreaterThan(0.01);
        }
      }
    }
  }, 120_000);  // 26 presets x 10 renders; slow on a busy machine

  it('60 random settings across every range never NaN or pass the ceiling', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let n = 0; n < 60; n++) {
      const v: Record<string, number> = {};
      for (const p of PARAMS) v[p.id] = fit(p, p.min + (p.max - p.min) * rnd());
      // keep the envelopes short enough that a 0.5 s render hears them
      for (const e of ['fenv', 'aenv']) { v[`${e}.delay`] = 0; v[`${e}.attack`] = 0.002; v[`${e}.hold`] = 0; }
      const { out } = render(v, 0.5, [{ at: 0, on: 20 + Math.floor(rnd() * 90) }, { at: 0.1, on: 20 + Math.floor(rnd() * 90) }]);
      const s = stats(out);
      expect(s.nan).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(1);
    }
  });
});

describe('wubuw envelopes and LFOs', () => {
  it('runs the same curve as engine/adsr.ts when delay and hold are 0', () => {
    const env = { attack: 0.05, decay: 0.3, sustain: 0.4, release: 0.5 };
    const e = new Env(SR);
    e.set(0, env.attack, 0, env.decay, env.sustain, env.release);
    e.gateOn();
    let worst = 0;
    for (let i = 1; i <= SR * 1.5; i++) {
      if (i === Math.round(0.6 * SR) + 1) e.gateOff();
      worst = Math.max(worst, Math.abs(e.next() - adsrLevel(env, i / SR, 0.6)));
    }
    expect(worst).toBeLessThan(3e-3);
  });

  it('waits for the delay and holds at the top for the hold time', () => {
    const e = new Env(SR);
    e.set(0.1, 0.01, 0.2, 0.3, 0.2, 0.3);
    e.gateOn();
    const at = (s: number) => { let l = 0; for (let i = 0; i < s * SR; i++) l = e.next(); return l; };
    expect(at(0.09)).toBe(0);
    expect(at(0.03)).toBe(1);   // 0.12 s: delay and attack done
    expect(at(0.15)).toBe(1);   // still holding at 0.27 s
    expect(at(0.2)).toBeLessThan(0.6);
  });

  it('loops while the key is held: falls back toward 0 and rises again', () => {
    const e = new Env(SR);
    e.set(0, 0.05, 0, 0.1, 0.5, 0.1, true);
    e.gateOn();
    const levels: number[] = [];
    for (let i = 0; i < SR; i++) levels.push(e.next());
    let peaks = 0;
    for (let i = 1; i < levels.length; i++) if (levels[i] === 1 && levels[i - 1]! < 1) peaks++;
    expect(peaks).toBeGreaterThanOrEqual(3);
    expect(Math.min(...levels.slice(SR / 4))).toBeLessThan(0.05);
  });

  it('every LFO shape stays in -1..1, and sync follows tempo and division', () => {
    for (let shape = 0; shape < 7; shape++) {
      const l = new Lfo(SR, 3);
      for (let i = 0; i < SR; i++) { const y = l.next(7, shape); expect(Math.abs(y)).toBeLessThanOrEqual(1); }
    }
    expect(SYNC_DIVS.length).toBe(SYNC_BEATS.length);
    // 120 BPM, 1/4: two cycles a second. Count square-wave rises over 2 s.
    const c = new Sub37Core(SR, vals({ 'lfo1.sync': 1, 'lfo1.div': SYNC_DIVS.indexOf('1/4'), 'lfo.bpm': 120, 'lfo1.shape': 2 }));
    c.noteOn(60);
    const buf = new Float32Array(1);
    let rises = 0, last = 1;
    for (let i = 0; i < 2 * SR; i++) { c.render(buf, 0, 1); const v = c.lfo1.value; if (v > 0 && last < 0) rises++; last = v; }
    expect(rises).toBe(3); // rises at 0.5, 1 and 1.5 s (the first half-cycle starts high)
  });
});

describe('wubuw keyboard: priority, duo, glide, legato', () => {
  it('picks low, high or last note, returns to a held note, and duo splits two notes across the oscillators', () => {
    const c = new Sub37Core(SR, vals({ 'kb.priority': 0 }));
    c.noteOn(60); c.noteOn(55); c.noteOn(67);
    expect(c.note1).toBe(55);
    c.set('kb.priority', 1); c.noteOff(55); expect(c.note1).toBe(67);
    c.set('kb.priority', 2); c.noteOn(62); expect(c.note1).toBe(62);
    c.noteOff(62); expect(c.note1).toBe(67); // back to the last one still held
    c.set('kb.mode', 1); c.noteOn(50);
    expect([c.note1, c.note2]).toEqual([50, 67]);
    c.noteOff(50); c.noteOff(67); c.noteOff(60);
    expect(c.held).toEqual([]);
    expect(c.aenv.stage).toBe(5);
  });

  it('duo mode really sounds the second note on osc 2', () => {
    const { out } = render({ ...OPEN, 'mix.osc1': 0, 'mix.osc2': 1, 'osc2.wave': 0, 'kb.mode': 1, 'kb.priority': 0 }, 1, [{ at: 0, on: 57 }, { at: 0, on: 64 }]);
    expect(Math.abs(cents(zeroCrossingHz(out, SR, 9600), midiHz(64)))).toBeLessThan(1);
  });

  const pitchAt = (values: Record<string, number>, events: Step[], times: number[]) => {
    const got: number[] = [];
    let k = 0;
    render(values, Math.max(...times) + 0.01, events, (c, i) => { if (k < times.length && i === Math.round(times[k]! * SR)) { got.push(c.pitch1); k++; } });
    return got;
  };

  it('Time glide takes the set time for any interval; Rate glide takes it per octave; Exp settles', () => {
    const g = { 'glide.on': 1, 'glide.time': 0.2 };
    const ev = (to: number) => [{ at: 0, on: 48 }, { at: 0.1, off: 48 }, { at: 0.1, on: to }];
    let p = pitchAt({ ...g, 'glide.type': 1 }, ev(60), [0.2, 0.3]);
    expect(p[0]).toBeCloseTo(54, 1); expect(p[1]).toBeCloseTo(60, 3);
    p = pitchAt({ ...g, 'glide.type': 1 }, ev(72), [0.2, 0.3]);
    expect(p[0]).toBeCloseTo(60, 1); expect(p[1]).toBeCloseTo(72, 3);
    p = pitchAt({ ...g, 'glide.type': 0 }, ev(72), [0.3, 0.5, 0.52]);
    expect(p[0]).toBeCloseTo(60, 1); expect(p[1]).toBeCloseTo(72, 1); expect(p[2]).toBe(72);
    p = pitchAt({ ...g, 'glide.type': 2 }, ev(60), [0.3]);
    expect(Math.abs(60 - p[0]!)).toBeLessThan(0.3); // 98% of the way after the glide time
  });

  it('legato glide glides only between overlapping notes', () => {
    const g = { 'glide.on': 1, 'glide.time': 0.2, 'glide.type': 1, 'glide.legato': 1 };
    let p = pitchAt(g, [{ at: 0, on: 48 }, { at: 0.1, off: 48 }, { at: 0.15, on: 60 }], [0.16]);
    expect(p[0]).toBe(60); // detached: jumps
    p = pitchAt(g, [{ at: 0, on: 48 }, { at: 0.1, on: 60 }], [0.2]);
    expect(p[0]).toBeCloseTo(54, 1); // overlapped: glides
  });

  it('legato keeps the envelopes running; retrigger restarts the attack from where the level is', () => {
    const base = { 'aenv.attack': 0.05, 'aenv.decay': 0.2, 'aenv.sustain': 0.5 };
    const watch = (legato: number) => {
      let stage = -1, level = 0, before = 0;
      render({ ...base, 'kb.legato': legato }, 0.5, [{ at: 0, on: 48 }, { at: 0.4, on: 55 }], (c, i) => {
        if (i === Math.round(0.4 * SR) - 1) before = c.aenv.level;
        if (i === Math.round(0.4 * SR) + 10) { stage = c.aenv.stage; level = c.aenv.level; }
      });
      return { stage, level, before };
    };
    const leg = watch(1), re = watch(0);
    expect(leg.stage).toBe(4); // still in decay/sustain
    expect(re.stage).toBe(2);  // attack again
    expect(Math.abs(re.level - re.before)).toBeLessThan(0.01); // ...from the level it was at
  });

  it('no clicks on retrigger or release: the output never jumps more than the wave itself does', () => {
    const v = { ...OPEN, 'osc1.wave': 0, 'filter.cutoff': 1500, 'aenv.attack': 0.002, 'aenv.decay': 0.1, 'aenv.sustain': 0.6, 'aenv.release': 0.05 };
    const evs: Step[] = [];
    for (let i = 0; i < 16; i++) evs.push({ at: i * 0.06, on: i % 2 ? 50 : 53 }, { at: i * 0.06 + 0.07, off: i % 2 ? 50 : 53 });
    const { out } = render(v, 1.2, evs);
    const steady = stats(hold(v, 53, 0.5), SR / 10).jump;
    expect(stats(out).jump).toBeLessThan(steady * 1.5 + 0.01);
  });

  it('the mod wheel scales a wheel-assigned slot: no vibrato at 0, vibrato at 1', () => {
    const v = { ...OPEN, 'osc1.wave': 0, 'mod1.src': 0, 'mod1.dst': MOD_DESTS.indexOf('Pitch'), 'mod1.amt': 1 / 12, 'mod1.wheel': 1, 'lfo1.shape': 2, 'lfo1.rate': 2, 'lfo1.retrig': 1 };
    const spread = (wheel: number) => {
      const b = hold({ ...v, 'mod.wheel': wheel }, 60, 1);
      const hi = zeroCrossingHz(b.subarray(0.05 * SR, 0.24 * SR), SR), lo = zeroCrossingHz(b.subarray(0.3 * SR, 0.49 * SR), SR);
      return cents(hi, lo);
    };
    expect(Math.abs(spread(0))).toBeLessThan(1);
    expect(spread(1)).toBeGreaterThan(195); // +1 semitone against -1
    expect(spread(1)).toBeLessThan(205);
  });
});

describe('wubuw presets and params', () => {
  it('has 11 original presets plus Init and the bass set, each with a why, every value in range', () => {
    expect(PRESETS.filter((p) => !p.tags?.includes('bass')).length).toBe(12);
    expect(PRESETS.length).toBe(12 + BASS_PRESETS.length);
    const ids = new Set(PARAMS.map((p) => p.id));
    expect(ids.size).toBe(PARAMS.length);
    for (const p of PRESETS) {
      expect(p.why.length).toBeGreaterThan(30);
      for (const [id, v] of Object.entries(p.values)) {
        expect(ids.has(id), `${p.name}: ${id}`).toBe(true);
        expect(fit(PARAMS.find((s) => s.id === id)!, v), `${p.name}: ${id}`).toBeCloseTo(v, 6);
      }
    }
  });

  it('never uses a hardware maker or model name where a user reads it', () => {
    const text = JSON.stringify([PARAMS, PRESETS]).toLowerCase();
    for (const w of ['moog', 'sub 37', 'sub37', 'subsequent']) expect(text.includes(w)).toBe(false);
  });

  it('costs a few percent of one core (best of three 2 s renders of a driven preset)', () => {
    const v = vals(PRESETS.find((p) => p.name === 'Wobble Wub')!.values);
    let best = Infinity;
    for (let r = 0; r < 3; r++) {
      const c = new Sub37Core(SR, v);
      c.noteOn(40); c.noteOn(47);
      const buf = new Float32Array(2 * SR);
      const t0 = performance.now();
      for (let i = 0; i < buf.length; i += 128) c.render(buf, i, i + 128);
      best = Math.min(best, (performance.now() - t0) / 2000);
    }
    console.log(`wubuw: ${(best * 100).toFixed(2)}% of one core for the voice`);
    expect(best).toBeLessThan(0.2);
  });
});

describe('wubuw engine', () => {
  it('sends timed notes, params, bend and presets to its one worklet', async () => {
    const g = globalThis as Record<string, unknown>;
    const saved = { AudioContext: g.AudioContext, AudioWorkletNode: g.AudioWorkletNode };
    const fake = installFakeAudio();
    try {
      const { Sub37Synth } = await import('./engine');
      const e = new Sub37Synth();
      expect(e.name).toBe('wubuw');
      e.setParam('filter.cutoff', 500);
      e.noteOn(48, 0.9);      // before the worklet loads: queued
      await settle();
      const ctx = fake.ctx();
      const node = fake.nodes[0]!;
      expect(fake.nodes.length).toBe(1);
      expect(node.name).toBe('sub37-synth');
      expect(node.messages).toContainEqual({ type: 'set', id: 'filter.cutoff', value: 500 });
      expect(node.messages.some((m) => m.type === 'on' && m.note === 48)).toBe(true);
      ctx.currentTime = 1;
      e.noteOn(55, 0.5, 1.25);
      expect(node.messages.at(-1)).toEqual({ type: 'on', note: 55, vel: 0.5, frame: 60000 });
      e.noteOff(55, 1.5);
      expect(node.messages.at(-1)).toEqual({ type: 'off', note: 55, frame: 72000 });
      e.bendWheel(1);
      expect(node.messages.at(-1)).toEqual({ type: 'bend', semis: 2 });
      e.loadPreset('Rubber Acid');
      expect(e.getParam('filter.res')).toBe(0.82);
      expect(node.messages.at(-1)!.type).toBe('set');
      e.allOff();
      expect(node.messages.at(-1)).toEqual({ type: 'all-off' });
      expect(fake.nodes.length).toBe(1); // still one voice
    } finally {
      g.AudioContext = saved.AudioContext; g.AudioWorkletNode = saved.AudioWorkletNode;
    }
  });
});
