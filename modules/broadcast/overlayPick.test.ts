import { describe, expect, test } from 'bun:test';
import { OVERLAY_DEFAULTS } from './layout';
import { applyHide, hideParam, OVERLAY_PIECES, parseHide, toggleHide } from './overlayPick';

describe('overlay picks', () => {
  test('every piece is a switch of the layout', () => {
    for (const p of OVERLAY_PIECES) expect(typeof (OVERLAY_DEFAULTS[p.id] as { on: boolean }).on).toBe('boolean');
  });
  test('parse: known pieces once, in the list order', () => {
    expect(parseHide(null)).toEqual([]);
    expect(parseHide('bursts, poll,poll,credit,ident')).toEqual(['poll', 'bursts']);
    expect(hideParam([])).toBeNull();
    expect(hideParam(['viewers', 'nowPlaying', 'x'])).toBe('nowPlaying,viewers');
  });
  test('toggle a piece on and off', () => {
    expect(toggleHide(null, 'poll', false)).toBe('poll');
    expect(toggleHide('poll', 'bursts', false)).toBe('poll,bursts');
    expect(toggleHide('poll,bursts', 'poll', true)).toBe('bursts');
    expect(toggleHide('bursts', 'bursts', true)).toBeNull();
  });
  test('apply switches the hidden pieces off and leaves the rest', () => {
    const l = applyHide(OVERLAY_DEFAULTS, ['nowPlaying', 'bursts']);
    expect(l.nowPlaying).toEqual({ on: false, pos: 'bl' });
    expect(l.bursts.on).toBe(false);
    expect(l.poll.on).toBe(true);
    expect(OVERLAY_DEFAULTS.nowPlaying.on).toBe(true);
    expect(applyHide(OVERLAY_DEFAULTS, [])).toBe(OVERLAY_DEFAULTS);
  });
});
