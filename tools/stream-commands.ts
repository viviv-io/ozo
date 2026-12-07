#!/usr/bin/env bun
// The chat command cheat sheets, all from one registry (modules/broadcast/chat/registry.ts):
//  1. the private `stream-commands` Parcel (owner commands first, then viewers and polls, limits, the owner check) and
//     its deck, in the viviv-docs parcels store given with --parcels;
//  2. the Twitch channel panels (viewer commands only; owner commands stay private) in --docs (default the project's
//     Docs/twitch). Twitch has no custom slash commands without a bot, so the cheat sheet is a channel panel.
// The dashboard's "Your commands" card reads the same registry. Re-run after any change to the registry:
//   bun tools/stream-commands.ts --parcels <viviv-docs parcels folder> [--docs <folder>] [--check]
// --check writes nothing and fails when a file on disk differs from what the registry makes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { COMMANDS, FLASH_CAP_PER_S, OWNER_CHECK, OWNER_RATE, usage, type CommandDef, type Group } from '../modules/broadcast/chat/registry';
import { GENRES_ON_AIR, RAIN_EMOJI } from '../modules/broadcast/chat/owner';
import { THEMES } from '../modules/broadcast/layout';

/** Twitch's limit on a panel description. */
export const TWITCH_PANEL_MAX = 1000;
const SLUG = 'stream-commands';

const step = (s: string) => console.log(`· ${s}`);
const cd = (c: CommandDef) => (c.cooldown ? (c.cooldown >= 60 ? `${Math.round(c.cooldown / 60)} min` : `${c.cooldown} s`) : 'none');
const row = (c: CommandDef) => `| \`${usage(c)}\` | ${c.does} | \`${c.example}\` | ${cd(c)} | ${c.limits ?? ''} |`;
const table = (cs: CommandDef[]) => ['| Command | What it does | Example | Cooldown | Limits |', '| --- | --- | --- | --- | --- |', ...cs.map(row)].join('\n');
const of = (who: 'owner' | 'viewer', g?: Group) => COMMANDS.filter((c) => c.who === who && (!g || c.group === g));

export function parcelMd(): string {
  return `# Stream commands

Every chat command on the ozo station, from the one registry the station itself reads, so this sheet can't drift from what chat does. Your commands come first. Viewers' commands and polls follow. Owner commands act at once, with no poll; they never time anyone out, ban or delete, and nothing a viewer types reaches the screen except a spotlighted name and the !sing word.

## Your commands: Music

${table(of('owner', 'Music'))}

Genres on air: ${GENRES_ON_AIR.map((g) => `${g.name.toLowerCase()} (${[g.id, ...g.aliases].slice(1, 4).join(', ') || g.id})`).join('; ')}. Close spellings work. The first group plays through Generate's voices layer; the last six are moods of Generate's own.

## Your commands: Visuals

${table(of('owner', 'Visuals'))}

Themes: ${THEMES.map((t) => `${t.id} ${t.name}`).join(', ')}. Rain emoji: ${RAIN_EMOJI.join(' ')}.

## Your commands: Station

${table(of('owner', 'Station'))}

## How the owner is checked

${OWNER_CHECK.map((l) => `- ${l}`).join('\n')}
- An owner command closes a running poll of the same thing, with "owner picked" on screen.
- \`!lock\` keeps viewers from changing the genre, look or theme until \`!unlock\`. Votes in your own \`!poll\` still count.

## Limits

- **Typo guard:** each owner command waits out its own short cooldown (the table), and all owner commands share ${OWNER_RATE.burst} at once, then ${OWNER_RATE.perMinute} a minute.
- **Flashes:** never more than ${FLASH_CAP_PER_S} a second, whoever asks. \`!chaos\`, \`!confetti\` and \`!keygen\` obey it.
- **Viewers:** each viewer gets 2 commands at once, then 3 a minute; the whole chat 10 at once, then 30 a minute; each command has its cooldown.
- **Privacy:** viewers are short hashes in every log. Names are kept in memory for 10 minutes, only for \`!spotlight\`, and never after \`!nospotlight\`.

## Viewer commands

${table(of('viewer', 'Viewers'))}

## Polls

${table(of('viewer', 'Polls'))}

- A busy chat (25 chatters or 60 messages a minute) switches to polls: requests pile up and a poll picks the song, look or vibe.
- A poll runs 60 to 90 seconds with 3 choices (your \`!poll\` takes up to 4). One vote each; a new vote replaces the old one.
- The winner lands at the end of a phrase (look, vibe, theme) or a track (song).
- One theme poll every 15 minutes (set on the dashboard).

## Where these live

- **On the dashboard:** "Your commands", pinned above the station tabs. \`!help\` opens or closes it. Click a command to copy it.
- **On Twitch:** a Commands panel with the viewer commands only, from \`Docs/twitch/commands-panel.md\`, plus About, Music, Credits and Support panels in \`Docs/twitch/panels.md\`.
- **Re-make all three:** \`cd ozo && bun tools/stream-commands.ts --parcels <parcels folder>\` (listed in Tools/scripts.json as stream-commands).

## Later

- A \`!commands\` reply in chat needs a bot account and its token, so the station could post. For now the station only reads chat; the panel does the job.
`;
}

