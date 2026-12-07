import { expect, test } from 'bun:test';
import { mergeLayout, OVERLAY_DEFAULTS, THEMES } from '../../../modules/broadcast/layout';
import { colour, SPECS, themed } from './themes';
import { applyGenre, glideTempo, GENRE_FADE_S, type VoicesApi } from './ownerfx';

test('six themes, D launches, every spec complete', () => {
  expect(THEMES.map((t) => t.id)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  expect(OVERLAY_DEFAULTS.theme).toBe('D');
  expect(OVERLAY_DEFAULTS.lockup).toBe('L3');
  for (const t of THEMES) { const s = SPECS[t.id]; expect(s.id).toBe(t.id); expect(Object.keys(s.corners).sort()).toEqual(['credit', 'ident', 'nowPlaying', 'poll']); }
  expect(SPECS.D.font).toBe('mono'); expect(SPECS.D.ink).toBe(SPECS.D.accent);
});

test('customisation: accent (D phosphor follows), opacity, corners; the base stays untouched', () => {
  const d = themed('D', { accent: '#ffd59a', opacity: 0.5, corners: { nowPlaying: 'bl' } });
  expect(d.accent).toBe('#ffd59a'); expect(d.ink).toBe('#ffd59a');
  expect(d.panel!.fill[3]).toBeCloseTo(0.4);
  expect(d.corners.nowPlaying).toBe('bl');
  expect(SPECS.D.accent).toBe('#7cf3ff');
  expect(colour(d, 'accent-40')).toBe('rgba(255,213,154,0.4)');
});

test('mergeLayout keeps only known values', () => {
  const m = mergeLayout(OVERLAY_DEFAULTS, { theme: 'F', lockup: 'L4', custom: { D: { accent: 'red', opacity: 9 }, Z: {} }, viewers: { on: false } });
  expect(m.theme).toBe('F'); expect(m.lockup).toBe('L4'); expect(m.viewers.on).toBe(false);
  expect(m.custom.D).toEqual({ opacity: 1 }); expect('Z' in m.custom).toBe(false);
  expect(mergeLayout(OVERLAY_DEFAULTS, { theme: 'Q' }).theme).toBe('D');
});

test('genre moves crossfade, never cut; the voices layer wins when it is there', () => {
  const calls: [string, unknown, unknown][] = [];
  const gen = { steer: (d: unknown, s?: number) => calls.push(['steer', d, s]), setMood: (id: string, s?: number) => calls.push(['mood', id, s]) };
  expect(applyGenre(gen, 'jungle')).toBe('mood');
  for (const [, , s] of calls) expect(s as number).toBeGreaterThanOrEqual(4);
  expect(GENRE_FADE_S).toBeGreaterThanOrEqual(4);
  const v: string[] = [], api = { setGenre: (id: string) => { v.push(id); return { ok: true, say: '' }; } } as unknown as VoicesApi;
  expect(applyGenre(gen, 'footwork', api)).toBe('voices');
  expect(v).toEqual(['footwork']);
  // a mood isn't a voices genre: it stays on Generate's moods, crossfaded
  expect(applyGenre(gen, 'calm', api)).toBe('mood'); expect(v).toEqual(['footwork']);
  // the voices layer refusing falls back to the mood
  expect(applyGenre(gen, 'techno', { setGenre: () => ({ ok: false, say: 'no' }) } as unknown as VoicesApi)).toBe('mood');
  expect(applyGenre(gen, 'polka')).toBeNull();
  // the tempo glide is smooth: no step bigger than a small fraction per frame
  let last = glideTempo(140, 170, 6, 0), worst = 0;
  for (let t = 1 / 60; t <= 6; t += 1 / 60) { const x = glideTempo(140, 170, 6, t); worst = Math.max(worst, Math.abs(x - last)); last = x; }
  expect(worst).toBeLessThan(0.2); expect(last).toBeCloseTo(170);
});
