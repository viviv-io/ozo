// sing(word): a viewer's word, made safe and turned into vovov syllables. Letters only, short, no links, no
// numbers, nothing on the blocklist (checked after undoing leetspeak and repeated letters). Pure script.
import { normaliseSyllable } from '../../vox/vowelSpace';

export const MAX_WORDS = 3;
export const MAX_LETTERS = 16;
export const MAX_SYLLABLES = 8;

/** Stems that are never sung (profanity and slurs). Matched inside words after normalising. */
const BLOCK = [
  'fuck', 'shit', 'cunt', 'bitch', 'whore', 'slut', 'cock', 'dick', 'pussy', 'penis', 'vagina', 'porn', 'sex',
  'rape', 'nazi', 'hitler', 'kkk', 'nigg', 'nigga', 'fag', 'dyke', 'tranny', 'retard', 'chink', 'kike', 'gook',
  'wetback', 'paki', 'suicide', 'jizz', 'twat', 'wank', 'bastard', 'asshole', 'molest', 'pedo',
];
const LEET: Readonly<Record<string, string>> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };

export type SingResult = { ok: true; words: string[]; text: string; syllables: string[] } | { ok: false; reason: string };

/** Cleans a typed word (or up to three); refuses links, numbers, long input and anything blocked. */
export function sanitiseWord(input: string): SingResult {
  const raw = String(input ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  if (!raw) return { ok: false, reason: 'nothing to sing' };
  if (/https?:|www\.|\.(com|net|org|tv|gg|io)\b|@\w/.test(raw)) return { ok: false, reason: 'no links' };
  // Undo leetspeak and squash repeats before the blocklist, so "sh1iit" can't slip through.
  const unleet = raw.replace(/[013457@$!]/g, (c) => LEET[c] ?? c);
  const squash = unleet.replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1');
  const letters = unleet.replace(/[^a-z]/g, '');
  const sq = (b: string) => b.replace(/(.)\1+/g, '$1');
  if (BLOCK.some((b) => letters.includes(b) || (sq(b).length >= 3 && squash.includes(sq(b))))) return { ok: false, reason: 'not that word' };
  if (/[0-9]/.test(raw)) return { ok: false, reason: 'letters only' };
  const words = raw.split(/[\s,.;:!?'"-]+/).map((w) => w.replace(/[^a-z]/g, '')).filter(Boolean).slice(0, MAX_WORDS);
  if (!words.length) return { ok: false, reason: 'letters only' };
  if (words.some((w) => w.length > MAX_LETTERS)) return { ok: false, reason: 'too long' };
  const syllables = words.flatMap(wordToSyllables).slice(0, MAX_SYLLABLES);
  if (!syllables.length) return { ok: false, reason: 'nothing to sing' };
  return { ok: true, words, text: words.join(' '), syllables };
}

/** Letters to vovov's consonants (its set: h m n l w y d b g t p k x s z sh ch f). */
const ONSET: [RegExp, string][] = [
  [/^sh/, 'sh'], [/^ch/, 'ch'], [/^th/, 't'], [/^ph/, 'f'], [/^ck/, 'k'], [/^qu/, 'k'], [/^wh/, 'w'], [/^j/, 'ch'],
  [/^c/, 'k'], [/^q/, 'k'], [/^x/, 'k'], [/^v/, 'b'], [/^r/, 'l'], [/^[hmnlwydbgtpksfz]/, ''],
];
/** Vowel spellings to vovov's vowel names, longest first. */
const VOWELS: [string, string][] = [
  ['ee', 'ee'], ['ea', 'ee'], ['oo', 'oo'], ['ou', 'ah>oo'], ['ow', 'ah>oo'], ['ai', 'eh>ee'], ['ay', 'eh>ee'], ['oi', 'oh>ee'],
  ['oy', 'oh>ee'], ['ie', 'ah>ee'], ['au', 'aw'], ['a', 'ah'], ['e', 'eh'], ['i', 'ee'], ['o', 'oh'], ['u', 'oo'], ['y', 'ee'],
];

const vowelStart = (s: string): boolean => /^[aeiou]/.test(s) || (/^y/.test(s) && !/^y[aeiou]/.test(s));

function takeConsonant(s: string): { c: string; rest: string } | null {
  for (const [re, to] of ONSET) {
    const m = re.exec(s);
    if (m) return { c: to || m[0], rest: s.slice(m[0].length) };
  }
  return null;
}

/** One word to syllables like "h:eh:" "l:oh:": onset consonant, vowels, and a coda when consonants pile up. */
export function wordToSyllables(word: string): string[] {
  let s = word.toLowerCase().replace(/[^a-z]/g, '');
  // A silent final e ("time", "make"): drop it, so the consonant before it closes the syllable.
  if (/[aeiouy][^aeiouy]e$/.test(s) && s.length > 3) s = s.slice(0, -1);
  const out: { on: string; v: string; co: string }[] = [];
  while (s) {
    let on = '';
    // Leading consonants: the last is the onset; with two or more, the first closes the previous syllable.
    const cons: string[] = [];
    while (s && !vowelStart(s)) {
      const c = takeConsonant(s);
      if (!c) { s = s.slice(1); continue; }
      cons.push(c.c);
      s = c.rest;
    }
    if (cons.length) {
      on = cons[cons.length - 1]!;
      if (cons.length > 1 && out.length && !out[out.length - 1]!.co) out[out.length - 1]!.co = cons[0]!;
    }
    const v = VOWELS.find(([sp]) => s.startsWith(sp));
    if (!v) {
      // Consonants at the end: the last syllable's coda (or a hummed "m" alone).
      if (out.length && on && !out[out.length - 1]!.co) out[out.length - 1]!.co = on;
      else if (!out.length && on) out.push({ on, v: 'uh', co: '' });
      break;
    }
    s = s.slice(v[0].length);
    out.push({ on, v: v[1], co: '' });
  }
  const list: string[] = [];
  for (const x of out) {
    for (const t of [`${x.on}:${x.v}:${x.co}`, `${x.on}:${x.v}:`, `:${x.v}:`]) {
      try { list.push(normaliseSyllable(t)); break; } catch { /* try a simpler spelling */ }
    }
  }
  return list;
}
