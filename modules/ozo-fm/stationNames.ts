// Names and glyphs for new stations, suggested from what the stations already are (8 Dec 2026, the owner: "auto generate
// icons and names for these based off what we have"). Pure; stationNames.test.ts runs it.
//
// The house style, read off the shipped titles ("Garage nights", "Amen rinse", "Warp field", "Pixel pop", "Low
// pressure", "Neon dusk", "Dust and tape"): two words in sentence case, a scene or sound word and then a time, place,
// weather or motion word, short enough for a tile; two ideas of the station meeting (Pixel pop: the chip and the pop),
// often with a sound shared between them. A new name never reuses a word another station's title has.
// Glyphs: the existing line and pixel glyphs (glyphs.ts) each draw a motif; a new station's glyph is drawn from the
// motifs its tags point at (Pulse pit: Pixel pop's chip and Amen rinse's bolt).
import { STATIONS } from './stations';

/** Words per tag: heads (the sound or scene) and tails (time, place, weather, motion). */
export const LEXICON: Readonly<Record<string, { head: readonly string[]; tail: readonly string[] }>> = {
  chiptune: { head: ['Pulse', 'Pixel', 'Bit', 'Cartridge'], tail: ['bits', 'pop', 'level'] },
  metal: { head: ['Iron', 'Riff', 'Blast'], tail: ['pit', 'riff', 'storm'] },
  deathcore: { head: ['Grave', 'Doom'], tail: ['pit', 'drop', 'grave'] },
  fast: { head: ['Blast', 'Rapid'], tail: ['rush', 'run'] },
  heavy: { head: ['Heavy', 'Low'], tail: ['weight', 'pressure'] },
  dark: { head: ['Black', 'Night'], tail: ['hours', 'nights'] },
  ambient: { head: ['Slow', 'Still'], tail: ['tide', 'air'] },
  dub: { head: ['Deep', 'Echo'], tail: ['chamber', 'dubby'] },
  house: { head: ['Sunday', 'Warehouse'], tail: ['house', 'floor'] },
  techno: { head: ['Night', 'Steel'], tail: ['shift', 'loop'] },
  breaks: { head: ['Broken', 'Amen'], tail: ['glass', 'rinse'] },
  retro: { head: ['Neon', 'Chrome'], tail: ['dusk', 'drive'] },
  swing: { head: ['Swing', 'Brass', 'Parlour'], tail: ['swing', 'band', 'horn'] },
};

/** The motif each shipped glyph draws, as tags (glyphs.ts): what a new glyph can borrow. */
export const GLYPH_MOTIFS: Readonly<Record<string, readonly string[]>> = {
  'pixel-pop': ['chiptune', 'game'],
  'amen-rinse': ['fast', 'breaks', 'metal', 'deathcore'],
  'low-pressure': ['heavy', 'bass', 'deathcore'],
  'night-shift': ['techno', 'four'],
  'neon-dusk': ['retro', 'synthwave'],
  'broken-glass': ['breaks', 'glitch'],
  'warp-field': ['glitch', 'warp'],
  'deep-and-dubby': ['dub', 'echo'],
  'slow-tide': ['ambient', 'slow'],
  'garage-nights': ['dark', 'night', 'garage'],
  'dust-and-tape': ['jazz', 'tape'],
  'retro-swing': ['swing', 'retro', 'jazz'],
};

const words = (title: string) => title.toLowerCase().split(/\s+/).filter((w) => w !== 'and');
/** Every word the station titles already use. */
export const takenWords = (titles: readonly string[] = STATIONS.map((s) => s.title)): Set<string> => new Set(titles.flatMap(words));

export interface NameIdea { title: string; id: string; score: number; from: [string, string] }

/**
 * Name ideas for tags, best first: every head from one tag with a tail from another (or the same) tag, in the house
 * style, none reusing a taken word. Scored: two different tags meeting (+2), a shared first sound (+1, Pixel pop),
 * a tile-length title of 8 to 14 characters (+1). Ties keep the tags' order. Deterministic.
 */
export function suggestNames(tags: readonly string[], titles: readonly string[] = STATIONS.map((s) => s.title)): NameIdea[] {
  const taken = takenWords(titles), seen = new Set<string>(), out: NameIdea[] = [];
  const known = tags.filter((t) => LEXICON[t]);
  for (const a of known) for (const head of LEXICON[a]!.head) for (const b of known) for (const tail of LEXICON[b]!.tail) {
    if (head.toLowerCase() === tail || taken.has(head.toLowerCase()) || taken.has(tail)) continue;
    const title = `${head} ${tail}`;
    if (seen.has(title)) continue;
    seen.add(title);
    const score = (a !== b ? 2 : 0) + (head[0]!.toLowerCase() === tail[0] ? 1 : 0) + (title.length >= 8 && title.length <= 14 ? 1 : 0);
    out.push({ title, id: title.toLowerCase().replace(/\s+/g, '-'), score, from: [a, b] });
  }
  return out.map((x, i) => ({ x, i })).sort((p, q) => q.x.score - p.x.score || p.i - q.i).map((p) => p.x);
}

/** The shipped glyphs to draw a new one from, best first (by how many tags their motif shares). */
export function suggestGlyphs(tags: readonly string[]): string[] {
  return Object.entries(GLYPH_MOTIFS).map(([id, m], i) => ({ id, i, n: m.filter((t) => tags.includes(t)).length }))
    .filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.id);
}
