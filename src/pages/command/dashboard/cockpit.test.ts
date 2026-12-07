import { describe, expect, test } from 'bun:test';
import { DEFAULT_COCKPIT, liveNowOf, parseCockpit, popsOf, SHOWN } from './cockpit';

const site = (o: Record<string, unknown>) => ({ id: 'ozo-fm', live: null, health: { state: 'up', code: 200 }, gate: { pin: 'on', owner: 'on' }, pipeline: null, repo: { behind: 0 }, ...o });
const sites = (list: unknown[]) => ({ sites: list, history: {} }) as never;

describe('popsOf', () => {
  test('nothing read: every pop says so and shows no number', () => {
    const p = popsOf({});
    for (const id of Object.keys(p) as (keyof typeof p)[]) { expect(p[id].count).toBeNull(); expect(p[id].lines).toEqual(['Could not read this yet.']); }
  });
  test('attention and deploys come from the sites; long lists fold after three', () => {
    const p = popsOf({ sites: sites([
      site({ id: 'a', health: { state: 'down', code: 502 }, repo: { behind: 3 } }),
      site({ id: 'b', repo: { behind: 74 }, pipeline: { error: 'x', awaiting: [{ commit: 'c', smoke: 'pass', superseded: false }] } }),
      site({ id: 'c', repo: { behind: 1 } }), site({ id: 'd', repo: { behind: 2 } }),
    ]) });
    expect(p.attention.tone).toBe('bad');
    expect(p.deploys.count).toBe(4);
    expect(p.deploys.lines.length).toBe(SHOWN);
    expect(p.deploys.more.length).toBe(1);
    expect(p.deploys.lines.join()).toContain('b: a build waits for your yes');
    expect(p.health.tone).toBe('bad');
  });
  test('voice queue counts only what is left for triage', () => {
    const p = popsOf({ voice: { data: 'ok', total: 9, heard: 2, triage: 1, left: 3 } });
    expect(p.voice.count).toBe(3); expect(p.voice.lines[0]).toBe('3 left for triage');
    expect(popsOf({ voice: { data: 'missing', total: 0, heard: 0, triage: 0, left: 0 } }).voice.count).toBeNull();
  });
});

describe('the cockpit order', () => {
  test('stored order is kept; unknown ids and repeats are dropped; nothing stored is the default', () => {
    expect(parseCockpit(null)).toEqual([...DEFAULT_COCKPIT]);
    expect(parseCockpit('not json')).toEqual([...DEFAULT_COCKPIT]);
    expect(parseCockpit('["agents","nope","agents","voice"]')).toEqual(['agents', 'voice']);
    expect(parseCockpit('[]')).toEqual([]);
  });
});

describe('Live Now', () => {
  const st = (state: string, dest: unknown[], radio = false) => ({ state, destinations: dest, radio: { on: radio, dir: null } }) as never;
  test('nothing known, nothing claimed', () => { expect(liveNowOf(null)).toEqual([]); });
  test('a live station marks its Twitch and YouTube destinations on air; an off one marks none', () => {
    const dest = [{ id: 'twitch', target: 'twitch.tv/x', state: 'ok' }, { id: 'youtube', target: 'youtube.com/y', state: 'idle' }, { id: 'file', target: 'f', state: 'ok' }];
    expect(liveNowOf(st('live', dest)).map((a) => [a.id, a.onAir])).toEqual([['Twitch', true], ['YouTube', false]]);
    expect(liveNowOf(st('off', dest)).every((a) => !a.onAir)).toBe(true);
  });
});
