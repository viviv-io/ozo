import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCommand, VIEWER_KINDS } from './commands';
import { ChatController } from './controller';
import { CARD_PRESETS, CARD_PROMPTS, cardLine, cleanName, FlashGate, findGenre, GENRES_ON_AIR, OWNER_KINDS, parseOwner, RAIN_EMOJI, singWord, spotlightLine, SPOTLIGHT_LINES } from './owner';
import { COMMANDS, FLASH_CAP_PER_S } from './registry';
import { parseIrc, toMessage } from './twitch';

const LOOKS = [{ id: 'foil-smear', name: 'Foil smear' }, { id: 'liquid-chrome', name: 'Liquid chrome' }];
const SONGS = [{ id: 's1', title: 'Night Drive' }, { id: 's2', title: 'Bloom' }, { id: 's3', title: 'Hold the Static' }];
function make(o: { ownerMods?: boolean } = {}) {
  let t = 1_000_000;
  const c = new ChatController({ looks: () => LOOKS, songs: () => SONGS, dataDir: mkdtempSync(join(tmpdir(), 'owner-')), now: () => t, youtube: false, twitch: false, ownerMods: () => o.ownerMods ?? false });
  return { c, at: (ms: number) => { t += ms; } };
}

test('registry: every parser kind has an entry and every entry a handler, both ways', () => {
  const owner = COMMANDS.filter((c) => c.who === 'owner').map((c) => c.name).sort();
  const viewer = COMMANDS.filter((c) => c.who === 'viewer').map((c) => c.name).sort();
  expect([...OWNER_KINDS as readonly string[]].sort()).toEqual(owner);
  expect([...VIEWER_KINDS as readonly string[]].sort()).toEqual(viewer);
  // each entry parses from its own example (owner entries through the owner parser, viewer ones through the viewer's)
  for (const d of COMMANDS) {
    // every example is recognised; all but look (the example look may not be on air) parse cleanly
    if (d.who === 'owner') { const p = parseOwner(d.example, LOOKS); expect(p).not.toBeNull(); if (d.name !== 'look') expect(p!.ok ? 'ok' : `${d.example}: ${(p as { error: string }).error}`).toBe('ok'); }
    else if (d.name !== 'look') expect(parseCommand(d.example, LOOKS)).not.toBeNull();
  }
  for (const d of COMMANDS) { expect(d.does.length).toBeGreaterThan(8); expect(d.example.startsWith('!' + d.name)).toBe(true); }
});

test('owner check: a spoofed display name gets nothing; tags decide', () => {
  // a viewer who calls themselves the channel name, with no broadcaster badge and their own id
  const spoof = parseIrc('@badges=;display-name=ozofm;user-id=999;room-id=123;id=a :ozofm!ozofm' + '@' + 'ozofm.tmi.twitch.tv PRIVMSG #ozofm :!genre jungle')!;
  expect(toMessage(spoof, 'salt', 1)!.role).toBe('viewer');
  const badge = parseIrc('@badges=broadcaster/1;display-name=Someone;user-id=123;room-id=123;id=b :x!x@x PRIVMSG #ozofm :!genre jungle')!;
  expect(toMessage(badge, 'salt', 1)!.role).toBe('owner');
  const sameId = parseIrc('@badges=;display-name=Someone;user-id=123;room-id=123;id=c :x!x@x PRIVMSG #ozofm :hi')!;
  expect(toMessage(sameId, 'salt', 1)!.role).toBe('owner');
  const mod = parseIrc('@badges=moderator/1;mod=1;user-id=5;room-id=123;id=d :m!m@m PRIVMSG #ozofm :hi')!;
  expect(toMessage(mod, 'salt', 1)!.role).toBe('moderator');
  // names are cleaned: nothing but letters, digits and _
  const odd = parseIrc('@badges=;display-name=<b>Hi</b>\\sthere;user-id=7;room-id=123;id=e :x!x@x PRIVMSG #ozofm :hi')!;
  expect(toMessage(odd, 'salt', 1)!.name).toBe('bHibthere');

  const { c } = make();
  c.sim.push('!genre jungle', { role: 'viewer', name: 'ozofm' });
  c.sim.push('!blackout', { role: 'viewer', name: 'ozofm' });
  expect(c.effects().owner).toEqual([]);
  c.sim.push('!genre jungle', { role: 'moderator' });
  expect(c.effects().owner).toEqual([]);
  c.sim.push('!genre jungel', { role: 'owner' });
  expect(c.effects().owner.map((e) => e.cmd)).toEqual([{ kind: 'genre', id: 'jungle' }]);
  expect(c.effects().toast?.text).toBe('genre → jungle');
});

