// baton status lines and the live heartbeat: the parser, the Agents rows (stale after 2 h, sub-sessions nested), the
// in-memory store, the rate limit and POST /api/baton/heartbeat's guards (this Mac or the tailnet, never Funnel or a page
// on another site, 300 bytes, one line). A fake gh; nothing reaches GitHub.
import { beforeEach, describe, expect, test } from 'bun:test';
import * as b from './index';
import { makeRoutes, heartbeatSender } from './routes';
import { agentRows, beatsFor, clearBeats, parseStatus, rateLimiter, rememberBeat, statusLines, type AgentIssue } from './status';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();

beforeEach(() => { clearBeats(); b.resetCache(); });

describe('the status line', () => {
  test('the shapes in context/reporting.md', () => {
    expect(parseStatus('status: working · 2/5 · writing the Playwright smoke test for the gallery · local(qwen3-coder 30b) · host:pc')).toMatchObject({ state: 'working', step: 2, steps: 5, line: 'writing the Playwright smoke test for the gallery', kind: 'local', model: 'qwen3-coder 30b', host: 'host:pc', sub: false });
    expect(parseStatus('status: blocked · 3/5 · the build needs a token the owner hasn\'t made · copilot(included model) · host:mini')!.state).toBe('blocked');
    expect(parseStatus('sub: status: done · step 5/5 · CI green · claude(sub-session) · host:any')).toMatchObject({ sub: true, state: 'done', step: 5 });
    expect(parseStatus('`status: waiting | 1/2 | asked the owner | grok(grok 4) | host:any`')!.state).toBe('waiting');
    for (const bad of ['status: sleeping · 1/2 · x · claude(a) · host:any', 'status: working · x · claude(a) · host:any', 'claimed by claude', 'status: working · 1/2 · x · claude(a) · mini']) expect(parseStatus(bad)).toBeNull();
  });
  test('a comment can carry a main line and sub lines', () => {
    const ls = statusLines('claimed by claude\n\nstatus: working · 1/3 · splitting the job · claude(opus) · host:any\nsub: status: working · 1/2 · gallery tests · local(qwen3 8b) · host:pc', iso(5));
    expect(ls.map((l) => l.sub)).toEqual([false, true]);
  });
});

const issue = (o: Partial<AgentIssue> & { number: number }): AgentIssue => ({ title: `job ${o.number}`, url: `https://github.com/viviv-io/baton/issues/${o.number}`, state: 'claimed', hosts: ['any'], agents: ['claude'], lastActivity: iso(10), statuses: [], ...o });
const line = (minAgo: number, text: string) => parseStatus(text, iso(minAgo))!;

describe('the Agents rows', () => {
  test('one row per claimed job: newest line, age, stale after 2 h; a claim with no status ages from its last activity', () => {
    const rows = agentRows([
      issue({ number: 1, statuses: [line(200, 'status: working · 1/4 · old · claude(opus) · host:any'), line(30, 'status: working · 2/4 · newer · claude(opus) · host:any')] }),
      issue({ number: 2, statuses: [line(150, 'status: working · 1/2 · quiet too long · local(qwen3 8b) · host:pc')] }),
      issue({ number: 3, lastActivity: iso(10) }),
      issue({ number: 4, state: 'open', statuses: [line(5, 'status: working · 1/1 · not claimed · claude(x) · host:any')] }),
      issue({ number: 5, state: 'blocked', statuses: [line(5, 'status: blocked · 2/3 · needs a token · copilot(m) · host:mini')] }),
      issue({ number: 6, statuses: [line(300, 'status: done · 3/3 · finished · claude(x) · host:any')] }),
    ], NOW);
    const by = new Map(rows.map((r) => [r.number, r]));
    expect([...by.keys()].sort()).toEqual([1, 2, 3, 5, 6]);
    expect(by.get(1)).toMatchObject({ line: 'newer', step: 2, ageMin: 30, stale: false, source: 'comment' });
    expect(by.get(2)).toMatchObject({ stale: true, host: 'host:pc', kind: 'local', model: 'qwen3 8b' });
    expect(by.get(3)).toMatchObject({ status: null, source: 'claim', stale: false, kind: 'claude' });
    expect(by.get(5)!.status).toBe('blocked');
    expect(by.get(6)!.stale).toBe(false); // done is never stale
    expect(rows.at(-1)!.number).toBe(2); // stale rows last
  });
  test('sub-sessions nest under their coordinator, newest per kind(model), old rounds dropped', () => {
    const [r] = agentRows([issue({ number: 7, statuses: [
      line(400, 'sub: status: working · 1/2 · an old round · local(qwen3 8b) · host:pc'),
      line(20, 'status: waiting · 2/4 · waiting on two sub-sessions · claude(opus) · host:any'),
      line(19, 'sub: status: working · 1/3 · drafting tests · local(qwen3-coder 30b) · host:pc'),
      line(18, 'sub: status: working · 1/2 · reading the gallery · copilot(m) · host:mini'),
      line(3, 'sub: status: working · 2/3 · tests drafted · local(qwen3-coder 30b) · host:pc'),
    ] })], NOW);
    expect(r!.subs.map((s) => `${s.kind}(${s.model}) ${s.line}`)).toEqual(['local(qwen3-coder 30b) tests drafted', 'copilot(m) reading the gallery']);
  });
  test('a heartbeat newer than the comments wins, and its subs merge in', () => {
    rememberBeat(8, parseStatus('status: working · 3/4 · live from the poller · local(qwen3 8b) · host:pc', iso(1), 'heartbeat')!);
    rememberBeat(8, parseStatus('sub: status: working · 1/1 · a sub · local(phi4) · host:pc', iso(1), 'heartbeat')!);
    const [r] = agentRows([issue({ number: 8, statuses: [line(40, 'status: working · 2/4 · from GitHub · local(qwen3 8b) · host:pc')] })], NOW);
    expect(r).toMatchObject({ line: 'live from the poller', source: 'heartbeat', step: 3 });
    expect(r!.subs[0]!.source).toBe('heartbeat');
    // an older heartbeat loses to a newer comment
    clearBeats();
    rememberBeat(8, parseStatus('status: working · 1/4 · old beat · local(qwen3 8b) · host:pc', iso(90), 'heartbeat')!);
    expect(agentRows([issue({ number: 8, statuses: [line(40, 'status: working · 2/4 · from GitHub · local(qwen3 8b) · host:pc')] })], NOW)[0]!.line).toBe('from GitHub');
  });
  test('the rate limit is per sender', () => {
    const ok = rateLimiter(2, 60_000);
    expect([ok('a', NOW), ok('a', NOW + 1), ok('a', NOW + 2), ok('b', NOW + 2), ok('a', NOW + 61_000)]).toEqual([true, true, false, true, true]);
  });
});

