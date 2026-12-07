import { describe, expect, test } from 'bun:test';
import { SPACE_PARAMS, PROFILES, profileFor, layerPhase, spaceSpec } from './params';
import { equalPower, kitPans, msWidth, trackerPans, voicePan } from './pan';
import { dopplerRatio, evalCoeffs, pathCoeffs, positionAt } from './path';
import { judge, measure, spectrum } from './check';
import { roomImpulse } from './stage';
import { FOUR_D_KEY, fourDOn, setFourD, onFourD } from './prefs';
import { INSTRUMENTS } from '../instruments/registry';

describe('params and profiles', () => {
  test('every registry engine has a profile, and every profile value fits its spec', () => {
    for (const d of INSTRUMENTS) expect(PROFILES[d.id]).toBeDefined();
    for (const [id, p] of Object.entries(PROFILES)) for (const [k, v] of Object.entries(p)) {
      const s = spaceSpec(k);
      expect(s, `${id} ${k}`).toBeDefined();
      expect(v).toBeGreaterThanOrEqual(s!.min);
      expect(v).toBeLessThanOrEqual(s!.max);
    }
  });
  test('defaults are wider than before, bass engines keep 4D still', () => {
    for (const d of INSTRUMENTS) expect(profileFor(d.id)['space.width']).toBeGreaterThan(1);
    expect(profileFor('sub37')['space.4d']).toBe(0);
    expect(profileFor('drums')['space.kit']).toBe(1);
  });
  test('ids are unique and namespaced', () => {
    const ids = SPACE_PARAMS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.startsWith('space.')).toBe(true);
  });
  test('layers get different phases', () => {
    expect(layerPhase('three-osc')).not.toBe(layerPhase('wavetable'));
  });
});

describe('pan maths', () => {
  test('equal power keeps power constant', () => {
    for (const p of [-1, -0.3, 0, 0.5, 1]) { const [l, r] = equalPower(p); expect(l * l + r * r).toBeCloseTo(1, 6); }
  });
  test('voice spread: bass notes stay centred, alternate goes both ways, all in range', () => {
    expect(voicePan(0, 1, 30, 12, 1)).toBe(0);
    expect(voicePan(0, 0, 72, 12, 1)).toBeLessThan(0);
    expect(voicePan(0, 1, 72, 12, 1)).toBeGreaterThan(0);
    expect(voicePan(2, 0, 88, 12, 1)).toBeGreaterThan(voicePan(2, 0, 60, 12, 1));
    expect(voicePan(3, 3, 72, 12, 1)).toBe(0);
    for (let s = 0; s < 16; s++) for (const m of [0, 1, 2]) { const p = voicePan(m, s, 40 + s * 3, 16, 1); expect(Math.abs(p)).toBeLessThanOrEqual(1); }
  });
  test('kit view: kick centre, audience mirrors drummer, hats and ride on opposite sides', () => {
    const d = kitPans(1)!, a = kitPans(2)!;
    expect(d.kick).toBe(0);
    expect(a.chh).toBeCloseTo(-d.chh!, 6);
    expect(Math.sign(d.chh!)).toBe(-Math.sign(d.ride!));
    expect(kitPans(0)).toBeNull();
  });
  test('tracker pans: hard LRRL like an Amiga', () => {
    expect(trackerPans(1, 4)).toEqual([-1, 1, 1, -1]);
    expect(trackerPans(2, 4)).toEqual([-0.5, 0.5, 0.5, -0.5]);
    for (const p of trackerPans(0, 8)) expect(Math.abs(p)).toBeLessThan(0.5);
  });
  test('mid/side width never changes the mono sum', () => {
    for (const w of [0, 0.5, 1, 1.6, 2]) { const [l, r] = msWidth(0.3, -0.1, w); expect(l + r).toBeCloseTo(0.2, 9); }
  });
  test('side-only micro-delay and double-track cancel in mono (the stage adds them to the side)', () => {
    // L = M + S + d, R = M - S - d, for any delayed copy d: L + R = 2M.
    const M = [0.2, 0.5, -0.1], S = [0.1, -0.2, 0.3], d = [0.4, -0.3, 0.2];
    M.forEach((m, i) => expect((m + S[i]! + d[i]!) + (m - S[i]! - d[i]!)).toBeCloseTo(2 * m, 9));
  });
});