const say = (s: string) => s.split(/\s+/).length;
export function deck(updatedAt: number) {
  const pts = (cs: CommandDef[]) => cs.map((c) => `${usage(c)}: ${c.does.replace(/\.$/, '')}`);
  const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
  const slides: Record<string, unknown>[] = [
    { kind: 'title', kicker: 'ozo station', heading: 'Stream commands', lead: 'Steer the stream from chat: your commands act at once, viewers vote.' },
    { kind: 'numbers', kicker: 'At a glance', heading: 'One registry, three sheets', numbers: [{ value: String(of('owner').length), label: 'owner commands' }, { value: String(of('viewer').length), label: 'viewer commands' }, { value: `${FLASH_CAP_PER_S}/s`, label: 'flash cap' }, { value: '15 min', label: 'between theme polls' }] },
  ];
  for (const g of ['Music', 'Visuals', 'Station'] as const) for (const [i, part] of chunk(of('owner', g), 4).entries()) slides.push({ kind: 'points', kicker: `Your commands · ${g}${i ? ` (${i + 1})` : ''}`, heading: g === 'Music' ? 'Move the music' : g === 'Visuals' ? 'Play with the picture' : 'Run the station', points: pts(part) });
  slides.push({ kind: 'statement', kicker: 'How the owner is checked', heading: 'The platform says so, never a name', lead: 'Twitch broadcaster tags or YouTube isChatOwner. Moderators only when you allow it.' });
  for (const part of chunk([...of('viewer', 'Viewers'), ...of('viewer', 'Polls')], 4)) slides.push({ kind: 'points', kicker: 'Viewers', heading: 'What chat can do', points: pts(part) });
  slides.push({ kind: 'waiting', kicker: 'Later', heading: 'A !commands reply', points: ['Needs a bot account and its token', 'Until then the Twitch Commands panel does the job'] });
  // keep every slide readable at a distance (viviv-docs --check flags over 40 words)
  for (const s of slides) {
    const words = () => say([s.kicker, s.heading, s.lead, ...((s.points as string[]) ?? [])].filter(Boolean).join(' '));
    const ps = s.points as string[] | undefined;
    if (ps) { while (words() > 36 && ps.some((p) => p.includes(':'))) { const i = ps.findLastIndex((p) => p.includes(":")); ps[i] = ps[i].split(':')[0]; } }
  }
  return { title: 'Stream commands', from: updatedAt, madeAt: new Date(updatedAt).toISOString(), model: 'made by tools/stream-commands.ts from the command registry', style: 'b', slides };
}

/** The Twitch Commands panel: viewer commands only, friendly, under Twitch's description limit. */
export function commandsPanel(): string {
  const line = (c: CommandDef) => `**${usage(c).replace(/[<>]/g, '')}** ${c.does.charAt(0).toLowerCase() + c.does.slice(1).replace(/\.$/, '')}`;
  const v = of('viewer', 'Viewers').filter((c) => c.name !== 'spotlightok');
  return `### Chat commands

Steer the music and visuals from chat:

${v.map((c) => `- ${line(c)}${c.cooldown >= 60 ? ` (once every ${c.cooldown >= 120 ? `${Math.round(c.cooldown / 60)} minutes` : 'minute'})` : ''}.`).join('\n')}
- **!spotlightok** allows shout-outs again.

**Polls:** in a busy chat, requests become polls. Vote with **!vote 1**, **2** or **3**: one vote each, a new vote changes yours. Winners land at the end of a phrase or track.

**From the host:** terminal cards (like CONNECTION ESTABLISHED, or a welcome with your name if you're chatting), confetti, emoji rain and shout-outs. Say **!nospotlight** to keep your name off screen.

Commands have short cooldowns so everyone gets a turn. Nothing you type is shown on screen.
`;
}