describe('POST /api/baton/heartbeat', () => {
  const TAIL = 'mac.example-tailnet.ts.net';
  const ctx = (o: { ip?: string; host?: string; headers?: Record<string, string>; body?: string; path?: string; method?: string } = {}) => {
    const url = new URL(`http://${o.host ?? '127.0.0.1:47137'}${o.path ?? '/api/baton/heartbeat?issue=11'}`);
    const req = new Request(url, { method: o.method ?? 'POST', headers: { 'Content-Type': 'text/plain', ...(o.headers ?? {}) }, ...(o.body !== undefined ? { body: o.body } : {}) });
    return { req, url, p: url.pathname, q: url.searchParams, m: o.method ?? 'POST', ip: o.ip ?? '127.0.0.1' };
  };
  const LINE = 'status: working · 2/5 · writing the poller · claude(opus 5.5) · host:any';
  test('who may send: this Mac, tailscale serve on the tailnet name, a tailnet peer; never Funnel, another Host or another site', () => {
    expect(heartbeatSender(ctx(), TAIL)).toBe('this-mac');
    expect(heartbeatSender(ctx({ host: TAIL, headers: { 'Tailscale-User-Login': 'owner@example.com', 'X-Forwarded-For': '100.101.1.2' } }), TAIL)).toBe('tailnet:owner@example.com:100.101.1.2');
    expect(heartbeatSender(ctx({ ip: '100.101.1.2', host: '100.64.0.1:47137' }), TAIL)).toBe('tailnet:100.101.1.2');
    expect(heartbeatSender(ctx({ host: TAIL, headers: { 'Tailscale-Funnel-Request': '?1' } }), TAIL)).toBeNull();
    expect(heartbeatSender(ctx({ host: 'evil.example' }), TAIL)).toBeNull();
    expect(heartbeatSender(ctx({ headers: { Origin: 'https://evil.example' } }), TAIL)).toBeNull();
    expect(heartbeatSender(ctx({ ip: '203.0.113.9', host: TAIL }), TAIL)).toBeNull();
    expect(heartbeatSender(ctx({ headers: { 'Tailscale-User-Login': 'x' } }), TAIL)).toBeNull(); // a proxied request claiming a loopback Host
  });
  test('kept in memory per issue, shown in the Agents rows, never sent to GitHub', async () => {
    const calls: string[][] = [];
    const gh: b.Gh = async (args) => { calls.push(args); return args[0] === 'issue' && args[1] === 'list' ? { code: 0, out: JSON.stringify([{ number: 11, title: 'Agent reporting', state: 'OPEN', url: 'https://github.com/viviv-io/baton/issues/11', labels: [{ name: 'claimed' }, { name: 'agent:claude' }], comments: [], createdAt: iso(60), updatedAt: iso(60) }]), err: '' } : { code: 0, out: '[]', err: '' }; };
    const routes = makeRoutes({ baton: { gh, now: () => NOW }, owner: () => true, sender: (c) => heartbeatSender(c, TAIL), now: () => NOW });
    const r = await routes(ctx({ body: LINE }));
    expect(r!.status).toBe(202);
    expect(beatsFor(11)!.main!.line).toBe('writing the poller');
    const writes = calls.filter((a) => a[0] === 'issue' && a[1] !== 'list' && a[1] !== 'view');
    expect(writes).toEqual([]);
    const v = await (await routes(ctx({ method: 'GET', path: '/api/baton' })))!.json();
    expect(v.agents[0]).toMatchObject({ number: 11, source: 'heartbeat', line: 'writing the poller' });
    // a leading #N works too; an unknown issue is refused once the board has been read
    expect((await routes(ctx({ path: '/api/baton/heartbeat', body: `#11 ${LINE}` })))!.status).toBe(202);
    expect((await routes(ctx({ path: '/api/baton/heartbeat?issue=99', body: LINE })))!.status).toBe(404);
  });
  test('refused: not a status line, two lines, over 300 bytes, no issue, personal data, Funnel, too many', async () => {
    const routes = makeRoutes({ baton: { gh: async () => ({ code: 1, out: '', err: 'offline' }) }, owner: () => true, sender: (c) => heartbeatSender(c, TAIL), limit: rateLimiter(3, 60_000), now: () => NOW });
    expect((await routes(ctx({ body: 'hello' })))!.status).toBe(400);
    expect((await routes(ctx({ body: `${LINE}\n${LINE}` })))!.status).toBe(400);
    expect((await routes(ctx({ body: LINE.replace('writing the poller', 'x'.repeat(300)) })))!.status).toBe(413);
    expect((await routes(ctx({ host: TAIL, headers: { 'Tailscale-Funnel-Request': '?1' }, body: LINE })))!.status).toBe(403);
    const r2 = makeRoutes({ baton: {}, owner: () => true, sender: () => 's', now: () => NOW });
    expect((await r2(ctx({ path: '/api/baton/heartbeat', body: LINE })))!.status).toBe(400);
    expect((await r2(ctx({ body: LINE.replace('writing the poller', 'see /Users' + '/someone/x') })))!.status).toBe(400);
    expect((await r2(ctx({ method: 'GET' })))!.status).toBe(405);
    const r3 = makeRoutes({ baton: {}, owner: () => true, sender: () => 's', limit: rateLimiter(1, 60_000), now: () => NOW });
    expect((await r3(ctx({ body: LINE })))!.status).toBe(202);
    expect((await r3(ctx({ body: LINE })))!.status).toBe(429);
    expect(beatsFor(11)!.main!.state).toBe('working');
  });
});

