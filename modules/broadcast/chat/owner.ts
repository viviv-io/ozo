// Owner commands: the channel owner (and moderators, only if station.json allows) steers the stream from chat, at
// once, with no poll and no cooldown beyond a typo guard. Who counts as the owner is decided by the platform adapters
// from verified fields (Twitch IRC tags, YouTube's isChatOwner), never from a display name. Node-free (the page and the
// dashboard import the shapes). Fun, never punishing: nothing here times out, bans, deletes or puts anyone down, and
// no chat text reaches the screen except an allowed public name in a fixed friendly line, the !sing word (letters only)
// and the owner's own poll options (letters, numbers and spaces).
import { findLook, type Look } from './commands';
import { COMMANDS, FLASH_CAP_PER_S } from './registry';
import type { ThemeId } from '../layout';
import CARDS from './cards.json';

// ---------- the genres the station's Generate can play ----------
/** voices: a genre of Generate's voices layer (its station API's setGenre takes the id). Otherwise a mood of Generate's
 *  own, and also the fallback (mood plus an energy point) when the voices layer isn't on the page. */
export interface GenreOnAir { id: string; name: string; aliases: string[]; mood: string; energy: number | null; voices: boolean }
const V = (id: string, name: string, aliases: string[], mood: string, energy: number | null): GenreOnAir => ({ id, name, aliases, mood, energy, voices: true });
const M = (id: string, name: string, aliases: string[], mood: string, energy: number | null): GenreOnAir => ({ id, name, aliases, mood, energy, voices: false });
/** The voices layer's genres (a test keeps this list in step with modules/generate/voices/genres), then the moods. */
export const GENRES_ON_AIR: readonly GenreOnAir[] = [
  V('halftime', 'Halftime', ['half time', 'half-time', 'halfstep', '145'], 'written', 0.45),
  V('jungle', 'Jungle', ['junglist', '170'], 'euphoric', 0.92),
  V('dnb', 'Drum & bass', ['drum and bass', 'drum n bass', 'drumnbass', 'd&b', 'dnb jungle'], 'euphoric', 0.88),
  V('footwork', 'Footwork', ['juke', '160'], 'gritty', 0.85),
  V('keygen', 'Keygen', ['chiptune', 'chip tune', 'chip'], 'euphoric', 0.7),
  V('wave', 'Wave', ['wavey'], 'dark', 0.6),
  V('deep-dubstep', 'Deep dubstep', ['dubstep', 'deep dub', 'dub'], 'dark', 0.55),
  V('neurofunk', 'Neurofunk', ['neuro'], 'gritty', 0.9),
  V('future-garage', 'Future garage', ['garage', 'ukg', 'uk garage', '2step', '2 step'], 'dreamy', 0.5),
  V('ambient', 'Ambient', ['ambience'], 'calm', 0.1),
  V('lofi', 'Lo-fi', ['lo fi', 'lofi hiphop', 'lofi hip hop'], 'calm', 0.3),
  V('downtempo', 'Downtempo', ['down tempo', 'trip hop', 'triphop'], 'dreamy', 0.35),
  V('deephouse', 'Deep house', ['deep', 'house'], 'dreamy', 0.6),
  V('synthwave', 'Synthwave', ['retrowave', 'outrun'], 'euphoric', 0.6),
  V('acid', 'Acid house', ['acid', '303'], 'gritty', 0.7),
  V('techno', 'Techno', ['tekno'], 'dark', 0.75),
  V('trance', 'Trance', ['uplifting trance'], 'euphoric', 0.8),
  V('classical', 'Classical', ['orchestral'], 'calm', 0.25),
  V('cinematic', 'Cinematic', ['film', 'score', 'epic'], 'dreamy', 0.4),
  M('calm', 'Calm', ['chill', 'chillout', 'soft'], 'calm', null),
  M('dreamy', 'Dreamy', ['dream', 'washed', 'floaty'], 'dreamy', null),
  M('dark', 'Dark', ['heavy', 'murky'], 'dark', null),
  M('gritty', 'Gritty', ['dirty', 'crunchy', 'grime'], 'gritty', null),
  M('euphoric', 'Euphoric', ['rolling', 'happy', 'uplifting'], 'euphoric', null),
  M('texture', 'Texture', ['drone', 'floor', 'textural'], 'calm', 0.04),
];
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
function lev(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } }
  return d[b.length];
}
/** A genre by id, name or alias; then a prefix; then a close spelling (one typo in short words, two in long). */
export function findGenre(q: string): GenreOnAir | null {
  const n = norm(q); if (!n) return null;
  const keys = GENRES_ON_AIR.flatMap((g) => [g.id, g.name, ...g.aliases].map((k) => [norm(k), g] as const));
  const exact = keys.find(([k]) => k === n); if (exact) return exact[1];
  if (n.length >= 3) { const pre = keys.find(([k]) => k.startsWith(n)); if (pre) return pre[1]; }
  let best: GenreOnAir | null = null, bd = Infinity;
  for (const [k, g] of keys) { const dd = lev(n, k); if (dd < bd) { bd = dd; best = g; } }
  return bd <= (n.length >= 6 ? 2 : 1) ? best : null;
}

