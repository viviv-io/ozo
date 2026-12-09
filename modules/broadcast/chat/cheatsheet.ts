// The viewers' cheat sheet, one source for four places: the on-stream card (every ~10 minutes, and on !commands,
// !stations or !looks), the bot's short chat replies, the text for the Twitch About panels, and the Streams page in
// starfield. Twitch can't autocomplete bot commands, so these stand in for it. Pure and Node-free.
import { SYNCED } from '../../ozo-fm/stations';
import { VIBES } from './commands';
import { usage, viewerCommands } from './registry';

export interface SheetStation { id: string; title: string; word: string }
export interface Sheet { stations: SheetStation[]; looks: string[]; vibes: string[]; commands: { usage: string; does: string }[] }

/** The shortest word that picks each station (what the card and the panel suggest typing). */
const WORD: Record<string, string> = {
  'garage-nights': 'garage', 'deep-and-dubby': 'dub', 'warp-field': 'glitch', 'hyper-bloom': 'bloom', 'amen-rinse': 'dnb',
  'footwork-circle': 'footwork', 'slow-tide': 'ambient', 'dust-and-tape': 'lofi', 'sunday-house': 'house', 'night-shift': 'techno',
  'broken-glass': 'breaks', 'pixel-pop': 'chiptune', 'low-pressure': 'dubstep', 'neon-dusk': 'synthwave',
  'pulse-pit': 'metal', 'retro-swing': 'swing',
  'square-wall': 'square', 'acid-blast': 'squelch', 'chip-parlour': 'cartridge', 'byte-jungle': 'byte',
  'dembow-chip': 'dembow', 'vowel-dream': 'vowel', 'theta-hush': 'theta',
};
/** The commands viewers see first (the rest are in the full list). */
const FIRST = ['station', 'stations', 'look', 'looks', 'vibe', 'genre', 'vote', 'commands'];

export function sheet(looks: readonly { name: string }[]): Sheet {
  const cmds = viewerCommands().filter((c) => c.name !== 'more' && c.name !== 'spotlightok');
  const order = (n: string) => { const i = FIRST.indexOf(n); return i < 0 ? 99 : i; };
  return {
    stations: SYNCED.map((s) => ({ id: s.id, title: s.title, word: WORD[s.id] ?? s.id })),
    looks: looks.map((l) => l.name),
    vibes: [...VIBES],
    commands: [...cmds].sort((a, b) => order(a.name) - order(b.name)).map((c) => ({ usage: usage(c), does: c.does })),
  };
}

const MAX_REPLY = 450; // Twitch takes 500 characters
const fit = (head: string, items: string[]) => { let out = head; for (const it of items) { const next = `${out}${out === head ? '' : ' · '}${it}`; if (next.length > MAX_REPLY - 4) return `${out} …`; out = next; } return out; };

/** The bot's one-line chat reply to !stations, !looks or !commands. Fixed words and names only. */
export function reply(kind: 'stations' | 'looks' | 'commands', s: Sheet): string {
  if (kind === 'stations') return fit('Stations (type !station <name>): ', s.stations.map((x) => `${x.title} (${x.word})`));
  if (kind === 'looks') return s.looks.length ? fit('Looks (type !look <name>): ', s.looks) : 'No looks to ask for right now.';
  return fit('Commands: ', ['!station <name>', '!stations', '!look <name>', '!looks', `!vibe ${s.vibes.join('|')}`, '!genre <name>', '!vote <n>', '!commands']);
}

/** The Twitch About panels, ready to paste: one panel each (Stations, Looks, Commands), plain text. */
export function aboutPanels(s: Sheet): { title: string; text: string }[] {
  return [
    { title: 'Stations', text: ['Pick the music with !station and a name or a genre word. The stream crossfades into it on the next bar.', '', ...s.stations.map((x) => `• ${x.title}: !station ${x.word}`), '', 'Type !stations in chat to see the list on stream.'].join('\n') },
    { title: 'Looks and vibes', text: ['Change the picture with !look and a name.', '', ...(s.looks.length ? s.looks.map((l) => `• ${l}`) : ['• (the looks on air change; type !looks to see them)']), '', `Lean the music with !vibe ${s.vibes.join(', ')}.`].join('\n') },
    { title: 'Commands', text: ['Twitch can\'t autocomplete these, so here they are:', '', ...s.commands.map((c) => `${c.usage}: ${c.does}`), '', 'In a busy chat, picks become votes in a short poll. !commands shows this on stream.'].join('\n') },
  ];
}
