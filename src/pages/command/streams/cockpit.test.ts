import { describe, expect, test } from 'bun:test';
import { defaultSound, mergeSound } from '../../../../modules/broadcast/sound';
import { blendSummary, cockpitUrl, currentSection, filterGenres, genreCount, jumpIndex, monitorKind, monitorUrl, murumSummary, pendingPicks, previewLine, SECTIONS, sectionElementId, soundSummary, stationsSummary } from './cockpit';

describe('sections', () => {
  test('ids the nav and the loupe jump to', () => {
    expect(SECTIONS.map((s) => sectionElementId(s.id))).toEqual(['cockpit-stream', 'cockpit-pops', 'cockpit-jam', 'cockpit-visuals', 'cockpit-autopilot', 'cockpit-genre-blend', 'cockpit-sound', 'cockpit-mixer', 'cockpit-eq', 'cockpit-automation', 'cockpit-murum', 'cockpit-stations', 'cockpit-viewer-commands', 'cockpit-add-stream']);
  });
  test('the current section is the first in view, else the last passed', () => {
    const order = ['stream', 'sound', 'murum'];
    expect(currentSection(order, new Set(['murum', 'sound']))).toBe('sound');
    expect(currentSection(order, new Set(), new Set(['stream', 'sound']))).toBe('sound');
    expect(currentSection(order, new Set())).toBe('stream');
  });
  test('Alt+Shift+digit by the key, not the character', () => {
    const k = { altKey: true, metaKey: false, ctrlKey: false, shiftKey: true };
    expect(jumpIndex({ ...k, shiftKey: false, code: 'Digit1' })).toBeNull(); // Alt+digit is lopol's
    expect(jumpIndex({ ...k, code: 'Digit1' })).toBe(0);
    expect(jumpIndex({ ...k, code: 'Digit9' })).toBe(8);
    expect(jumpIndex({ ...k, code: 'Digit0' })).toBe(9);
    expect(jumpIndex({ ...k, code: 'KeyA' })).toBeNull();
    expect(jumpIndex({ ...k, altKey: false, code: 'Digit1' })).toBeNull(); // bare digits belong to punup
    expect(jumpIndex({ ...k, metaKey: true, code: 'Digit1' })).toBeNull(); // Mod+Alt+digit is the tracker's
  });
});

describe('summaries', () => {
  test('blend and stations', () => {
    expect(blendSummary(true, 53)).toBe('evolving · 53 genres');
    expect(blendSummary(false, 1)).toBe('off · 1 genre');
    expect(stationsSummary(16, 'ozo live', false)).toBe('16 stations · ozo live on air');
    expect(stationsSummary(16, null, true)).toBe('16 stations · its own mix · auto blend');
  });
  test('sound: the arps are off by default', () => {
    expect(soundSummary(defaultSound())).toBe('4 of 5 layers · lead auto · arps off');
    const s = mergeSound(defaultSound(), { lead: 'ziriz-bell', leadBlocked: ['wawaw-brass'], layers: { arps: { on: true } } });
    expect(soundSummary(s, (id) => id.toUpperCase())).toBe('5 of 5 layers · lead ZIRIZ-BELL · 1 blocked');
  });
  test('murum', () => {
    expect(murumSummary(defaultSound().murum)).toBe('off');
    expect(murumSummary({ ...defaultSound().murum, on: true, scene: 'Campfire', level: 0.35 })).toBe('on · Campfire · 35%');
  });
});

describe('genre filter', () => {
  const fams = [{ name: 'Bass', ids: ['dnb', 'jungle', 'dubstep'] }, { name: 'Ambient', ids: ['drone', 'lofi'] }];
  const name = (id: string) => ({ dnb: 'Drum & bass', jungle: 'Jungle', dubstep: 'Dubstep', drone: 'Drone', lofi: 'Lo-fi beats' })[id] ?? id;
  test('empty keeps all', () => expect(genreCount(filterGenres(fams, '  ', name))).toBe(5));
  test('by name, any case', () => expect(filterGenres(fams, 'DRUM', name)).toEqual([{ name: 'Bass', ids: ['dnb'] }]));
  test('a family name keeps the family', () => expect(filterGenres(fams, 'ambient', name)).toEqual([{ name: 'Ambient', ids: ['drone', 'lofi'] }]));
  test('every word must match', () => expect(filterGenres(fams, 'lo beats', name)).toEqual([{ name: 'Ambient', ids: ['lofi'] }]));
  test('nothing found', () => expect(filterGenres(fams, 'polka', name)).toEqual([]));
});

describe('picture preview', () => {
  test('only picks that differ wait for Apply', () => {
    expect(pendingPicks({ theme: 'E', look: '' }, { theme: 'D', look: null })).toEqual({ theme: 'E' });
    expect(pendingPicks({ theme: 'D' }, { theme: 'D' })).toEqual({});
  });
  test('the line names each pick', () => {
    expect(previewLine({ theme: 'E', look: 'x' }, (k, v) => (k === 'theme' ? `${v} · TV` : v))).toBe('Previewing Theme E · TV, Look x');
    expect(previewLine({}, () => '')).toBe('');
  });
  test('breakout address', () => expect(cockpitUrl({ pathname: '/command.html', search: '' })).toBe('/command.html#/command/streams/cockpit'));
  test('monitor addresses', () => {
    const loc = { pathname: '/command.html', search: '' };
    expect(monitorUrl(loc)).toBe('/command.html#/command/streams/monitor');
    expect(monitorUrl(loc, 'live')).toBe('/command.html#/command/streams/monitor/live');
    expect(monitorUrl(loc, 'platforms')).toBe('/command.html#/command/streams/monitor/platforms');
    expect(monitorKind('/streams/monitor')).toBeNull();
    expect(monitorKind('/streams/monitor/live')).toBe('live');
    expect(monitorKind('/streams/monitor/platforms/')).toBe('platforms');
  });
});
