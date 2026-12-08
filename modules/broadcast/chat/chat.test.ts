import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, findLook, moodScore, parseCommand, triggers } from './commands';
import { ChatController } from './controller';
import { Bucket, Limits } from './limits';
import { MockSource, seeded } from './mock';
import { Poll, Polls } from './poll';
import { CAPS, Reactions } from './reactions';
import { ArraySplitter, budgetGapMs, COST, YouTubeSource, type YouTubeChatConfig } from './youtube';
import { userHash } from './types';
import { parseIrc, toMessage, TwitchSource, TWITCH_TOKEN_SERVICE, type TwitchConfig, type WsLike } from './twitch';

const LOOKS = [{ id: 'foil-smear', name: 'Foil smear' }, { id: 'liquid-chrome', name: 'Liquid chrome' }, { id: 'simplex-aurora', name: 'Simplex aurora' }];
const SONGS = [{ id: 's1', title: 'Night Drive' }, { id: 's2', title: 'Bloom' }, { id: 's3', title: 'Hold the Static' }, { id: 's4', title: 'Fourth' }];

test('commands: only the allow-list parses, with allowed arguments', () => {
  expect(parseCommand('!look liquid', LOOKS)).toEqual({ kind: 'look', id: 'liquid-chrome' });
  expect(parseCommand('!look foil-smear', LOOKS)).toEqual({ kind: 'look', id: 'foil-smear' });
  expect(parseCommand('!look rickroll', LOOKS)).toBeNull();
  expect(parseCommand('!vibe DRIVE', LOOKS)).toEqual({ kind: 'vibe', vibe: 'drive' });
  expect(parseCommand('!vibe chaos', LOOKS)).toBeNull();
  expect(parseCommand('!vowel o', LOOKS)).toEqual({ kind: 'vowel', vowel: 'o' });
  expect(parseCommand('!vote 2', LOOKS)).toEqual({ kind: 'vote', choice: 2 });
  expect(parseCommand('!vote 5', LOOKS)).toBeNull();
  expect(parseCommand('!next', LOOKS)).toEqual({ kind: 'next' });
  for (const free of ['hello', 'look liquid', '!say something rude', '!eval x', '!' + 'x'.repeat(100)]) expect(parseCommand(free, LOOKS)).toBeNull();
  expect(findLook('a', LOOKS)).toBeNull();
  expect(describe({ kind: 'look', id: 'liquid-chrome' }, LOOKS)).toBe('!look Liquid chrome');
});

test('emoji and keywords trigger, and score the mood', () => {
  expect(triggers('🔥🔥')).toEqual(['drive']);
  expect(triggers('so chill 🌙')).toEqual(['calm']);
  expect(triggers('💜 ✨')).toEqual(['hue', 'burst']);
  expect(triggers('nothing here')).toEqual([]);
  expect(moodScore('banger')).toBe(1);
  expect(moodScore('relax')).toBe(-1);
});

test('rate limits: per viewer, global, cooldowns, and the owner override', () => {
  const b = new Bucket(2, 6, 0);
  expect([b.take(0), b.take(0), b.take(0)]).toEqual([true, true, false]);
  expect(b.take(10_000)).toBe(true);   // 6 a minute: one back after 10 s
  const l = new Limits({ userBurst: 1, userPerMinute: 1, globalBurst: 3, globalPerMinute: 1, cooldownMs: { look: 10_000 } }, 0);
  expect(l.check('a', 'viewer', 'vibe', 0)).toEqual({ ok: true });
  expect(l.check('a', 'viewer', 'vibe', 1)).toEqual({ ok: false, why: 'user' });
  expect(l.check('b', 'viewer', 'look', 2)).toEqual({ ok: true });
  expect(l.check('c', 'viewer', 'look', 3)).toEqual({ ok: false, why: 'cooldown' });
  expect(l.check('d', 'viewer', 'vibe', 4)).toEqual({ ok: true });
  expect(l.check('e', 'viewer', 'vibe', 5)).toEqual({ ok: false, why: 'global' });
  expect(l.check('mod', 'moderator', 'look', 6)).toEqual({ ok: true });
  expect(l.check('me', 'owner', 'look', 7)).toEqual({ ok: true });
});

