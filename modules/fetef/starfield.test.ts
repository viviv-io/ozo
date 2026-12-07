// fetef in starfield: the index holds the places and actions with natural words, never the PIN, and no gated action
// does more than open its page (or the PIN reset's confirm).
import { describe, expect, test } from 'bun:test';
import { find, SCOPES } from './core';
import { STATION_ENTRIES, jobEntries, passEntries, stationEntries, stationLinks } from './starfield';
import { intents, runStationAction, type Deps } from './stationRun';

const links = stationLinks({ protocol: 'http:', hostname: '127.0.0.1' });
const index = [...stationEntries(links), ...jobEntries([{ number: 7, title: 'Pick a logo', question: 'Which one?' }]), ...passEntries([{ pass: 'p1', title: 'Pops panel', url: 'http://127.0.0.1:4377/p/p1/', blocking: null, since: '2026-12-07' }])];
const titles = (q: string) => find(index, q).map((f) => f.entry.title);
const rec = (): Deps & { went: string[]; opened: string[] } => { const went: string[] = [], opened: string[] = []; return { went, opened, navigate: (r) => { went.push(r); }, open: (u) => { opened.push(u); }, links }; };

describe('starfield index', () => {
  test('typing "pin" offers Site PIN: show and copy, and Reset site PIN', () => {
    const t = titles('pin');
    expect(t).toContain('Site PIN: show');
    expect(t).toContain('Site PIN: copy');
    expect(t).toContain('Reset site PIN');
  });
  test.each([['cloudflare', 'Cloudflare'], ['deploys waiting', 'Deploys waiting'], ['design queue', 'Design queue'], ['baton', 'baton'], ['voice queue', 'Voice Queue'], ['agents', 'Agent Feed'], ['streams', 'Streams'], ['setup', 'Setup'], ['docs', 'Docs']])('"%s" finds %s', (q, want) => {
    expect(titles(q)).toContain(want);
  });
  test('fuzzy: letters in order still find a place', () => { expect(titles('cldflr')).toContain('Cloudflare'); });
  test('results are grouped Places, Actions, Passes, Jobs', () => {
    const sections = new Set(find(index, 'a').map((f) => f.section));
    for (const s of ['Places', 'Actions', 'Passes', 'Jobs']) expect(SCOPES.some((x) => x.label === s)).toBe(true);
    expect([...sections].some((s) => ['Places', 'Actions', 'Passes', 'Jobs', 'Top hit'].includes(s))).toBe(true);
  });
  test('recent and most-used come first in the empty view', () => {
    const uses = { 'place:baton': { n: 3, t: 5, ts: [5] }, 'action:pin-show': { n: 1, t: 9, ts: [9] } };
    const r = find(index, '', { uses });
    expect(r.map((f) => f.entry.id).slice(0, 2)).toEqual(['action:pin-show', 'place:baton']);
    expect(r[0]!.section).toBe('Recent');
  });
  test('no entry carries a PIN-shaped value or any secret', () => {
    for (const e of index.filter((x) => x.id.includes('pin'))) {
      expect(`${e.title} ${e.sub} ${e.words}`).not.toMatch(/\b\d{4}\b/);
      expect(e.url ?? '').not.toMatch(/pin=|token|key/i);
    }
  });
});

describe('what picking does', () => {
  test('Site PIN show and copy leave an intent and open the PIN page; the value is never passed', () => {
    for (const [id, want] of [['pin-show', 'show'], ['pin-copy', 'copy']] as const) {
      const d = rec();
      expect(runStationAction(id, d)).toBe(true);
      expect(d.went).toEqual(['/command/pin']);
      expect(intents.takePin()).toBe(want);
      expect(intents.takePin()).toBeNull(); // acted on once
    }
  });
  test('Reset site PIN only asks the card to open its confirm', () => {
    const d = rec();
    runStationAction('pin-reset', d);
    expect(d.went).toEqual(['/command/pin']);
    expect(intents.takePin()).toBe('reset');
  });
  test('every gated action only opens its page: no request, no intent but the PIN confirm', () => {
    const gated = STATION_ENTRIES.filter((e) => e.gated);
    expect(gated.map((e) => e.id).sort()).toEqual(['action:approve', 'action:delete-preview', 'action:deploy', 'action:domain', 'action:pin-reset', 'action:rollback']);
    for (const e of gated) {
      const d = rec();
      runStationAction(e.id.slice('action:'.length), d);
      expect(d.went.length + d.opened.length).toBe(1);
      expect(d.went[0] ?? '').toMatch(/^\/command\/(sites|cloudflare|pin)$/);
      expect(intents.takePin()).toBe(e.id === 'action:pin-reset' ? 'reset' : null);
    }
  });
  test('the design queue and docs open links; nothing else posts', () => {
    const d = rec();
    runStationAction('design-queue', d); runStationAction('docs', d);
    expect(d.opened).toEqual(['http://127.0.0.1:4377/', 'http://127.0.0.1:1112/']);
  });
  test('the runner holds no network call at all', async () => {
    const src = await Bun.file(new URL('./stationRun.ts', import.meta.url)).text();
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|\bpost\(/);
  });
});
