// The allow-list: the only chat that does anything. Everything else is ignored, and no viewer text is ever returned
// for display; a command carries only ids, fixed words or numbers.
import { findGenre } from './owner';
import { findFmGenre } from '../fmGenres';
import { findStation } from './stations';

export type Vibe = 'calm' | 'steady' | 'drive';
export const VIBES: readonly Vibe[] = ['calm', 'steady', 'drive'];
export const VOWELS = ['a', 'e', 'i', 'o', 'u'] as const;
export type Trigger = 'drive' | 'calm' | 'hue' | 'burst';
/** Every viewer command kind (the registry test checks each has a viewer entry). */
export const VIEWER_KINDS = ['look', 'vibe', 'vowel', 'next', 'vote', 'theme', 'more', 'genre', 'station', 'stations', 'looks', 'commands', 'nospotlight', 'spotlightok'] as const;
export type Command =
  | { kind: 'look'; id: string }
  | { kind: 'vibe'; vibe: Vibe }
  | { kind: 'vowel'; vowel: (typeof VOWELS)[number] }
  | { kind: 'next' }
  | { kind: 'vote'; choice: 1 | 2 | 3 | 4 }
  | { kind: 'theme' }
  /** A vote toward a genre in the blend (it leans the blend's weights; it never switches the genre outright). */
  | { kind: 'more'; q: string }
  /** !genre: the same gentle lean as !more (a vote toward a genre in the blend). */
  | { kind: 'genre'; q: string }
  /** An ozo fm station for the stream (synced stations only; a vote in a busy chat). */
  | { kind: 'station'; id: string }
  /** The lists, on stream for a few seconds and in a short chat reply. */
  | { kind: 'stations' } | { kind: 'looks' } | { kind: 'commands' }
  | { kind: 'nospotlight' }
  | { kind: 'spotlightok' };
export interface Look { id: string; name: string }

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');

/** A look by id or name: exact, then prefix, then contains. Only from the allowed list. */
export function findLook(q: string, looks: readonly Look[]): Look | null {
  const n = norm(q); if (n.length < 2) return null;
  const id = (l: Look) => norm(l.id.replace(/^folof:/, '')); // folof's stream looks answer to their bare preset id
  return looks.find((l) => id(l) === n || norm(l.id) === n || norm(l.name) === n)
    ?? looks.find((l) => norm(l.name).startsWith(n) || id(l).startsWith(n))
    ?? looks.find((l) => norm(l.name).includes(n)) ?? null;
}

/** One message to at most one command. Only text starting with ! counts; arguments must be from the allow-list. */
export function parseCommand(text: string, looks: readonly Look[]): Command | null {
  const t = text.trim();
  if (!t.startsWith('!') || t.length > 80) return null;
  const [head, ...rest] = t.slice(1).split(/\s+/);
  const arg = rest.join(' ').trim().toLowerCase();
  switch (head.toLowerCase()) {
    case 'look': { const l = findLook(arg, looks); return l ? { kind: 'look', id: l.id } : null; }
    case 'vibe': return (VIBES as readonly string[]).includes(arg) ? { kind: 'vibe', vibe: arg as Vibe } : null;
    case 'vowel': return (VOWELS as readonly string[]).includes(arg) ? { kind: 'vowel', vowel: arg as (typeof VOWELS)[number] } : null;
    case 'next': return { kind: 'next' };
    case 'vote': { const n = Number(arg); return n === 1 || n === 2 || n === 3 || n === 4 ? { kind: 'vote', choice: n } : null; }
    case 'theme': return { kind: 'theme' };
    // the words, kept only when they name a genre in either catalogue (the blend resolves them against the one playing)
    case 'station': { const st = findStation(arg); return st ? { kind: 'station', id: st.id } : null; }
    case 'stations': return { kind: 'stations' };
    case 'looks': return { kind: 'looks' };
    case 'commands': case 'help': return { kind: 'commands' };
    case 'genre': { const q = arg.replace(/[^a-z0-9 &-]/g, '').trim().slice(0, 32); return q && (findGenre(q) || findFmGenre(q)) ? { kind: 'genre', q } : null; }
    case 'more': { const q = arg.replace(/[^a-z0-9 &-]/g, '').trim().slice(0, 32); return q && (findGenre(q) || findFmGenre(q)) ? { kind: 'more', q } : null; }
    case 'nospotlight': return { kind: 'nospotlight' };
    case 'spotlightok': return { kind: 'spotlightok' };
    default: return null;
  }
}

// Emoji and keywords: no command needed. Each counts once per message.
const TRIGGERS: [Trigger, RegExp][] = [
  ['drive', /🔥|⚡|🚀|\b(drop|banger|hype|fire)\b/iu],
  ['calm', /🌙|😴|🌊|☁️|\b(chill|calm|relax|sleepy)\b/iu],
  ['hue', /💜|💙|💚|🩷|🌈/u],
  ['burst', /✨|🎉|🎊|💥|🙌/u],
];
export function triggers(text: string): Trigger[] {
  if (text.length > 300) text = text.slice(0, 300);
  return TRIGGERS.filter(([, rx]) => rx.test(text)).map(([k]) => k);
}

/** A cheap mood score for one message: -1 calm .. +1 drive (0 when it says nothing either way). */
export function moodScore(text: string): number {
  const t = triggers(text);
  return (t.includes('drive') ? 1 : 0) - (t.includes('calm') ? 1 : 0);
}

/** A command as the dashboard and log may show it: fixed words and ids only. */
export function describe(c: Command, looks: readonly Look[] = []): string {
  switch (c.kind) {
    case 'look': return `!look ${looks.find((l) => l.id === c.id)?.name ?? c.id}`;
    case 'vibe': return `!vibe ${c.vibe}`;
    case 'vowel': return `!vowel ${c.vowel}`;
    case 'next': return '!next';
    case 'vote': return `!vote ${c.choice}`;
    case 'theme': return '!theme';
    case 'more': return `!more ${c.q}`;
    case 'genre': return `!genre ${c.q}`;
    case 'station': return `!station ${c.id}`;
    case 'stations': return '!stations';
    case 'looks': return '!looks';
    case 'commands': return '!commands';
    case 'nospotlight': return '!nospotlight';
    case 'spotlightok': return '!spotlightok';
  }
}