test('polls: one vote per hash, percentages, a winner that waits for a boundary', () => {
  const ps = new Polls();
  const p = ps.start('look', [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], 0, 10_000)!;
  expect(p.ms).toBe(60_000);                       // clamped to 60-90 s
  expect(ps.start('vibe', [{ id: 'x', label: 'x' }, { id: 'y', label: 'y' }], 1)).toBeNull();   // one at a time
  p.vote('u1', 2, 1); p.vote('u1', 2, 2); p.vote('u2', 2, 3); p.vote('u3', 1, 4); p.vote('u1', 3, 5);   // u1 changes to 3
  expect(p.vote('u4', 4, 6)).toBe(false);
  const v = p.view(30_000);
  expect(v.options.map((o) => o.votes)).toEqual([1, 1, 1]);
  expect(v.options.map((o) => o.pct)).toEqual([33, 33, 33]);
  expect(v.endsIn).toBe(30);
  p.vote('u5', 2, 40_000);
  expect(ps.tick(59_999)).toBeNull();
  expect(p.vote('late', 1, 60_000)).toBe(false);
  expect(ps.tick(60_000)).toBe(p);
  expect(p.state).toBe('pending');
  expect(p.winner?.id).toBe('b');
  expect(ps.applyAtBoundary('vibe')).toBeNull();   // wrong kind
  expect(ps.applyAtBoundary()).toEqual({ kind: 'look', option: { id: 'b', label: 'B' } });
  expect(ps.applyAtBoundary()).toBeNull();          // once
  expect(ps.history[0]).toMatchObject({ winner: 'B', applied: true, total: 4 });
  const empty = new Poll(9, 'vibe', [{ id: 'x', label: 'x' }, { id: 'y', label: 'y' }], 0, 60_000);
  empty.close(60_000); expect(empty.state).toBe('empty');
});

test('reactions stay inside their caps and respect calm', () => {
  const r = new Reactions();
  for (let i = 0; i < 2000; i++) r.add('🔥 banger ✨', i % 50 ? 'text' : 'superchat', i * 10);
  for (let t = 0; t < 300; t++) r.tick(20_000 + t * 1000);
  const n = r.nudges(0);
  expect(n.intensity).toBeLessThanOrEqual(CAPS.intensity);
  expect(n.speed).toBeLessThanOrEqual(CAPS.speed);
  expect(n.energy).toBeLessThanOrEqual(CAPS.energy);
  expect(n.energy).toBeGreaterThan(-CAPS.energy - 1e-9);
  expect(n.bursts).toBeLessThanOrEqual(Math.ceil(20_000 / CAPS.burstGapMs) + 1);   // bursts spaced, never a strobe
  expect(Math.abs(r.nudges(1).intensity)).toBeLessThan(Math.abs(n.intensity) * 0.21 + 1e-9);
  const q = new Reactions();
  for (let i = 0; i < 100; i++) q.add('🌙 chill', 'text', i * 100);
  for (let t = 0; t < 120; t++) q.tick(10_000 + t * 1000);
  expect(q.nudges().energy).toBeGreaterThanOrEqual(-CAPS.energy);   // calmer, never silent
  expect(q.mood).toBeLessThan(0);
});

function ctl(now: { t: number }) {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-chat-'));
  const c = new ChatController({ looks: () => LOOKS, songs: () => SONGS, dataDir: dir, now: () => now.t, youtube: false, twitch: false, rand: seeded(3) });
  return { c, dir };
}

test('direct mode: commands act, free text never reaches the overlay or the log', () => {
  const now = { t: 1_000_000 };
  const { c, dir } = ctl(now);
  c.sim.push('my name is Someone, visit example dot com', { user: 'viewer01' });
  c.sim.push('!look liquid', { user: 'viewer01' });
  expect(c.effects().look).toBe('liquid-chrome');
  expect(c.effects().overlay?.text).toBe('chat picked the look: Liquid chrome');
  c.sim.push('!look aurora', { user: 'viewer02' });   // look cooldown
  expect(c.effects().look).toBe('liquid-chrome');
  c.sim.push('!vibe drive', { user: 'viewer03' });
  expect(c.effects().vibe).toBe('drive');
  expect(c.effects().energy).toBeGreaterThan(0);
  const log = readFileSync(join(dir, 'chat-log.jsonl'), 'utf8');
  expect(log).not.toContain('Someone');
  expect(log).toContain(`"user":"${userHash('test-chat', 'viewer01')}"`);
  expect(JSON.stringify(c.status())).not.toContain('Someone');
  c.setSettings({ enabled: false });
  expect(c.effects()).toMatchObject({ look: null, vibe: 'steady', intensity: 0, overlay: null });
});

