import { describe, expect, test } from 'bun:test';
import { MIN_LOAD, RESOLVE, RESUME_MS, bootFrame, draw, ink, place, resumeFrame, stillFrame, type Frame } from './engine';

/** A recording 2D context: every colour set on it is kept, every call is accepted. */
function recorder() {
  const colours: string[] = [];
  let calls = 0;
  const g = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => { calls++; return a; }),
    set: (t, k: string, v) => { t[k] = v; if (/Style$|shadowColor$/.test(k)) colours.push(String(v)); return true; },
  }) as unknown as CanvasRenderingContext2D;
  return { g, colours, calls: () => calls };
}
const SCREENS: [number, number][] = [[390, 844], [844, 390], [1180, 820], [1440, 900]];
const frames: [string, Frame][] = [['boot start', bootFrame(0)], ['boot loop', bootFrame(1.7)], ['boot mid-resolve', bootFrame(2, 1.8)], ['boot done', bootFrame(3, 1.8)], ['resume start', resumeFrame(0)], ['resume end', resumeFrame(RESUME_MS)], ['still', stillFrame()]];

describe('splash timing', () => {
  test('a resume is under 400 ms and starts already formed (never black)', () => {
    expect(RESUME_MS).toBeLessThan(400);
    const f = resumeFrame(0);
    expect(f.form).toBe(1);
    expect(f.p).toBe(0);
    expect(resumeFrame(RESUME_MS).p).toBe(1);
  });
  test('a boot loops until told to resolve, then resolves in RESOLVE seconds', () => {
    expect(bootFrame(10).p).toBe(0);
    expect(bootFrame(5, 5).p).toBe(0);
    expect(bootFrame(5 + RESOLVE, 5).p).toBe(1);
    expect(MIN_LOAD + RESOLVE).toBeLessThan(2.5);
  });
  test('the still frame has no motion and the mark fully formed', () => {
    expect(stillFrame()).toEqual(stillFrame());
    expect(stillFrame().form).toBe(1);
  });
});

describe('splash drawing', () => {
  test('every frame at every screen size draws something and only in the one ink on the ground', () => {
    for (const [w, h] of SCREENS) for (const [name, f] of frames) {
      const r = recorder();
      draw(r.g, w, h, f);
      expect(r.calls(), `${name} ${w}x${h}`).toBeGreaterThan(5);
      for (const c of r.colours) expect(c, `${name} ${w}x${h}`).toMatch(/^(rgba\(236,236,230,[\d.e-]+\)|#05050a)$/);
    }
  });
  test('the still frame is the same every time', () => {
    const a = recorder(), b = recorder();
    draw(a.g, 390, 844, stillFrame()); draw(b.g, 390, 844, stillFrame());
    expect(a.colours).toEqual(b.colours);
  });
  test('the mark is centred and fits the screen', () => {
    for (const [w, h] of SCREENS) { const p = place(w, h); expect(p.cx).toBe(w / 2); expect(p.sc * 168).toBeLessThanOrEqual(w * 0.68 + 0.001); expect(ink(0.5)).toBe('rgba(236,236,230,0.5)'); }
  });
});
