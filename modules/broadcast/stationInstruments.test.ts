import { describe, expect, test } from 'bun:test';
import { mergeSound, defaultSound } from './sound';
import { ownMixInstruments, stationInstrumentPatch } from './stationInstruments';

describe('station instruments', () => {
  test('a chip station leads on pipip and clears a forced lead', () => {
    const p = stationInstrumentPatch('pixel-pop', Date.UTC(2026, 11, 9, 12))!;
    expect(p).toBeTruthy();
    expect(p.lead).toBeNull();
    expect(p.leadBlocked).toEqual([]);
    expect((p.roles as { lead: string }).lead).toBe('pipip');
    expect(['pipip', 'wubuw']).toContain((p.roles as { bass: string }).bass);
    const mixed = mergeSound(defaultSound(), { lead: 'ziriz-brass', leadBlocked: ['humuh-hollow'], roles: { lead: 'ziriz', chords: 'tabat' }, eq: { master: { bands: [{ id: 'keep' }] } } });
    const next = mergeSound(mixed, p);
    expect(next.lead).toBeNull();
    expect(next.leadBlocked).toEqual([]);
    expect(next.roles.lead).toBe('pipip');
    expect(next.eq.master.bands).toHaveLength(1);
  });

  test('a non-chip station uses that stop’s pad, and leaving a station restores the cockpit mix', () => {
    const p = stationInstrumentPatch('deep-and-dubby', Date.UTC(2026, 11, 9, 12))!;
    expect(['humuh', 'wawaw', 'tabat']).toContain((p.roles as { chords: string }).chords);
    expect((p.roles as { lead: string }).lead).not.toBe('pipip');
    expect(stationInstrumentPatch('ozo-live')).toBeNull();
    const back = mergeSound(mergeSound(defaultSound(), p), ownMixInstruments());
    expect(back.roles).toEqual(defaultSound().roles);
    expect(back.layers.arps.on).toBe(false);
  });
});