test('crowd scaling: poll mode with hysteresis, votes, and the winner at a track boundary', () => {
  const now = { t: 5_000_000 };
  const { c } = ctl(now);
  c.sim.setCrowd({ rate: 300, chatters: 80, commands: 0, emoji: 0 });
  for (let i = 0; i < 70; i++) { now.t += 1000; c.tick(); }
  expect(c.status().mode).toBe('poll');
  // many viewers: commands are requests; enough of them start a poll
  c.sim.setCrowd({ rate: 0, chatters: 0 });
  for (let i = 0; i < 10; i++) c.sim.push('!next', { user: `req${i}` });
  now.t += 1000; c.tick();
  const p = c.status().poll!;
  expect(p.kind).toBe('song');
  expect(p.options.length).toBe(3);
  for (let i = 0; i < 12; i++) c.sim.push(`!vote ${i < 8 ? 1 : 2}`, { user: `v${i}` });
  c.sim.push('!vote 2', { user: 'v0' });   // v0 moves its one vote
  expect(c.effects().overlay?.text).toMatch(/^chat is steering: 7 votes for /);
  now.t += 80_000; c.tick();
  expect(c.boundary('phrase')).toBeNull();   // a song waits for the end of the track
  const w = c.boundary('track')!;
  expect(w.kind).toBe('song');
  expect(SONGS.map((s) => s.id)).toContain(w.id);
  expect(c.takeSong()).toBe(w.id);
  expect(c.takeSong()).toBeNull();
  // quiet again, but just under the up-threshold isn't enough to go back: below the down-threshold for a minute is
  c.setSettings({ pollUp: { chatters: 25, rate: 60 }, pollDown: { chatters: 15, rate: 35 } });
  for (let i = 0; i < 400; i++) { now.t += 1000; c.tick(); }
  expect(c.status().mode).toBe('direct');
});

test('the mock crowd is deterministic', () => {
  const run = () => { let t = 0; const m = new MockSource(() => t, seeded(5)); const got: string[] = []; m.start((x) => got.push(x.userHash + x.text)); m.setCrowd({ rate: 120, chatters: 10 }); for (let i = 0; i < 30; i++) { t += 1000; m.tick(t); } return got; };
  const a = run();
  expect(a.length).toBe(58);   // 29 steps of a second at 2 a second
  expect(run()).toEqual(a);
});

// ---------- YouTube, with a fake fetch: no network ----------
const KEY = 'AIzaFAKEKEY1234567890abcdefgh';
function fakeYouTube(o: { stream: boolean; interval?: number; budget?: number; status?: number }) {
  const calls: string[] = [];
  const f = (async (u: URL | string) => {
    const url = new URL(String(u)); calls.push(url.pathname + url.search);
    if (o.status) return new Response(JSON.stringify({ error: { message: 'nope' } }), { status: o.status });
    if (url.pathname.endsWith('/videos')) return Response.json({ items: [{ liveStreamingDetails: { activeLiveChatId: 'chat-1' } }] });
    const page = { nextPageToken: `p${calls.length}`, pollingIntervalMillis: o.interval ?? 3000, items: [
      { id: 'm1', snippet: { type: 'textMessageEvent', publishedAt: '2026-12-06T12:00:00Z', textMessageDetails: { messageText: '!vibe calm' } }, authorDetails: { channelId: 'UCxyz', isChatModerator: false } },
      { id: 'm2', snippet: { type: 'superChatEvent', superChatDetails: { userComment: 'yay' } }, authorDetails: { channelId: 'UCabc' } },
      { id: 'm3', snippet: { type: 'userBannedEvent' }, authorDetails: { channelId: 'UCbad' } },
    ] };
    if (url.pathname.endsWith('/stream')) {
      const body = '[' + JSON.stringify(page) + '\n,' + JSON.stringify({ items: [], nextPageToken: 'last' }) + ']';
      const enc = new TextEncoder();
      return new Response(new ReadableStream({ start(c) { for (let i = 0; i < body.length; i += 17) c.enqueue(enc.encode(body.slice(i, i + 17))); c.close(); } }));
    }
    return Response.json(page);
  }) as unknown as typeof fetch;
  const cfg: YouTubeChatConfig = { enabled: true, videoId: 'vid', dailyBudget: o.budget ?? 8000, nativePolls: false, stream: o.stream };
  const got: { kind: string; text: string; userHash: string }[] = [];
  const t = { now: Date.parse('2026-12-06T20:00:00Z') };
  const y = new YouTubeSource({ fetch: f, secret: (s) => (s === 'ozo-youtube-api-key' ? KEY : null), config: () => cfg, now: () => t.now, salt: 'salt' });
  (y as unknown as { on: (m: { kind: string; text: string; userHash: string }) => void }).on = (m) => got.push(m);
  return { y, calls, got, t };
}