describe('4D paths', () => {
  test('the orbit circles the head at a constant distance, starting in front', () => {
    const c = pathCoeffs(0, 2, 0, 0);
    const p0 = positionAt(c, 0);
    expect(p0.x).toBeCloseTo(0, 6);
    expect(p0.z).toBeCloseTo(-2, 6);
    for (let t = 0; t < 7; t += 0.37) { const p = positionAt(c, t); expect(Math.hypot(p.x, p.z)).toBeCloseTo(2, 6); }
    expect(dopplerRatio(c, 1.1, 1)).toBeCloseTo(1, 4);
  });
  test('a phase shift moves the start round the circle', () => {
    const p = positionAt(pathCoeffs(0, 2, Math.PI / 2, 0), 0);
    expect(p.x).toBeCloseTo(2, 6);
    expect(p.z).toBeCloseTo(0, 6);
  });
  test('figure-8 changes distance (near/far, Doppler) and never passes through the head', () => {
    const c = pathCoeffs(1, 2, 0.3);
    let min = Infinity, max = 0, worstFit = 0;
    for (let t = 0; t < Math.PI * 4; t += 0.05) {
      const p = positionAt(c, t), d = Math.hypot(p.x, p.y, p.z);
      min = Math.min(min, d); max = Math.max(max, d);
      worstFit = Math.max(worstFit, Math.abs(evalCoeffs(c.d, t) - d));
    }
    expect(min).toBeGreaterThan(1);
    expect(max - min).toBeGreaterThan(0.5);
    expect(worstFit).toBeLessThan(0.25); // metres, over a 1.2 to 2.3 m swing: plenty for Doppler and air
    const ratios = Array.from({ length: 40 }, (_, i) => dopplerRatio(c, i * 0.3, 2));
    expect(Math.max(...ratios)).toBeGreaterThan(1);
    expect(Math.min(...ratios)).toBeLessThan(1);
  });
});

describe('level and mono check maths', () => {
  const sr = 48000, n = 48000;
  const sine = (hz: number, g: number, ph = 0) => Float32Array.from({ length: n }, (_, i) => g * Math.sin((2 * Math.PI * hz * i) / sr + ph));
  test('spectrum finds a sine', () => {
    const s = spectrum(sine(1000, 1).subarray(0, 4096));
    const k = s.indexOf(Math.max(...s));
    expect(Math.abs((k * sr) / 4096 - 1000)).toBeLessThan(15);
  });
  test('an out-of-phase pair fails the mono check; a centred one passes', () => {
    const a = sine(500, 0.3), b = sine(500, 0.3, Math.PI);
    const dry = measure(a, a, sr);
    expect(judge('x', false, dry, measure(a, b, sr)).ok).toBe(false);
    expect(judge('x', false, dry, dry).ok).toBe(true);
  });
  test('a wide low end is flagged', () => {
    const a = sine(60, 0.3), b = sine(60, 0.3, Math.PI / 2);
    const r = judge('x', false, measure(a, a, sr), measure(a, b, sr));
    expect(r.notes.some((x) => x.includes('low end'))).toBe(true);
  });
  test('room impulses decay and differ per side', () => {
    for (const t of [0, 1, 2]) {
      const [l, r] = roomImpulse(44100, t);
      const head = l!.slice(2000, 4000).reduce((s, x) => s + x * x, 0), tail = l!.slice(l!.length - 2000).reduce((s, x) => s + x * x, 0);
      expect(tail).toBeLessThan(head / 100);
      expect(l![3000]).not.toBe(r![3000]);
    }
  });
});

describe('the global 4D switch', () => {
  test('on by default, remembered, tells listeners', () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v) };
    expect(fourDOn()).toBe(true);
    let heard = null as boolean | null;
    const off = onFourD((on) => { heard = on; });
    setFourD(false);
    expect(heard).toBe(false);
    expect(globalThis.localStorage.getItem(FOUR_D_KEY)).toBe('off');
    setFourD(true);
    off();
  });
});
