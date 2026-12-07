import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { holoSvg, nextGap, pickTrick, TRICKS } from './LiveMark';
import { POWERS, Powers, OVERLOAD, chargeStep, cruise, dragRate, flingPower, keyPower, pressPower, reelStep, reelTarget, HOLD_MS } from './powers';
import { bloomLook, stillLook, wildLook } from './looks';
import { DEFAULT_PARAMS } from '../../modules/holo/params';
import { BASE, TapeDeck, type PlayableEngine } from '../../modules/bus/playable';
import { FakeContext } from '../../modules/bus/testkit';

const css = readFileSync(new URL('./live-mark.css', import.meta.url), 'utf8');
const raw = readFileSync(new URL('./mark-display.svg', import.meta.url), 'utf8');

describe('LiveMark idle tricks', () => {
  test('idle gap stays between 18 and 40 s', () => {
    expect(nextGap(() => 0)).toBe(18_000);
    expect(nextGap(() => 0.999999)).toBeLessThanOrEqual(40_000);
  });
  test('never the same trick twice in a row', () => {
    for (const last of TRICKS) for (const r of [0, 0.5, 0.99]) expect(pickTrick(last, () => r)).not.toBe(last);
  });
});

describe('reel speed', () => {
  test('one turn a bar at tempo, scaled by level, zero in silence', () => {
    expect(cruise(120)).toBeCloseTo(0.5);
    expect(cruise(null)).toBe(0.55);
    expect(reelTarget({ playing: false, rms: 0.8, tempo: 140 })).toBe(0);
    const quiet = reelTarget({ playing: true, rms: 0.05, tempo: 140 }), loud = reelTarget({ playing: true, rms: 0.9, tempo: 140 });
    expect(loud).toBeCloseTo(cruise(140));
    expect(quiet).toBeLessThan(loud); expect(quiet).toBeGreaterThan(0.4 * loud);
  });
  test('spins up quickly, coasts to a gentle stop', () => {
    let up = 0; for (let i = 0; i < 30; i++) up = reelStep(up, 1, 1 / 60);
    let down = 1; for (let i = 0; i < 30; i++) down = reelStep(down, 0, 1 / 60);
    expect(up).toBeGreaterThan(0.65); expect(down).toBeGreaterThan(0.65); // half a second: up most of the way, down barely
    for (let i = 0; i < 600; i++) down = reelStep(down, 0, 1 / 60);
    expect(down).toBe(0);
  });
});

describe('interaction to power', () => {
  test('presses: click sparks, shift-click summons, holds freeze (reel) or charge (tape), reel drags scratch', () => {
    expect(pressPower({ target: 'tape', ms: 120, moved: false, shift: false })).toBe('spark');
    expect(pressPower({ target: 'reel', ms: 120, moved: false, shift: true })).toBe('summon');
    expect(pressPower({ target: 'reel', ms: HOLD_MS, moved: false, shift: false })).toBe('freeze');
    expect(pressPower({ target: 'tape', ms: HOLD_MS + 1, moved: false, shift: false })).toBe('charge');
    expect(pressPower({ target: 'reel', ms: 900, moved: true, shift: false })).toBe('scratch');
    expect(pressPower({ target: 'tape', ms: 900, moved: true, shift: false })).toBeNull();
  });
  test('drag speed is tape speed: anticlockwise forwards, still holds, clockwise backwards; flings', () => {
    const w0 = 2 * Math.PI * cruise(120) * 2.2;
    expect(dragRate(-w0, 120)).toBeCloseTo(1);
    expect(dragRate(0, 120)).toBe(0);
    expect(dragRate(w0, 120)).toBeCloseTo(-1);
    expect(dragRate(1e6, 120)).toBe(-3); expect(dragRate(-1e6, 120)).toBe(2.5);
    expect(flingPower(-2)).toBe('rewind'); expect(flingPower(2.4)).toBe('warp'); expect(flingPower(0.8)).toBeNull();
  });
  test('keys: Enter, arrows, R W F S and Space', () => {
    expect(keyPower('Enter', false)?.power).toBe('spark');
    expect(keyPower('Enter', true)?.power).toBe('summon');
    expect(keyPower('ArrowLeft', false)).toEqual({ power: 'scratch', dir: -1 });
    expect(keyPower('ArrowUp', false)).toEqual({ power: 'sweep', dir: 1 });
    expect(keyPower(' ', false)).toEqual({ power: 'charge', hold: true });
    expect(keyPower('F', false)).toEqual({ power: 'freeze', hold: true });
    expect(keyPower('r', false)?.power).toBe('rewind');
    expect(keyPower('q', false)).toBeNull();
  });
  test('every power in the legend has a name, a gesture and what it does; one is secret', () => {
    for (const p of POWERS) { expect(p.name.length).toBeGreaterThan(2); expect(p.does.length).toBeGreaterThan(5); }
    expect(POWERS.filter((p) => p.secret).map((p) => p.id)).toEqual(['overload']);
  });
});