test('YouTube: list honours pollingIntervalMillis and the budget, counts quota, hashes authors', async () => {
  const { y, calls, got } = fakeYouTube({ stream: false, interval: 120_000 });
  expect(await y.prepare()).toBe(true);
  expect(y.chatId).toBe('chat-1');
  expect(await y.step()).toBe(120_000);                 // the API's interval when it is longer
  expect(got.map((g) => g.kind)).toEqual(['text', 'superchat']);   // banned-user events are skipped
  expect(got[0].userHash).toBe(userHash('salt', 'UCxyz'));
  expect(got[0].userHash).toHaveLength(8);
  const fast = fakeYouTube({ stream: false, interval: 1000, budget: 8000 });
  await fast.y.prepare();
  expect(await fast.y.step()).toBe(budgetGapMs(8000));   // the budget's gap when it is longer (54 s)
  await fast.y.step();
  expect(fast.calls[2]).toContain('pageToken=p2');      // resumes where it left off
  const q = fast.y.status().quota!;
  expect(q.used).toBe(COST.videos + 2 * COST.list);
  expect(q.calls).toBe(3);
  expect(calls[0]).toContain('/videos');
});

test('YouTube: streamList is read piece by piece, and stops at the daily budget', async () => {
  const { y, got, calls } = fakeYouTube({ stream: true, budget: 11 });
  await y.prepare();
  await y.step();
  expect(calls[1]).toContain('/liveChat/messages/stream');
  expect(got.length).toBe(2);
  expect(y.status().mode).toBe('streamList');
  await y.step();
  expect(calls[2]).toContain('pageToken=last');
  expect(await y.step()).toBe(600_000);                 // 1 + 5 + 5 = 11 units: budget reached, waits
  expect(calls.length).toBe(3);
  expect(y.status().why).toContain('budget');
});

test('YouTube: the key never shows in an error or status', async () => {
  const { y } = fakeYouTube({ stream: false, status: 403 });
  expect(await y.prepare()).toBe(false);
  const s = JSON.stringify(y.status());
  expect(s).not.toContain(KEY);
  expect(s).toContain('403');
  const off = new YouTubeSource({ salt: 's', config: () => ({ enabled: false, videoId: null, dailyBudget: 8000, nativePolls: false, stream: true }), secret: () => { throw new Error('must not read the Keychain when off'); } });
  expect(await off.prepare()).toBe(false);
  expect(off.status().why).toContain('off');
});

test('the stream splitter copes with braces inside strings and split pieces', () => {
  const s = new ArraySplitter();
  const parts = ['[{"a":"x}{', '\\"y"', ',"b":{"c":1}}', '\n,{"d":2}', ']'];
  const out = parts.flatMap((p) => s.push(p));
  expect(out).toEqual([{ a: 'x}{"y', b: { c: 1 } }, { d: 2 }]);
});

// ---------- Twitch, with a fake socket: no network ----------
test('Twitch: IRC lines parse (tags, PRIVMSG, cheers, USERNOTICE subs, PING)', () => {
  const pm = parseIrc('@badge-info=;badges=moderator/1;display-name=Some\\sOne;id=abc;mod=1;tmi-sent-ts=1765000000000;user-id=42 :someone!someone' + '@' + 'someone.tmi.twitch.tv PRIVMSG #chan :!vibe drive')!;
  expect(pm).toMatchObject({ command: 'PRIVMSG', params: ['#chan'], trailing: '!vibe drive' });
  expect(pm.tags['display-name']).toBe('Some One');   // \\s unescapes to a space
  const m = toMessage(pm, 'salt', 1)!;
  expect(m).toMatchObject({ kind: 'text', role: 'moderator', platform: 'twitch', text: '!vibe drive', at: 1765000000000 });
  expect(m.userHash).toBe(userHash('salt', 'twitch:42'));
  expect(JSON.stringify(m)).not.toContain('someone');
  expect(toMessage(parseIrc('@badges=broadcaster/1;user-id=1 :me!me' + '@' + 'me.tmi.twitch.tv PRIVMSG #chan :hi')!, 's', 1)?.role).toBe('owner');
  expect(toMessage(parseIrc('@bits=100;user-id=7 :x!x@x PRIVMSG #chan :cheer100 yes')!, 's', 1)?.kind).toBe('superchat');
  const sub = parseIrc('@msg-id=resub;user-id=9;system-msg=x\\ssubscribed :tmi.twitch.tv USERNOTICE #chan :great stream')!;
  expect(toMessage(sub, 's', 1)).toMatchObject({ kind: 'subscriber', text: 'great stream' });
  expect(toMessage(parseIrc('@msg-id=raid;user-id=9 :tmi.twitch.tv USERNOTICE #chan')!, 's', 1)).toBeNull();
  expect(parseIrc('PING :tmi.twitch.tv')).toMatchObject({ command: 'PING', trailing: 'tmi.twitch.tv' });
  expect(toMessage(parseIrc(':tmi.twitch.tv 001 justinfan1 :Welcome')!, 's', 1)).toBeNull();
});

