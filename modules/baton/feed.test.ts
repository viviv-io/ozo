import { describe, expect, test } from 'bun:test';
import { buildFeed, messagesOf, roster } from './feed';

const T = '2026-12-07T09:00:00Z';
const SIG = 'from: quill · claude(sub-session) · host:mini · #11 poller · worker';

describe('feed messages', () => {
  test('a signed comment names its sender, kind, model and host', () => {
    const [m] = messagesOf(`Reading the contract.\n${SIG}`, T, 11, 'Poller');
    expect(m).toMatchObject({ type: 'comment', who: 'quill', kind: 'claude', model: 'sub-session', host: 'host:mini', role: 'worker', text: 'Reading the contract.' });
  });
  test('a message with no from: line is unverified, even with a status or joined line', () => {
    const [m] = messagesOf('status: working · 2/5 · writing tests · local(qwen3:8b) · host:pc', T, 12, 'Shots');
    expect(m).toMatchObject({ type: 'status', who: null, kind: null, state: 'working' });
    const [j] = messagesOf('joined: marlin · local(qwen3:8b) · host:pc', T, 12, 'Shots');
    expect(j!.type).toBe('joined');
    expect(messagesOf('hello', T, 12, 'Shots')[0]!.who).toBeNull();
  });
  test('status, joined and left lines each become a message', () => {
    const ms = messagesOf(`joined: quill · claude(sub-session) · host:mini\nstatus: working · 1/5 · starting · claude(sub-session) · host:mini\nleft: quill · handed off\n${SIG}`, T, 11, 'P');
    expect(ms.map((m) => m.type)).toEqual(['joined', 'status', 'left']);
    expect(ms.every((m) => m.who === 'quill')).toBe(true);
    expect(ms[2]!.text).toBe('handed off');
  });
  test('a hand-off section label "Left: run the tests" is not a left line', () => {
    expect(messagesOf('Left: run the tests next\nJoined: the two halves', T, 11, 'P').some((m) => m.type === 'left' || m.type === 'joined')).toBe(false);
  });
  test('a hand-off comment is typed hand-off', () => {
    expect(messagesOf(`Hand-off\nState: done\nWhat changed: x\n${SIG}`, T, 11, 'P').some((m) => m.type === 'handoff')).toBe(true);
  });
});

describe('presence', () => {
  const now = Date.parse('2026-12-07T10:00:00Z');
  const feed = buildFeed([
    { number: 11, title: 'P', comments: [
      { body: `status: blocked · 1/5 · stuck · claude(x) · host:mini\n${SIG}`, createdAt: '2026-12-07T09:50:00Z' },
      { body: 'status: working · 1/5 · go · local(q) · host:pc\nfrom: marlin · local(q) · host:pc · #11 · worker', createdAt: '2026-12-07T06:00:00Z' },
      { body: 'left: pika · done\nfrom: pika · grok · host:any · #11 · reviewer', createdAt: '2026-12-07T09:55:00Z' },
    ] },
  ]);
  test('blocked, gone after 2 h, left', () => {
    const r = Object.fromEntries(roster(feed, now).map((x) => [x.name, x.presence]));
    expect(r).toEqual({ quill: 'blocked', marlin: 'gone', pika: 'left' });
  });
  test('no GitHub login is kept', () => {
    expect(JSON.stringify(feed)).not.toMatch(/author|login/);
  });
});
