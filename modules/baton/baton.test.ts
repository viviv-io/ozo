// baton in starfield: a fake `gh` (no network). Parsing of issues, comments and hand-offs, grouping by state and machine,
// the filters, and the two guarded changes (re-label, comment) with their checks.
import { beforeEach, describe, expect, test } from 'bun:test';
import * as b from './index';
import { makeRoutes } from './routes';
import { baton as mcpBaton, TOOLS as MCP_TOOLS, type Deps as McpDeps } from '../starfield-mcp/core';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const lab = (...n: string[]) => n.map((name) => ({ name }));
const ISSUES: b.RawIssue[] = [
  { number: 9, title: 'Native Windows builds', body: 'Brief: briefs/native-windows.md. Tauri first.', state: 'OPEN', url: 'https://github.com/viviv-io/baton/issues/9', labels: lab('open', 'agent:copilot', 'agent:local', 'repo:project-repo', 'host:pc'), comments: [], createdAt: '2026-12-07T06:44:41Z', updatedAt: '2026-12-07T06:44:41Z' },
  { number: 8, title: 'Native Mac builds on the mini', body: 'Brief: briefs/native-builds-mini.md.', state: 'OPEN', url: 'https://github.com/viviv-io/baton/issues/8', labels: lab('claimed', 'agent:copilot', 'repo:project-repo', 'host:mini'), comments: [{ author: { login: 'viviv-io' }, body: 'claimed by copilot, starting 07:00Z', createdAt: '2026-12-07T07:00:00Z' }], createdAt: '2026-12-07T06:44:39Z', updatedAt: '2026-12-07T07:00:00Z' },
  { number: 7, title: 'Set up the Windows PC', body: 'Brief: briefs/pc-coordinator.md.', state: 'OPEN', url: 'https://github.com/viviv-io/baton/issues/7', labels: lab('waiting-on-owner', 'agent:copilot', 'host:pc'), comments: [{ author: { login: 'viviv-io' }, url: 'https://github.com/viviv-io/baton/issues/7#issuecomment-1', createdAt: '2026-12-07T06:36:27Z', body: '## PC coordinator setup hand-off\n\n**State:** blocked / waiting on owner\n\n**Model inventory:**\n- Runtime: Ollama\n\n**Needs the owner:** create this PC\'s own fine-grained token for baton.\n\nNo poller was changed.' }], createdAt: '2026-12-07T06:26:13Z', updatedAt: '2026-12-07T06:36:27Z' },
  { number: 6, title: 'Outside read of baton', body: 'Brief: briefs/missing-brief.md.', state: 'OPEN', url: 'https://github.com/viviv-io/baton/issues/6', labels: lab('blocked', 'agent:grok'), comments: [], createdAt: '2026-12-06T06:00:00Z', updatedAt: '2026-12-06T06:00:00Z' },
  { number: 1, title: 'Mute by default', body: 'Do: keep agents quiet.', state: 'CLOSED', url: 'https://github.com/viviv-io/baton/issues/1', labels: lab('open', 'agent:claude', 'repo:project-repo'), comments: [], createdAt: '2026-12-05T06:00:00Z', updatedAt: '2026-12-05T08:00:00Z' },
];
const HANDOFF = '# Native Mac builds\n\n- *State*: partial\n- *What changed*: built starfield Debug on the mini (abc1234)\n- *Checked*: logic tests pass\n- *Left*: Release build\n';

