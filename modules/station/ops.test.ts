import { expect, test } from 'bun:test';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentLive, costOf, fileSpark, ops, sessionLive } from './ops';

test('agent status is live: a hand-kept "running" from hours ago reads quiet', () => {
  expect(agentLive('running', 30)).toBe('working');
  expect(agentLive('running', 3600)).toBe('idle');
  expect(agentLive('running', 11 * 3600)).toBe('quiet');
  expect(agentLive('done: built', 5)).toBe('done');
  expect(agentLive('ready', null)).toBe('ready');
  expect(sessionLive(60)).toBe('active'); expect(sessionLive(600)).toBe('idle'); expect(sessionLive(4000)).toBe('ended');
});

test('ops: Quark down → missing with why; models still asked', async () => {
  const r = await ops({ get: async (u) => { if (u.includes('8757')) throw new Error('x'); return { models: [{ name: 'qwen3:8b' }] }; }, nova: 'https://nova.tail0.ts.net:11434' });
  expect(r.data).toBe('missing');
  expect((r as { why: string }).why).toContain('8757');
  expect(r.models.nova.models[0]!.name).toBe('qwen3:8b');
});

test('ops: agents sorted by live state, sessions by last write, spend totalled', async () => {
  const now = 2_000_000_000_000;
  const state = {
    agents: [{ name: 'Old', status: 'running', active: 40000 }, { name: 'Busy', status: 'running', active: 20 }, { name: 'Done', status: 'done', active: 5 }],
    usage: { totals: { out: 1 }, rows: [{ name: 'A', last: now / 1000 - 4000 }, { name: 'B', last: now / 1000 - 30 }] },
    spend: [{ usd: 0.25 }, { usd: 1.75 }], manifest: [{ name: 't', access: 'read', about: 'x', runs_on: 'script' }], mcp: [], songs: [],
  };
  const r = await ops({ now, get: async (u) => (u.includes('8757') ? state : { models: [] }) });
  if (r.data !== 'live' || !r.agents || !r.sessions || !r.spend || !r.tools) throw new Error('not live');
  expect(r.agents.map((a) => [a.name, a.live])).toEqual([['Busy', 'working'], ['Old', 'quiet'], ['Done', 'done']]);
  expect(r.sessions.map((s) => [s.name, s.live])).toEqual([['B', 'active'], ['A', 'ended']]);
  expect(r.spend.candleUsd).toBe(2);
  expect(r.tools[0]!.runsOn).toBe('script');
});

test('cost chips: plan, credits, local', () => {
  expect(costOf({ kind: 'paid', via: 'Claude Code subagent', model: 'Claude Opus 5.5' })).toBe('Paid');
  expect(costOf({ kind: 'paid', via: 'Candle, Console credits', model: 'Claude Opus 5.5 (batch)' })).toBe('Credits');
  expect(costOf({ kind: 'local', model: 'qwen3:8b' })).toBe('Local');
});

test('file spark: changes per 10 minutes, newest last', () => {
  const d = mkdtempSync(join(tmpdir(), 'spark-'));
  const now = Date.now();
  writeFileSync(join(d, 'a.ts'), 'x'); writeFileSync(join(d, 'b.ts'), 'x');
  utimesSync(join(d, 'b.ts'), (now - 25 * 60_000) / 1000, (now - 25 * 60_000) / 1000);
  const s = fileSpark(d, ['.'], now);
  expect(s.length).toBe(12); expect(s[11]).toBe(1); expect(s[9]).toBe(1);
});