// ---------- allow-lists and sanitising ----------
export const RAIN_EMOJI = ['🔥', '💜', '✨', '🎉', '🌊', '🌙', '⚡', '🙌', '💙', '🚀', '🎶', '🌈', '⭐', '🍄', '👾'] as const;
/** A public chat name as it may appear on screen: letters, digits and _ only, up to 25 (Twitch's own rule). */
export const cleanName = (s: string) => s.normalize('NFKC').replace(/[^A-Za-z0-9_]/g, '').slice(0, 25);
/** The !sing word: letters only, 1-12. */
export const singWord = (s: string) => (/^[a-z]{1,12}$/i.test(s.trim()) ? s.trim().toLowerCase() : null);
/** An owner poll option: letters, numbers and spaces, 1-24. */
export const pollOption = (s: string) => { const t = s.normalize('NFKC').replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24); return t || null; };
// ---------- terminal cards (!card) ----------
export const CARD_MAX_LINES = 5, CARD_MAX_CHARS = 40;
export interface CardPreset { lines: string[]; big: string; name?: boolean }
export const CARD_PRESETS = CARDS.presets as Record<string, CardPreset>;
export const CARD_PROMPTS = CARDS.prompts as string[][];
/** Words a card never shows (it should read as a friendly terminal, never as breaking into anything). */
const CARD_BANNED = /crack|serial|patch|hack|warez|exploit|pwn|inject|bypass|keylog|trojan|virus/i;
const CARD_LINK = /:\/\/|www\.|\.(com|net|org|tv|io|gg|ly|me|co|fm|app|dev|xyz)\b/i;
/** One card line: letters, numbers, spaces and basic punctuation (others dropped), or an error. */
export function cardLine(raw: string): { ok: true; line: string } | { ok: false; error: string } {
  const t = raw.normalize('NFKC').replace(/[^A-Za-z0-9 .,:;!?'"()[\]\-+#$/>_=*&%·]/g, '').replace(/\s+/g, ' ').trim();
  if (raw.includes('@')) return { ok: false, error: 'no @mentions on a card' };
  if (CARD_LINK.test(raw)) return { ok: false, error: 'no links on a card' };
  if (CARD_BANNED.test(t)) return { ok: false, error: 'a card keeps to friendly words (no crack, serial, patch or hack)' };
  if (t.length > CARD_MAX_CHARS) return { ok: false, error: `card lines are up to ${CARD_MAX_CHARS} characters` };
  return { ok: true, line: t };
}
/** The !card argument: a preset name, "<text>" (the big line, with a short prompt above) or "<line> | ... | <BIG>".
 *  name: a chatter's name the controller must still check (the welcome preset), with {name} in big. */
export function parseCard(raw: string): { ok: true; lines: string[]; big: string; name: string | null } | { ok: false; error: string } {
  const r = raw.trim();
  if (!r) return { ok: false, error: `!card takes text, or one of: ${Object.keys(CARD_PRESETS).join(', ')}` };
  const [first, ...rest] = r.split(/\s+/), pre = !r.includes('|') ? CARD_PRESETS[first.toLowerCase()] : undefined;
  if (pre) {
    if (pre.name) { const n = cleanName((rest[0] ?? '').replace(/^@/, '')); if (n.length < 2) return { ok: false, error: `!card ${first.toLowerCase()} takes a chat name` }; return { ok: true, lines: pre.lines, big: pre.big, name: n }; }
    return { ok: true, lines: pre.lines, big: pre.big, name: null };
  }
  const parts = r.split('|').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, error: '!card takes text' };
  if (parts.length > CARD_MAX_LINES) return { ok: false, error: `a card has up to ${CARD_MAX_LINES} lines` };
  const out: string[] = [];
  for (const p of parts) { const c = cardLine(p); if (!c.ok) return c; if (c.line) out.push(c.line); }
  if (!out.length) return { ok: false, error: 'nothing left to show after cleaning' };
  const big = out.pop()!.toUpperCase();
  const lines = out.length ? out : CARD_PROMPTS[[...big].reduce((a, ch) => a + ch.charCodeAt(0), 0) % CARD_PROMPTS.length];
  return { ok: true, lines, big, name: null };
}

const NOTES: Record<string, number> = { c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3, e: 4, f: 5, 'f#': 6, gb: 6, g: 7, 'g#': 8, ab: 8, a: 9, 'a#': 10, bb: 10, b: 11 };
const THEME_IDS: readonly ThemeId[] = ['A', 'B', 'C', 'D', 'E', 'F'];

export type OwnerCommand =
  | { kind: 'genre'; id: string } | { kind: 'queue'; id: string } | { kind: 'genres' }
  | { kind: 'drop' } | { kind: 'build' } | { kind: 'breakdown' } | { kind: 'slowmo' } | { kind: 'double' } | { kind: 'rewind' } | { kind: 'skip' }
  | { kind: 'bpm'; bpm: number } | { kind: 'key'; tonic: number; mode: 'minor' | 'major'; label: string }
  | { kind: 'chip' } | { kind: 'keygen' } | { kind: 'vox'; style: string | null } | { kind: 'sing'; word: string }
  | { kind: 'look'; id: string } | { kind: 'theme'; id: ThemeId }
  | { kind: 'hyperspace' } | { kind: 'freeze' } | { kind: 'unfreeze' } | { kind: 'chaos'; seconds: number } | { kind: 'rain'; emoji: string } | { kind: 'confetti' }
  | { kind: 'spotlight'; name: string } | { kind: 'blackout' }
  | { kind: 'card'; lines: string[]; big: string; name: string | null }
  | { kind: 'lock' } | { kind: 'unlock' } | { kind: 'poll'; options: string[] } | { kind: 'marker'; note: string } | { kind: 'help' };
export type OwnerParse = { ok: true; cmd: OwnerCommand } | { ok: false; error: string } | null;

/** Every kind the parser can return (the registry test checks each has an owner entry). */
export const OWNER_KINDS = ['genre', 'queue', 'genres', 'drop', 'build', 'breakdown', 'slowmo', 'double', 'rewind', 'skip', 'bpm', 'key', 'chip', 'keygen', 'vox', 'sing', 'look', 'theme', 'hyperspace', 'freeze', 'unfreeze', 'chaos', 'rain', 'confetti', 'spotlight', 'card', 'blackout', 'lock', 'unlock', 'poll', 'marker', 'help'] as const;

/** An owner's message to one command, an error the dashboard shows (never the stream), or null (not an owner command). */
export function parseOwner(text: string, looks: readonly Look[]): OwnerParse {
  const t = text.trim();
  if (!t.startsWith('!') || t.length > 160) return null;
  const sp = t.slice(1).search(/\s/), head = (sp < 0 ? t.slice(1) : t.slice(1, sp + 1)).toLowerCase(), raw = sp < 0 ? '' : t.slice(sp + 2).trim(), arg = raw.toLowerCase();
  if (!COMMANDS.some((c) => c.who === 'owner' && c.name === head)) return null;
  const ok = (cmd: OwnerCommand): OwnerParse => ({ ok: true, cmd }), no = (error: string): OwnerParse => ({ ok: false, error });
  switch (head) {
    case 'genre': case 'queue': { const g = findGenre(arg); return g ? ok({ kind: head, id: g.id }) : no(`no genre "${arg.slice(0, 20)}": try !genres`); }
    case 'genres': case 'drop': case 'build': case 'breakdown': case 'slowmo': case 'double': case 'rewind': case 'skip': case 'chip': case 'keygen':
    case 'hyperspace': case 'freeze': case 'unfreeze': case 'confetti': case 'blackout': case 'lock': case 'unlock': case 'help':
      return ok({ kind: head } as OwnerCommand);
    case 'bpm': { const n = Number(arg); return Number.isInteger(n) && n >= 60 && n <= 180 ? ok({ kind: 'bpm', bpm: n }) : no('!bpm takes a whole number from 60 to 180'); }
    case 'key': {
      const m = /^([a-g])\s*(#|b|sharp|flat)?\s*(m|min|minor|maj|major)?$/.exec(arg.replace(/\s+/g, ' ').trim());
      if (!m) return no('!key takes a note and minor or major, like !key f# minor');
      const acc = m[2] === 'sharp' ? '#' : m[2] === 'flat' ? 'b' : m[2] ?? '', tonic = NOTES[m[1] + acc];
      if (tonic === undefined) return no('!key: no such note');
      const mode = m[3] && m[3].startsWith('maj') ? 'major' : 'minor';
      return ok({ kind: 'key', tonic, mode, label: `${m[1].toUpperCase()}${acc} ${mode}` });
    }
    case 'vox': return ok({ kind: 'vox', style: arg ? arg.replace(/[^a-z0-9_-]/g, '').slice(0, 40) || null : null });
    case 'sing': { const w = singWord(raw); return w ? ok({ kind: 'sing', word: w }) : no('!sing takes one word: letters only, up to 12'); }
    case 'look': { const l = findLook(arg, looks); return l ? ok({ kind: 'look', id: l.id }) : no(`no look "${arg.slice(0, 20)}" on air`); }
    case 'theme': { const id = arg.toUpperCase() as ThemeId; return THEME_IDS.includes(id) ? ok({ kind: 'theme', id }) : no('!theme takes A to F'); }
    case 'chaos': { const n = arg ? Number(arg) : 10; return Number.isInteger(n) && n >= 1 && n <= 30 ? ok({ kind: 'chaos', seconds: n }) : no('!chaos takes 1 to 30 seconds'); }
    case 'rain': { const e = raw.replace(/️/g, ''); const hit = RAIN_EMOJI.find((x) => x.replace(/️/g, '') === e); return hit ? ok({ kind: 'rain', emoji: hit }) : no(`!rain takes one of ${RAIN_EMOJI.join(' ')}`); }
    case 'card': { const c = parseCard(raw); return c.ok ? ok({ kind: 'card', lines: c.lines, big: c.big, name: c.name }) : no(c.error); }
    case 'spotlight': { const n = cleanName(raw.replace(/^@/, '')); return n.length >= 2 ? ok({ kind: 'spotlight', name: n }) : no('!spotlight takes a chat name'); }
    case 'poll': { const opts = raw.split('|').map(pollOption); return opts.length >= 2 && opts.length <= 4 && opts.every(Boolean) ? ok({ kind: 'poll', options: opts as string[] }) : no('!poll takes 2 to 4 options split by |, letters, numbers and spaces'); }
    case 'marker': { const note = raw.replace(/[\u0000-\u001f]/g, '').slice(0, 60); return ok({ kind: 'marker', note }); }
  }
  return null;
}

/** The friendly shout-out lines: fixed, picked by the name so it is stable. Only the name is from chat. */
export const SPOTLIGHT_LINES = ['thanks for tuning in', 'glad you are here', 'keeping the signal warm', 'part of the frequency', 'thanks for the vibes'];
export const spotlightLine = (name: string) => SPOTLIGHT_LINES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % SPOTLIGHT_LINES.length];

/** The flash cap: at most FLASH_CAP_PER_S flashes in any rolling second. take() says whether one more may happen now. */
export class FlashGate {
  private at: number[] = [];
  constructor(readonly perSecond = FLASH_CAP_PER_S) {}
  take(now: number): boolean {
    this.at = this.at.filter((t) => now - t < 1000);
    if (this.at.length >= this.perSecond) return false;
    this.at.push(now); return true;
  }
}

/** What the owner did, as the stream and the dashboard show it: a toast (fixed words, the genre or look name, or an
 *  allowed name). Never a path, a machine or a personal name. */
export function ownerToast(c: OwnerCommand, looks: readonly Look[] = []): string {
  const g = (id: string) => GENRES_ON_AIR.find((x) => x.id === id)?.name.toLowerCase() ?? id;
  switch (c.kind) {
    case 'genre': return `genre → ${g(c.id)}`;
    case 'queue': return `up next → ${g(c.id)}`;
    case 'genres': return 'genres';
    case 'bpm': return `bpm → ${c.bpm}`;
    case 'key': return `key → ${c.label}`;
    case 'look': return `look → ${looks.find((l) => l.id === c.id)?.name ?? c.id}`;
    case 'theme': return `theme → ${c.id}`;
    case 'chaos': return `chaos · ${c.seconds}s`;
    case 'rain': return `${c.emoji} rain`;
    case 'sing': return `vovov sings "${c.word}"`;
    case 'vox': return 'vovov joins in';
    case 'spotlight': return `spotlight → ${c.name}`;
    case 'card': return `card → ${c.big}`;
    case 'poll': return 'poll: the owner asks';
    case 'marker': return 'marker dropped';
    case 'lock': return 'locked: the owner is steering';
    case 'unlock': return 'unlocked: chat steers again';
    case 'help': return '';
    default: return c.kind === 'keygen' ? 'chipped by viviv' : c.kind;
  }
}
/** Commands the stream doesn't show a toast for (dashboard only). */
export const QUIET = new Set<OwnerCommand['kind']>(['help', 'marker', 'card']);