describe('the sky: done hand-offs from the last day', () => {
  test('only done, only the last 24 h', async () => {
    const gh: b.Gh = async (args) => {
      const a = args.join(' ');
      if (a.startsWith('issue list')) return { code: 0, out: JSON.stringify([{ number: 2, title: 't', state: 'OPEN', url: 'u', labels: [], createdAt: iso(3000), updatedAt: iso(60), comments: [
        { createdAt: iso(60), body: '## Hand-off\n**State:** done\n**What changed:** shipped it' },
        { createdAt: iso(2000), body: '## Hand-off\n**State:** done\n**What changed:** older' },
        { createdAt: iso(30), body: '## Hand-off\n**State:** partial\n**What changed:** half' },
      ] }]), err: '' };
      return { code: 0, out: '[]', err: '' };
    };
    await b.overview({ gh, now: () => NOW });
    expect(b.doneForSky(NOW, false).map((h) => h.summary)).toEqual(['shipped it']);
    const { batonDoneSource } = await import('../station/attention');
    expect(batonDoneSource(() => b.doneForSky(NOW, false))(NOW)[0]).toMatchObject({ source: 'baton-done', title: 'Done: Hand-off', weight: 1 });
  });
});

describe('starfield_baton carries the Agents rows', () => {
  test('agents with step, stale and subs', async () => {
    const { baton: mcpBaton } = await import('../starfield-mcp/core');
    const body = { data: 'live', at: iso(0), counts: {}, waiting: [], machines: [], handoffs: [], agents: [{ number: 11, title: 't', status: 'working', kind: 'claude', model: 'opus', host: 'host:any', step: 2, steps: 5, line: 'x', ageMin: 3, stale: false, subs: [{ kind: 'local', model: 'qwen3 8b', state: 'working', line: 'y', stale: true }] }] };
    const r = await mcpBaton({ paths: { health: '', waiting: '', designs: '', deploys: '' }, now: () => NOW, tcp: async () => false, exec: async () => ({ code: 1, out: '' }), fetch: async () => ({ status: 200, json: async () => body }) }) as unknown as { agents: unknown[] };
    expect(r.agents).toEqual([{ issue: 11, title: 't', status: 'working', agent: 'claude(opus)', host: 'host:any', step: '2/5', line: 'x', minutesAgo: 3, stale: false, subs: ['local(qwen3 8b): working · y (stale)'] }]);
  });
});