export const PANELS = `# Twitch panels: ozofm

The text for each panel's description. The 320×100 header images come from the ozofm brand kit. Paste each block into Twitch: Channel, About, Edit panels. Twitch allows up to ${TWITCH_PANEL_MAX} characters a panel.

## About

### About

A 24/7 station of music and visuals, made live as it plays. Generative textures, original tracks and Holo visuals, all day and all night.

Pull up a chair, steer it from chat, or just leave it on.

**ozo.viviv.io**

## Music

### Music

Original music made live with ozo by viviv.

Between tracks, ozo's Generate plays: endless music written as it goes. Nothing here is borrowed: every track and every sound on air is original.

## Credits

### Credits

Music and visuals: ozo by viviv.

Some visuals are open-licensed looks by other artists. Each one is credited on screen while it plays, and in the stream description.

## Support

### Support

Following and hanging out in chat is the best support there is.

Tell a friend who likes music to work, read or drift off to.

**ozo.viviv.io**

## Commands

See \`commands-panel.md\` (made from the station's command registry; re-make it with \`bun tools/stream-commands.ts\` in ozo).
`;

function main() {
  const args = process.argv.slice(2), arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; }, check = args.includes('--check');
  const docs = resolve(arg('--docs') ?? join(import.meta.dir, '..', '..', '..', 'Docs', 'twitch'));
  const parcels = arg('--parcels') ?? process.env.DOCS_PARCELS;
  const out: [string, string][] = [[join(docs, 'commands-panel.md'), commandsPanel()], [join(docs, 'panels.md'), PANELS]];
  const panel = commandsPanel().length;
  step(`Commands panel: ${panel} of ${TWITCH_PANEL_MAX} characters`);
  if (panel > TWITCH_PANEL_MAX) { console.error('the Commands panel is over Twitch\'s limit'); process.exit(1); }
  if (parcels) {
    const dir = join(parcels, SLUG), pj = join(dir, 'parcel.json');
    const old = existsSync(pj) ? JSON.parse(readFileSync(pj, 'utf8')) as Record<string, unknown> : null;
    const md = parcelMd(), changed = !old || !existsSync(join(dir, 'parcel.md')) || readFileSync(join(dir, 'parcel.md'), 'utf8') !== md;
    const now = Date.now(), updatedAt = changed ? now : Number(old!.updatedAt);
    const record = {
      ...old, title: 'Stream commands', summary: 'Every chat command on the ozo station: yours first (music, visuals, station), then viewers and polls, with limits and how the owner is checked.',
      source: 'Made by tools/stream-commands.ts from the command registry the station reads.', project: 'ozo',
      facts: [{ label: 'Your commands', value: String(of('owner').length), sub: 'act at once, no poll', tone: 'accent' }, { label: 'Viewer commands', value: String(of('viewer').length), sub: 'with cooldowns and polls', tone: 'info' }, { label: 'Flash cap', value: `${FLASH_CAP_PER_S} a second`, sub: 'chaos, confetti, keygen', tone: 'warn' }, { label: 'Owner check', value: 'Platform flags', sub: 'never a display name', tone: 'good' }],
      createdAt: Number(old?.createdAt) || now, updatedAt, parent: 'how-we-got-here', order: Number(old?.order) || 21,
    };
    out.push([pj, JSON.stringify(record, null, 2) + '\n'], [join(dir, 'parcel.md'), md], [join(dir, 'deck.json'), JSON.stringify(deck(updatedAt), null, 2) + '\n'],
      [join(dir, 'commands.csv'), ['who,group,command,does,example,cooldown_s,limits', ...COMMANDS.map((c) => [c.who, c.group, usage(c), c.does, c.example, c.cooldown, c.limits ?? ''].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))].join('\n') + '\n']);
  } else step('no --parcels: the Parcel is skipped');
  let diff = 0;
  for (const [f, text] of out) {
    const same = existsSync(f) && readFileSync(f, 'utf8') === text;
    if (check) { if (!same) { diff++; step(`differs: ${f.split('/').slice(-2).join('/')}`); } continue; }
    if (same) { step(`unchanged: ${f.split('/').slice(-2).join('/')}`); continue; }
    mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); step(`wrote ${f.split('/').slice(-2).join('/')}`);
  }
  if (check && diff) process.exit(1);
  step('done');
}
if (import.meta.main) main();