describe('overload', () => {
  test('rapid clicks fill it, slow clicks leak away, cooldown blocks it', () => {
    let c = 0, fired = false;
    for (let i = 0; i < 8 && !fired; i++) { const r = chargeStep(c, 0.12, 1, false); c = r.charge; fired = r.fire; }
    expect(fired).toBe(true);
    c = 0; fired = false;
    for (let i = 0; i < 40; i++) { const r = chargeStep(c, 0.8, 1, false); c = r.charge; fired ||= r.fire; }
    expect(fired).toBe(false); // one click every 0.8 s never gets there
    c = 0.95;
    expect(chargeStep(c, 0.01, 1, true)).toEqual({ charge: 0.6, fire: false });
  });
  test('Holo flashes never faster than 3 a second; the run is temporary with a cooldown', () => {
    expect(1000 / OVERLOAD.minFlashGapMs).toBeLessThan(3);
    expect(OVERLOAD.runMs).toBeLessThan(6000);
    expect(OVERLOAD.cooldownMs).toBeGreaterThan(OVERLOAD.runMs * 3);
  });
});

describe('the controller on a deck', () => {
  const setup = (playing = true) => {
    const c = new FakeContext();
    const deck = new TapeDeck(c as unknown as BaseAudioContext);
    const calls: string[] = [];
    const engine: PlayableEngine = { id: 't', label: 'T', deck, playing: () => playing, grid: () => ({ secPerBeat: 0.5, next: (t: number) => Math.ceil(t * 4) / 4 }), summon: () => 'ok', overload: (on) => { calls.push(`overload:${on}`); } };
    const p = new Powers({ spark: () => calls.push('spark'), overload: (on) => calls.push(`holo:${on}`) }, () => (playing ? engine : null));
    return { c, deck, p, calls };
  };
  test('spark lands on the next sixteenth; nothing sounds when nothing plays (the page still flashes)', () => {
    const { c, deck, p, calls } = setup();
    c.currentTime = 1.01;
    expect(p.spark()).toBe(true);
    expect(deck.lanes.wet.valueAt(1.25)).toBe(1);
    const silent = setup(false);
    expect(silent.p.spark()).toBe(false);
    expect(silent.calls).toEqual(['spark']);
    expect(calls).toContain('spark');
  });
  test('freeze holds then lets go; charge drops on release; releaseAll lets go of everything', () => {
    const { c, deck, p } = setup();
    c.currentTime = 0.5;
    expect(p.freeze(true)).toBe(true); expect(deck.state).toBe('stopped');
    c.currentTime = 2; p.freeze(false); expect(deck.state).toBe('idle');
    c.currentTime = 3; p.charge(true); c.currentTime = 4; expect(p.chargeLevel()).toBeCloseTo(0.25);
    p.releaseAll(); expect(p.holding).toBeNull(); expect(deck.state).toBe('idle');
    p.dispose();
  });
  test('scratching then a backwards fling rewinds', () => {
    const { c, deck, p } = setup();
    for (let i = 0; i < 10; i++) { c.currentTime = 0.2 + i / 60; p.scratch(-2.5); }
    expect(p.scratchEnd()).toBe('rewind');
    expect(deck.lanes.dry.valueAt(5)).toBe(1); expect(deck.lanes.delay.valueAt(5)).toBe(BASE);
    p.dispose();
  });
  test('overload fires on fast clicks, tells the engine and the page, then settles back', () => {
    const { p, calls } = setup(false);
    let t = 1000;
    for (let i = 0; i < 8; i++) { p.spark(); p.tick(0.1, (t += 100)); }
    expect(calls).toContain('holo:true');
    p.tick(0.1, t + OVERLOAD.runMs + 10);
    expect(calls).toContain('holo:false');
  });
});

describe('holo and reduced motion', () => {
  test('the sheen is wired into the SVG: white paint becomes the film, packs scale from CSS, scan masked by the art', () => {
    const s = holoSvg(raw, 'lmX');
    expect(s).not.toContain('#ffffff');
    expect(s).toContain('url(#lmX-film)');
    expect(s).not.toMatch(/transform:scale/);
    expect(s).toContain('mask="url(#lmX-mask)"');
    for (const c of ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a']) expect(s).toContain(c);
  });
  test('looks: overload is wild but temporary data; reduce-motion overload is a colour bloom only; freeze is still', () => {
    const w = wildLook(DEFAULT_PARAMS);
    expect(w.drift).toBeGreaterThan(DEFAULT_PARAMS.drift); expect(w.saturation).toBeLessThanOrEqual(1.4);
    const b = bloomLook(DEFAULT_PARAMS);
    expect({ ...b, saturation: 0, hue: 0 }).toEqual({ ...DEFAULT_PARAMS, saturation: 0, hue: 0 });
    expect(stillLook(DEFAULT_PARAMS).drift).toBe(0);
  });
  test('Reduce Motion stills every animation and shows the level as opacity only', () => {
    const rm = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(rm).toContain('animation: none !important');
    expect(rm).toContain('transform: none');
    expect(rm).toMatch(/opacity: calc\(\.72 \+ var\(--lm-rms\)/);
  });
});