test('owner check: moderators only behind the flag', () => {
  const { c } = make({ ownerMods: true });
  c.sim.push('!confetti', { role: 'moderator' });
  expect(c.effects().owner.length).toBe(1);
});

test('genres: aliases and close spellings', () => {
  expect(findGenre('dnb')?.id).toBe('dnb');
  expect(findGenre('drum and bass')?.id).toBe('dnb');
  expect(findGenre('Drum & Bass')?.id).toBe('dnb');
  expect(findGenre('jungel')?.id).toBe('jungle');
  expect(findGenre('half time')?.id).toBe('halftime');
  expect(findGenre('ukg')?.id).toBe('future-garage');
  expect(findGenre('chill')?.id).toBe('calm');
  expect(findGenre('xx')).toBeNull();
  expect(findGenre('polka')).toBeNull();
});

test('argument limits', () => {
  const ok = (t: string) => { const p = parseOwner(t, LOOKS); return p?.ok ? p.cmd : null; };
  expect(ok('!bpm 140')).toEqual({ kind: 'bpm', bpm: 140 });
  expect(ok('!bpm 59')).toBeNull(); expect(ok('!bpm 181')).toBeNull(); expect(ok('!bpm 120.5')).toBeNull();
  expect(ok('!key f# minor')).toEqual({ kind: 'key', tonic: 6, mode: 'minor', label: 'F# minor' });
  expect(ok('!key eb major')).toEqual({ kind: 'key', tonic: 3, mode: 'major', label: 'Eb major' });
  expect(ok('!key h')).toBeNull();
  expect(ok('!chaos 30')).toEqual({ kind: 'chaos', seconds: 30 });
  expect(ok('!chaos 31')).toBeNull(); expect(ok('!chaos 0')).toBeNull();
  expect(ok('!sing ozo')).toEqual({ kind: 'sing', word: 'ozo' });
  expect(ok('!sing thirteenchars')).toBeNull(); expect(ok('!sing two words')).toBeNull(); expect(ok('!sing h1')).toBeNull();
  expect(singWord('<script>')).toBeNull();
  expect(ok('!rain 🔥')).toEqual({ kind: 'rain', emoji: '🔥' });
  expect(ok('!rain 💩')).toBeNull(); expect(ok('!rain hello')).toBeNull();
  expect(RAIN_EMOJI.length).toBeGreaterThan(5);
  expect(ok('!theme d')).toEqual({ kind: 'theme', id: 'D' }); expect(ok('!theme G')).toBeNull();
  expect(ok('!poll jungle | halftime')).toEqual({ kind: 'poll', options: ['jungle', 'halftime'] });
  expect(ok('!poll a | b | c | d | e')).toBeNull(); expect(ok('!poll only one')).toBeNull();
  expect((ok('!poll <img src=x> | ok!!') as { options: string[] }).options).toEqual(['img srcx', 'ok']);
  expect(cleanName('@Night_Owl!!')).toBe('Night_Owl');
  expect(SPOTLIGHT_LINES).toContain(spotlightLine('nightowl'));
  expect(parseOwner('!notacommand', LOOKS)).toBeNull();
  expect(parseOwner('hello', LOOKS)).toBeNull();
});

