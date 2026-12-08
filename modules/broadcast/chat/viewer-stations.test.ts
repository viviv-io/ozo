import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCommand } from './commands';
import { ChatController } from './controller';
import { seeded } from './mock';
import { findStation } from './stations';
import { aboutPanels, reply, sheet } from './cheatsheet';
import { SYNCED } from '../../ozo-fm/stations';

const LOOKS = [{ id: 'foil-smear', name: 'Foil smear' }, { id: 'liquid-chrome', name: 'Liquid chrome' }];

test('!station finds a synced station by name, alias or close spelling; never the live ones', () => {
  const id = (q: string) => findStation(q)?.id ?? null;
  expect(id('garage')).toBe('garage-nights'); expect(id('Garage nights')).toBe('garage-nights');
  expect(id('dnb')).toBe('amen-rinse'); expect(id('amen')).toBe('amen-rinse'); expect(id('drum and bass')).toBe('amen-rinse');
  expect(id('footwork')).toBe('footwork-circle'); expect(id('lofi')).toBe('dust-and-tape'); expect(id('techno')).toBe('night-shift');
  expect(id('nigth shift')).toBe('night-shift'); expect(id('synthwav')).toBe('neon-dusk'); expect(id('neon')).toBe('neon-dusk');
  expect(id('ozo live')).toBeNull(); expect(id('studio songs')).toBeNull(); expect(id('void token')).toBeNull(); expect(id('x')).toBeNull(); expect(id('zzzzzz')).toBeNull();
  expect(parseCommand('!station garage', LOOKS)).toEqual({ kind: 'station', id: 'garage-nights' });
  expect(parseCommand('!station ozo live', LOOKS)).toBeNull();
  for (const s of SYNCED) expect(findStation(s.title)?.id).toBe(s.id);
});

test('a direct !station tunes the stream, a busy chat counts it toward a station poll; lists show and reply', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-chat-')), now = { t: 1e12 }, picked: string[] = [], said: string[] = [];
  const c = new ChatController({ looks: () => LOOKS, songs: () => [], dataDir: dir, now: () => now.t, youtube: false, twitch: false, rand: seeded(3), stationPick: (id) => { picked.push(id); return true; }, tuned: () => picked.at(-1) ?? null, reply: (_p, t) => said.push(t) });
  const send = (user: string, text: string) => c.receive({ id: user, at: now.t, userHash: user, text, kind: 'text', role: 'viewer', platform: 'twitch' });
  send('aaaa1111', '!station dnb');
  expect(picked).toEqual(['amen-rinse']);
  expect(c.status().asks[0]).toMatchObject({ what: '!station Amen rinse', done: true });
  send('bbbb2222', '!station garage'); // within the minute's cooldown
  expect(picked).toEqual(['amen-rinse']);
  send('cccc3333', '!stations');
  expect(c.effects().list?.kind).toBe('stations');
  expect(said[0]).toContain('!station <name>'); expect(said[0]).toContain('Garage nights (garage)');
  send('dddd4444', '!looks'); // a list, but the bot waits 15 s between replies
  expect(c.effects().list?.kind).toBe('looks'); expect(said).toHaveLength(1);
  now.t += 20_000; expect(c.effects().list).toBeNull();
  // the owner's !lock keeps viewers from tuning
  c.receive({ id: 'o', at: now.t, userHash: 'oooo0000', text: '!lock', kind: 'text', role: 'owner', platform: 'twitch' });
  now.t += 120_000; send('eeee5555', '!station techno'); expect(picked).toEqual(['amen-rinse']);
  c.receive({ id: 'o2', at: now.t, userHash: 'oooo0000', text: '!unlock', kind: 'text', role: 'owner', platform: 'twitch' });
  // a station poll offers others than the one on air, and its winner tunes
  const p = c.startPoll('station')!;
  expect(p.options.map((o) => o.id)).not.toContain('amen-rinse');
  send('ffff6666', `!station ${p.options[1]!.label}`);
  now.t += 100_000; c.tick(); c.boundary('phrase');
  expect(picked.at(-1)).toBe(p.options[1]!.id);
});

test('the cheat sheet cycles in every N minutes, and its text is the same everywhere', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-chat-')), now = { t: 1e12 };
  const c = new ChatController({ looks: () => LOOKS, songs: () => [], dataDir: dir, now: () => now.t, youtube: false, twitch: false, rand: seeded(3) });
  c.tick(); expect(c.effects().list).toBeNull();
  now.t += 10 * 60_000; c.tick(); expect(c.effects().list?.kind).toBe('commands');
  const sh = sheet(LOOKS);
  expect(sh.stations).toHaveLength(15);
  expect(sh.commands[0]!.usage).toBe('!station <name>');
  for (const k of ['stations', 'looks', 'commands'] as const) expect(reply(k, sh).length).toBeLessThanOrEqual(450);
  const panels = aboutPanels(sh);
  expect(panels.map((p) => p.title)).toEqual(['Stations', 'Looks and vibes', 'Commands']);
  expect(panels[0]!.text).toContain('!station dnb');
  expect(JSON.stringify(panels)).not.toMatch(/void|studio songs|ozo live/i);
});