interface Call { args: string[]; stdin?: string }
function fakeGh(o: { issues?: b.RawIssue[]; fail?: string; view?: b.RawIssue; refuse?: string } = {}) {
  const calls: Call[] = [];
  const gh: b.Gh = async (args, stdin) => {
    calls.push({ args, stdin });
    const a = args.join(' ');
    if (o.fail && a.startsWith(o.fail)) return { code: 1, out: '', err: 'HTTP 401: Bad credentials ghp' + '_abcdefghijklmnop1234 (https://api.github.com/x?token=zzz)' };
    if (o.refuse && a.startsWith(o.refuse)) return { code: 1, out: '', err: 'could not add label' };
    if (a.startsWith('issue list')) return { code: 0, out: JSON.stringify(o.issues ?? ISSUES), err: '' };
    if (a.includes('contents/briefs')) return { code: 0, out: JSON.stringify(['native-windows.md', 'native-builds-mini.md', 'pc-coordinator.md'].map((name) => ({ name, type: 'file', path: `briefs/${name}`, download_url: 'https://raw.githubusercontent.com/x?token=SECRET' }))), err: '' };
    if (a.includes('/commits?path=')) return { code: 0, out: '2026-12-07T09:00:00Z\n', err: '' };
    if (a.includes('contents/handoffs/')) return { code: 0, out: HANDOFF, err: '' };
    if (a.includes('contents/handoffs')) return { code: 0, out: JSON.stringify([{ name: '.gitkeep', type: 'file', path: 'handoffs/.gitkeep' }, { name: '2026-12-07-native-builds-mini.md', type: 'file', path: 'handoffs/2026-12-07-native-builds-mini.md', download_url: 'https://raw.githubusercontent.com/x?token=SECRET' }]), err: '' };
    if (a.startsWith('issue view')) return { code: 0, out: JSON.stringify(o.view ?? ISSUES[2]), err: '' };
    if (a.startsWith('issue edit') || a.startsWith('issue close') || a.startsWith('issue reopen') || a.startsWith('issue comment')) return { code: 0, out: '', err: '' };
    return { code: 1, out: '', err: `unexpected: ${a}` };
  };
  return { gh, calls };
}

beforeEach(() => b.resetCache());