test('owner wins over a running poll, and !lock holds viewers off', () => {
  const { c, at } = make();
  c.startPoll('look');
  expect(c.status().poll?.state).toBe('open');
  c.sim.push('!look foil', { role: 'owner' });
  expect(c.status().poll).toBeNull();
  expect(c.effects().overlay?.text).toBe('owner picked');
  expect(c.effects().look).toBe('foil-smear');
  c.sim.push('!lock', { role: 'owner' });
  at(60_000);
  c.sim.push('!look liquid', { role: 'viewer', user: 'v1' });
  expect(c.effects().look).toBe('foil-smear');
  expect(c.startPoll('look')).toBeNull();
  c.sim.push('!unlock', { role: 'owner' });
  c.sim.push('!look liquid', { role: 'viewer', user: 'v1' });
  expect(c.effects().look).toBe('liquid-chrome');
});

test('rate limits: a typo loop cannot spam', () => {
  const { c, at } = make();
  for (let i = 0; i < 10; i++) c.sim.push('!confetti', { role: 'owner' });
  expect(c.effects().owner.length).toBe(1);
  for (let i = 0; i < 30; i++) { at(6000); c.sim.push('!confetti', { role: 'owner' }); }
  // 6 burst + 20 a minute: over 3 minutes at most about 6 + 60, and never more than one per 5 s cooldown
  expect(c.effects().owner.length).toBeLessThanOrEqual(24);
  expect(c.status().owner.some((l) => !l.ok)).toBe(false);
});

test('spotlight: only someone chatting now, never after !nospotlight', () => {
  const { c, at } = make();
  c.sim.push('hello', { user: 'u1', name: 'NightOwl' });
  c.sim.push('!spotlight nightowl', { role: 'owner' });
  expect(c.effects().owner.at(-1)?.cmd).toEqual({ kind: 'spotlight', name: 'NightOwl' });
  c.sim.push('!nospotlight', { user: 'u1', name: 'NightOwl' });
  at(30_000);
  c.sim.push('!spotlight nightowl', { role: 'owner' });
  expect(c.effects().owner.length).toBe(1);
  expect(c.status().owner[0].ok).toBe(false);
  c.sim.push('!spotlight nobody', { role: 'owner' });
  expect(c.effects().owner.length).toBe(1);
});

test('help and markers stay off stream', () => {
  const { c } = make();
  c.sim.push('!help', { role: 'owner' });
  c.sim.push('!marker that drop', { role: 'owner' });
  expect(c.status().help).toBe(true);
  expect(c.status().markers[0].note).toBe('that drop');
  expect(c.effects().owner).toEqual([]);
  expect(c.effects().toast).toBeNull();
});

test('theme poll: viewers start one, with a cooldown', () => {
  const { c, at } = make();
  c.sim.push('!theme', { user: 'v1' });
  const p = c.status().poll!;
  expect(p.kind).toBe('theme');
  expect(p.options.length).toBe(3);
  for (const [i, u] of ['a', 'b', 'c'].entries()) c.sim.push(`!vote ${i ? 1 : 2}`, { user: u });
  at(91_000); c.tick();
  const w = c.boundary('phrase');
  expect(w?.kind).toBe('theme');
  expect(c.effects().theme).toBe(w!.id as never);
  c.sim.push('!theme', { user: 'v2' });
  expect(c.status().poll).toBeNull();
  expect(c.status().themePollIn).toBeGreaterThan(0);
  at(15 * 60_000); c.sim.push('!theme', { user: 'v2' });
  expect(c.status().poll?.kind).toBe('theme');
});

test('flash cap: never more than 3 in any second', () => {
  const g = new FlashGate();
  let n = 0;
  for (let t = 0; t < 1000; t += 50) if (g.take(t)) n++;
  expect(n).toBe(FLASH_CAP_PER_S);
  let total = 0; const g2 = new FlashGate();
  for (let t = 0; t < 10_000; t += 10) if (g2.take(t)) total++;
  expect(total).toBeLessThanOrEqual(FLASH_CAP_PER_S * 10);
});

test('the genre list keeps step with the voices layer', async () => {
  const { GENRE_IDS, genreId } = await import('../../generate/voices/genres');
  const ours = GENRES_ON_AIR.filter((g) => g.voices).map((g) => g.id);
  expect([...ours].sort()).toEqual([...GENRE_IDS].sort());
  // every alias of ours that the voices layer also knows means the same genre there
  for (const g of GENRES_ON_AIR.filter((x) => x.voices)) for (const a of g.aliases) { const v = genreId(a); if (v) expect(v).toBe(g.id); }
});