class FakeSocket implements WsLike {
  sent: string[] = []; closed = false;
  onopen: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null; onclose: (() => void) | null = null; onerror: ((e: unknown) => void) | null = null;
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; this.onclose?.(); }
  recv(lines: string) { this.onmessage?.({ data: lines }); }
}
const TOKEN = 'abcdefghijklmnop0123456789xyz';
function fakeTwitch(cfg: TwitchConfig, token: string | null = null) {
  const socks: FakeSocket[] = [], timers: { f: () => void; ms: number }[] = [], got: { platform: string; text: string }[] = [];
  let secretReads = 0;
  const t = new TwitchSource({ salt: 's', config: () => cfg, ws: () => { const s = new FakeSocket(); socks.push(s); return s; }, secret: (svc) => { secretReads++; return svc === TWITCH_TOKEN_SERVICE ? token : null; }, schedule: (f, ms) => timers.push({ f, ms }), rand: () => 0.5 });
  t.start((m) => got.push(m));
  return { t, socks, timers, got, reads: () => secretReads };
}

test('Twitch: anonymous login has no PASS, answers PING, and reconnects with backoff', () => {
  const { t, socks, timers, got } = fakeTwitch({ enabled: true, channel: 'somechannel', login: null });
  const s = socks[0];
  s.onopen!();
  expect(s.sent[0]).toBe('CAP REQ :twitch.tv/tags twitch.tv/commands');
  expect(s.sent.some((l) => l.startsWith('PASS'))).toBe(false);
  expect(s.sent[1]).toMatch(/^NICK justinfan\d+$/);
  expect(s.sent[2]).toBe('JOIN #somechannel');
  s.recv(':justinfan1!justinfan1' + '@' + 'justinfan1.tmi.twitch.tv JOIN #somechannel\r\nPING :tmi.twitch.tv\r\n@user-id=5 :a!a@a PRIVMSG #somechannel :🔥');
  expect(s.sent.at(-1)).toBe('PONG :tmi.twitch.tv');
  expect(t.status()).toMatchObject({ on: true, mode: 'anonymous', why: 'reading (anonymous)' });
  expect(got).toEqual([expect.objectContaining({ platform: 'twitch', text: '🔥' })]);
  s.recv(':tmi.twitch.tv RECONNECT');
  expect(s.closed).toBe(true);
  expect(timers.length).toBe(1);
  expect(timers[0].ms).toBe(1000);            // backoff: 1 s first (jitter 0.5 -> x1.0)
  timers[0].f();
  expect(socks.length).toBe(2);
  socks[1].close();
  expect(timers[1].ms).toBe(2000);            // then 2 s
  expect(t.status().reconnects).toBe(2);
  t.stop();
  socks[1].onclose?.();
  expect(timers.length).toBe(2);              // stopped: no more retries
});

test('Twitch: off or without a channel it never connects or reads the Keychain', () => {
  const off = fakeTwitch({ enabled: false, channel: 'somechannel', login: 'me' }, TOKEN);
  expect(off.socks.length).toBe(0); expect(off.reads()).toBe(0);
  const none = fakeTwitch({ enabled: true, channel: null, login: null });
  expect(none.socks.length).toBe(0); expect(none.t.status().why).toContain('channel');
});