describe('parsing', () => {
  test('state comes from the strongest label; closed is done', () => {
    expect(b.stateOf(['open'], false)).toBe('open');
    expect(b.stateOf(['open', 'claimed'], false)).toBe('claimed');
    expect(b.stateOf(['claimed', 'blocked'], false)).toBe('blocked');
    expect(b.stateOf(['blocked', 'waiting-on-owner'], false)).toBe('waiting');
    expect(b.stateOf(['open'], true)).toBe('done');
    expect(b.stateOf([], false)).toBe('open');
  });
  test('an issue: agents, hosts (none means any), repos, brief link only when the brief exists, last activity', () => {
    const briefs = new Set(['native-windows.md']);
    const nine = b.parseIssue(ISSUES[0]!, 'viviv-io/baton', briefs);
    expect(nine.agents).toEqual(['copilot', 'local']);
    expect(nine.hosts).toEqual(['pc']);
    expect(nine.repos).toEqual(['project-repo']);
    expect(nine.brief).toEqual({ name: 'native-windows.md', url: 'https://github.com/viviv-io/baton/blob/main/briefs/native-windows.md' });
    const six = b.parseIssue(ISSUES[3]!, 'viviv-io/baton', briefs);
    expect(six.brief).toBeNull();
    expect(six.hosts).toEqual(['any']);
    const eight = b.parseIssue(ISSUES[1]!);
    expect(eight.lastActivity).toBe('2026-12-07T07:00:00Z');
    expect(eight.lastComment?.text).toBe('claimed by copilot, starting 07:00Z');
    expect(eight.question).toBeNull();
  });
  test('a waiting issue carries the question from its latest comment, the Needs the owner part first', () => {
    const seven = b.parseIssue(ISSUES[2]!);
    expect(seven.state).toBe('waiting');
    expect(seven.question).toBe("create this PC's own fine-grained token for baton.");
    expect(b.questionOf('Which colour for the overlay?\n\nMore detail.')).toBe('Which colour for the overlay?');
  });
  test('hand-off state in each written shape, and a one-line summary', () => {
    expect(b.handoffState('- *State*: done')).toBe('done');
    expect(b.handoffState('**State:** blocked / waiting on owner')).toBe('blocked');
    expect(b.handoffState('State: Partial')).toBe('partial');
    expect(b.handoffState('no state here')).toBeNull();
    expect(b.handoffSummary(HANDOFF.replace(/^#.*$/m, ''))).toBe('built starfield Debug on the mini (abc1234)');
    expect(b.handoffName('2026-12-07-native-builds-mini.md')).toEqual({ date: '2026-12-07', slug: 'native-builds-mini' });
    expect(b.isHandoffComment(ISSUES[2]!.comments![0]!.body!)).toBe(true);
    expect(b.isHandoffComment('claimed by copilot')).toBe(false);
  });
  test('plain text drops markdown', () => {
    expect(b.plain('**Bold** and `code` and [a link](https://x.y)')).toBe('Bold and code and a link');
  });
  test('gh errors lose anything token-shaped and URL queries', () => {
    const t = b.ghError({ code: 1, out: '', err: 'HTTP 401 ghp' + '_abcdefghijklmnop1234 at https://api.github.com/x?token=zzz' });
    expect(t).not.toContain('ghp_');
    expect(t).not.toContain('zzz');
  });
});

describe('the overview', () => {
  test('groups, counts, waiting, machines, hand-offs from files and comments, no raw URLs', async () => {
    const { gh } = fakeGh();
    const v = await b.overview({ gh, now: () => NOW });
    expect(v.data).toBe('live');
    expect(v.counts).toEqual({ open: 1, claimed: 1, blocked: 1, waiting: 1, done: 1 });
    expect(v.waiting.map((i) => i.number)).toEqual([7]);
    const g = b.groupByState(v.issues);
    expect(g.done.map((i) => i.number)).toEqual([1]);
    expect(v.handoffs.map((h) => h.source)).toEqual(['file', 'comment']);
    const file = v.handoffs[0]!;
    expect(file).toMatchObject({ state: 'partial', issue: 8, hosts: ['mini'], url: 'https://github.com/viviv-io/baton/blob/main/handoffs/2026-12-07-native-builds-mini.md' });
    expect(v.handoffs[1]).toMatchObject({ state: 'blocked', issue: 7, hosts: ['pc'] });
    const mini = v.machines.find((m) => m.host === 'mini')!;
    expect(mini.claimed.map((c) => c.number)).toEqual([8]);
    expect(mini.quietHours).toBeNull(); // 07:00 → 12:00 is 5 h, under the quiet line
    const pc = v.machines.find((m) => m.host === 'pc')!;
    expect(pc.open).toBe(1);
    expect(pc.quietHours).toBeNull(); // 5 h 15 min
    expect(v.machines.find((m) => m.host === 'any')!.quietHours).toBe(30); // #6 last moved a day and a quarter ago
    expect(v.facets.agents).toEqual(['claude', 'copilot', 'grok', 'local']);
    expect(JSON.stringify(v)).not.toContain('token=');
  });
  test('cached for 60 s; fresh skips it', async () => {
    const { gh, calls } = fakeGh();
    let t = NOW;
    await b.overview({ gh, now: () => t });
    const n = calls.length;
    t += 30_000; await b.overview({ gh, now: () => t });
    expect(calls.length).toBe(n);
    await b.overview({ gh, now: () => t }, true);
    expect(calls.length).toBe(n * 2);
    t += 61_000; await b.overview({ gh, now: () => t });
    expect(calls.length).toBe(n * 3);
  });
  test('gh failing is missing, with a clean why, and is not cached', async () => {
    const { gh } = fakeGh({ fail: 'issue list' });
    const v = await b.overview({ gh, now: () => NOW });
    expect(v.data).toBe('missing');
    expect(v.why).not.toContain('ghp_');
    expect(b.cached()).toBeNull();
  });
  test('a missing folder makes it partial', async () => {
    const { gh } = fakeGh({ fail: 'api repos/viviv-io/baton/contents/handoffs' });
    const v = await b.overview({ gh, now: () => NOW });
    expect(v.data).toBe('partial');
    expect(v.handoffs.map((h) => h.source)).toEqual(['comment']);
  });
  test('filters: agent, host, repo, every search word', () => {
    const issues = ISSUES.map((r) => b.parseIssue(r));
    expect(b.filterIssues(issues, { agent: 'copilot' }).map((i) => i.number)).toEqual([9, 8, 7]);
    expect(b.filterIssues(issues, { host: 'pc' }).map((i) => i.number)).toEqual([9, 7]);
    expect(b.filterIssues(issues, { host: 'any' }).map((i) => i.number)).toEqual([6, 1]);
    expect(b.filterIssues(issues, { repo: 'project-repo', q: 'native mac' }).map((i) => i.number)).toEqual([8]);
    expect(b.filterIssues(issues, { q: 'token' }).map((i) => i.number)).toEqual([7]);
  });
  test('the sky reads the last overview only', async () => {
    expect(b.waitingForSky(NOW, false)).toEqual([]);
    const { gh } = fakeGh();
    await b.overview({ gh, now: () => NOW });
    expect(b.waitingForSky(NOW, false).map((i) => i.number)).toEqual([7]);
  });
});

describe('re-label', () => {
  test('only open ↔ waiting, open/waiting → done, done → open', () => {
    expect(b.canMove('open', 'waiting')).toBe(true);
    expect(b.canMove('waiting', 'open')).toBe(true);
    expect(b.canMove('waiting', 'done')).toBe(true);
    expect(b.canMove('done', 'open')).toBe(true);
    expect(b.canMove('claimed', 'done')).toBe(false);
    expect(b.canMove('blocked', 'open')).toBe(false);
    expect(b.canMove('done', 'waiting')).toBe(false);
  });
  test('waiting → open swaps the labels after checking it is still waiting', async () => {
    const { gh, calls } = fakeGh();
    const r = await b.relabel({ gh }, { number: 7, from: 'waiting', to: 'open' });
    expect(r.done).toBe(true);
    const edit = calls.find((c) => c.args[0] === 'issue' && c.args[1] === 'edit')!;
    expect(edit.args).toEqual(['issue', 'edit', '7', '--repo', 'viviv-io/baton', '--add-label', 'open', '--remove-label', 'waiting-on-owner']);
    expect(calls.some((c) => c.args[1] === 'close')).toBe(false);
  });
  test('→ done labels and closes', async () => {
    const { gh, calls } = fakeGh();
    const r = await b.relabel({ gh }, { number: 7, from: 'waiting', to: 'done' });
    expect(r).toEqual({ done: true, message: '#7 is done and closed.' });
    expect(calls.find((c) => c.args[1] === 'close')!.args).toEqual(['issue', 'close', '7', '--repo', 'viviv-io/baton', '--reason', 'completed']);
  });
  test('done → open reopens', async () => {
    const { gh, calls } = fakeGh({ view: ISSUES[4] });
    const r = await b.relabel({ gh }, { number: 1, from: 'done', to: 'open' });
    expect(r.done).toBe(true);
    expect(calls.some((c) => c.args[1] === 'reopen')).toBe(true);
  });
  test('refused: moved since the page read it, a claimed job, bad input, gh refusing', async () => {
    const { gh, calls } = fakeGh();
    expect((await b.relabel({ gh }, { number: 7, from: 'open', to: 'waiting' })).message).toContain('is waiting-on-owner now');
    expect((await b.relabel({ gh }, { number: 8, from: 'claimed', to: 'done' })).done).toBe(false);
    expect((await b.relabel({ gh }, { number: '7; rm', from: 'waiting', to: 'open' })).done).toBe(false);
    expect((await b.relabel({ gh }, { number: 7, from: 'waiting', to: 'deleted' })).done).toBe(false);
    expect(calls.some((c) => c.args[1] === 'edit')).toBe(false);
    const r = fakeGh({ refuse: 'issue edit' });
    expect((await b.relabel({ gh: r.gh }, { number: 7, from: 'waiting', to: 'open' })).done).toBe(false);
  });
});

describe('comment', () => {
  test('goes in on stdin, never on the command line', async () => {
    const { gh, calls } = fakeGh();
    const r = await b.comment({ gh }, { number: 7, body: '  Go ahead with option B.  ' });
    expect(r.done).toBe(true);
    const c = calls.find((x) => x.args[1] === 'comment')!;
    expect(c.args).toEqual(['issue', 'comment', '7', '--repo', 'viviv-io/baton', '--body-file', '-']);
    expect(c.stdin).toBe('Go ahead with option B.');
  });
  test('refuses personal data, empty and too long', async () => {
    const { gh, calls } = fakeGh();
    for (const body of ['see /Users' + '/someone/x', 'mail me at a' + '@b.co', 'on 127.0.0.1:5847', 'host.tail1234.ts.net', 'token ghp' + '_abcdefghijklmnop', '', 'x'.repeat(b.COMMENT_MAX + 1)]) {
      expect((await b.comment({ gh }, { number: 7, body })).done).toBe(false);
    }
    expect(calls.length).toBe(0);
    expect(b.privacyProblem('Use the Mac mini for this.')).toBeNull();
  });
});

describe('routes', () => {
  const ctx = (method: string, path: string, headers: Record<string, string> = {}, ip = '127.0.0.1', host = '127.0.0.1:47137', body?: unknown) => {
    const url = new URL(`http://${host}${path}`);
    const req = new Request(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { req, url, p: url.pathname, q: url.searchParams, m: method, ip };
  };
  const ok = { Origin: 'http://127.0.0.1:5847', 'X-Starfield-Confirm': '1', 'Content-Type': 'application/json' };
  test('GET answers the board for the owner; other paths are not ours', async () => {
    const { gh } = fakeGh();
    const routes = makeRoutes({ baton: { gh, now: () => NOW }, owner: () => true });
    expect(await routes(ctx('GET', '/api/sites'))).toBeNull();
    const r = await routes(ctx('GET', '/api/baton'));
    expect(r!.status).toBe(200);
    expect((await r!.json()).counts.waiting).toBe(1);
    const no = makeRoutes({ baton: { gh }, owner: () => false });
    expect((await no(ctx('GET', '/api/baton')))!.status).toBe(403);
  });
  test('changes: only the page on this Mac with the confirm header', async () => {
    const { gh, calls } = fakeGh();
    const routes = makeRoutes({ baton: { gh }, owner: () => true });
    const b7 = { number: 7, from: 'waiting', to: 'open' };
    expect((await routes(ctx('POST', '/api/baton/label', { ...ok, 'X-Starfield-Confirm': '' }, '127.0.0.1', undefined, b7)))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/baton/label', { ...ok, Origin: 'https://evil.example' }, '127.0.0.1', undefined, b7)))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/baton/label', ok, '100.64.0.2', undefined, b7)))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/baton/label', ok, '127.0.0.1', 'mac.tail.ts.net', b7)))!.status).toBe(403);
    expect((await routes(ctx('GET', '/api/baton/label')))!.status).toBe(405);
    expect(calls.length).toBe(0);
    const r = await routes(ctx('POST', '/api/baton/label', ok, '127.0.0.1', undefined, b7));
    expect(r!.status).toBe(200);
    const c = await routes(ctx('POST', '/api/baton/comment', ok, '127.0.0.1', undefined, { number: 7, body: 'mail a' + '@b.co' }));
    expect(c!.status).toBe(409);
    expect((await routes(ctx('POST', '/api/baton/nope', ok)))!.status).toBe(404);
  });
});

describe('starfield MCP: starfield_baton', () => {
  const mcpDeps = (status: number, body?: unknown): McpDeps => ({
    paths: { health: '', waiting: '', designs: '', deploys: '' }, now: () => NOW, tcp: async () => false, exec: async () => ({ code: 1, out: '' }),
    fetch: async () => { if (!status) throw new Error('down'); return { status, json: async () => body }; },
  });
  test('missing when ozo is down or gh failed; live with counts, waiting and machines', async () => {
    expect((await mcpBaton(mcpDeps(0))).data).toBe('missing');
    expect((await mcpBaton(mcpDeps(200, { data: 'missing', why: 'gh could not read the issues' }))).data).toBe('missing');
    const { gh } = fakeGh();
    const v = await b.overview({ gh, now: () => NOW });
    const r = await mcpBaton(mcpDeps(200, v), { limit: 1 }) as unknown as Record<string, unknown> & { waiting: { number: number; question: string }[]; handoffs: unknown[]; machines: { host: string; claimed: string[] }[] };
    expect(r.data).toBe('live');
    expect(r.counts).toEqual(v.counts);
    expect(r.waiting.map((w) => w.number)).toEqual([7]);
    expect(r.waiting[0]!.question).toContain('fine-grained token');
    expect(r.handoffs).toHaveLength(1);
    expect(r.machines.find((m) => m.host === 'mini')!.claimed).toEqual(['#8 Native Mac builds on the mini']);
    const t = MCP_TOOLS.find((x) => x.name === 'starfield_baton')!;
    expect(t.annotations).toMatchObject({ readOnlyHint: true });
  });
});