test('!card: presets, typed cards, cleaning and limits', () => {
  const card = (t: string) => parseOwner(`!card ${t}`, []);
  expect(card('connect')).toEqual({ ok: true, cmd: { kind: 'card', lines: CARD_PRESETS.connect.lines, big: 'CONNECTION ESTABLISHED', name: null } });
  // no "|": the text is the big line, with a short prompt above it
  const one = card('hello night owls')!; expect(one.ok && one.cmd.kind === 'card' && one.cmd.big).toBe('HELLO NIGHT OWLS');
  const ol = one.ok && one.cmd.kind === 'card' ? one.cmd.lines : null; expect(CARD_PROMPTS.some((p) => p === ol)).toBe(true);
  const many = card('$ ./ozo --hi | [+] ok | big one')!;
  expect(many).toEqual({ ok: true, cmd: { kind: 'card', lines: ['$ ./ozo --hi', '[+] ok'], big: 'BIG ONE', name: null } });
  expect(card('a|b|c|d|e')!.ok).toBe(true); expect(card('a|b|c|d|e|f')!.ok).toBe(false);
  expect(card('x'.repeat(41))!.ok).toBe(false); expect(card('x'.repeat(40))!.ok).toBe(true);
  expect(card('see https://x.tv')!.ok).toBe(false); expect(card('go to example.com')!.ok).toBe(false);
  expect(card('hi @someone')!.ok).toBe(false);
  for (const w of ['CRACKED BY ME', 'serial ok', 'patching', 'hacked', 'h4ck'.replace('4', 'a')]) expect(card(w)!.ok).toBe(false);
  // odd characters are dropped, not shown
  const odd = card('hi <b>there</b> ✨')!; expect(odd.ok && odd.cmd.kind === 'card' && odd.cmd.big).toBe('HI B>THERE/B>');
  expect(card('')!.ok).toBe(false);
  expect(card('welcome')!.ok).toBe(false);
  // the presets in cards.json keep the same rules
  for (const p of Object.values(CARD_PRESETS)) for (const l of [...p.lines, p.big.replace('{name}', 'X')]) expect(cardLine(l)).toEqual({ ok: true, line: l.replace('{name}', 'X') });
  for (const p of CARD_PROMPTS) for (const l of p) expect(cardLine(l).ok).toBe(true);
});

test('!card welcome needs someone chatting now; !lock never blocks owner cards', () => {
  const { c, at } = make();
  c.sim.push('!card welcome nightowl', { role: 'owner' });
  expect(c.effects().owner).toEqual([]);
  at(7000); // past the card's typo guard
  c.sim.push('hello', { role: 'viewer', name: 'NightOwl', user: 'n1' });
  c.sim.push('!lock', { role: 'owner' });
  c.sim.push('!card welcome nightowl', { role: 'owner' });
  const cmds = c.effects().owner.map((e) => e.cmd);
  expect(cmds.at(-1)).toEqual({ kind: 'card', lines: CARD_PRESETS.welcome.lines, big: 'WELCOME NIGHTOWL', name: null });
  // viewers can't send cards
  c.sim.push('!card connect', { role: 'viewer', name: 'NightOwl', user: 'n1' });
  expect(c.effects().owner.length).toBe(cmds.length);
});

test('moderators skip viewer limits only when ownerMods trusts them with owner commands too', () => {
  const vowel = (ownerMods: boolean) => {
    const { c } = make({ ownerMods });
    const say = (text: string, id: string) => c.receive({ id, at: 1_000_000, userHash: 'mod00001', text, kind: 'text', role: 'moderator', platform: 'twitch' });
    say('!vowel a', '1'); say('!vowel o', '2'); // the second inside the 5 s cooldown
    return (c as unknown as { fx: { vowel: string | null } }).fx.vowel;
  };
  expect(vowel(false)).toBe('a');
  expect(vowel(true)).toBe('o');
});