test('Twitch: an account logs in with PASS, but the token never shows in errors or status', () => {
  const { t, socks } = fakeTwitch({ enabled: true, channel: 'somechannel', login: 'mylogin' }, TOKEN);
  const s = socks[0];
  s.onopen!();
  expect(s.sent).toContain(`PASS oauth:${TOKEN}`);
  expect(s.sent).toContain('NICK mylogin');
  s.onerror!({ message: `bad token oauth:${TOKEN} for ${TOKEN}` });
  s.recv(':tmi.twitch.tv NOTICE * :Login authentication failed');
  const st = JSON.stringify(t.status());
  expect(st).not.toContain(TOKEN);
  expect(st).toContain('account');
  expect(st).toContain('login failed');
});

test('platform is kept on commands in the dashboard list and the change log', () => {
  const now = { t: 9_000_000 };
  const { c, dir } = ctl(now);
  c.receive({ id: '1', at: now.t, userHash: 'aaaa1111', text: '!vibe calm', kind: 'text', role: 'viewer', platform: 'twitch' });
  c.sim.push('!vowel e', { user: 'x' });
  const last = c.status().last;
  expect(last[0]).toMatchObject({ what: '!vowel e', platform: 'sim' });
  expect(last[1]).toMatchObject({ what: '!vibe calm', platform: 'twitch' });
  expect(readFileSync(join(dir, 'chat-log.jsonl'), 'utf8')).toContain('"platform":"twitch"');
  expect(c.status().sources.map((s) => s.name)).toEqual(['test chat']);
});

test('Twitch owner: verified tags only; a Shared Chat guest (another room) is a viewer, even its broadcaster', () => {
  const role = (tags: string, body = 'hi') => toMessage(parseIrc(`@${tags} :x!x${'@'}x.tmi.twitch.tv PRIVMSG #chan :${body}`)!, 's', 1)?.role;
  expect(role('badges=broadcaster/1;user-id=1;room-id=1')).toBe('owner');
  expect(role('badges=;user-id=1;room-id=1')).toBe('owner');
  expect(role('badges=broadcaster/1;user-id=9;room-id=1;source-room-id=9;source-badges=broadcaster/1')).toBe('viewer');
  expect(role('badges=moderator/1;mod=1;user-id=9;room-id=1;source-room-id=9')).toBe('viewer');
  expect(role('badges=;user-id=1;room-id=1;source-room-id=1')).toBe('owner');
  expect(role('badges=;display-name=ozofm;user-id=5;room-id=1', '@badges=broadcaster/1 !drop')).toBe('viewer'); // a body can't fake tags
  expect(role('badges=moderator/1;mod=1;user-id=5;room-id=1')).toBe('moderator');
});

test('!more votes toward a genre in the blend, by alias too; locked or unknown genres do nothing', () => {
  expect(parseCommand('!more dnb', LOOKS)).toEqual({ kind: 'more', q: 'dnb' });
  expect(parseCommand('!more amapiano', LOOKS)).toEqual({ kind: 'more', q: 'amapiano' });
  expect(parseCommand('!more polka', LOOKS)).toBeNull();
  const now = { t: 9_000_000 }, dir = mkdtempSync(join(tmpdir(), 'ozo-chat-'));
  const votes: [string, string][] = [];
  const c = new ChatController({ looks: () => LOOKS, songs: () => SONGS, dataDir: dir, now: () => now.t, youtube: false, twitch: false, rand: seeded(3), genreVote: (u, g) => { votes.push([u, g]); return 'counted'; } });
  c.receive({ id: '1', at: now.t, userHash: 'aaaa1111', text: '!more jungle', kind: 'text', role: 'viewer', platform: 'twitch' });
  expect(votes).toEqual([['aaaa1111', 'jungle']]);
  expect(c.status().last[0]).toMatchObject({ what: '!more jungle' });
  // poll mode counts the vote too (votes add up; they never start a poll)
  c.setSettings({ mode: 'poll' }); c.tick();
  now.t += 60_000;
  c.receive({ id: '2', at: now.t, userHash: 'bbbb2222', text: '!more ambient', kind: 'text', role: 'viewer', platform: 'twitch' });
  expect(votes.at(-1)).toEqual(['bbbb2222', 'ambient']);
  c.receive({ id: '3', at: now.t, userHash: 'oooo0000', text: '!lock', kind: 'text', role: 'owner', platform: 'twitch' });
  now.t += 60_000;
  c.receive({ id: '4', at: now.t, userHash: 'cccc3333', text: '!more techno', kind: 'text', role: 'viewer', platform: 'twitch' });
  expect(votes).toHaveLength(2);
});
