// Which instrument plays ozo fm's lead and arps (the lead-variety experiment, 7 Dec 2026).
//
// Why: pipip (the NES-style chip) used to be the lead and arp voice in every genre, so many stations had the same
// chiptune vibe. The chiptune genres sound right on it (see CHIP_GENRES below and the note in README of this change),
// so there it stays, byte for byte. Every other genre gets a voice from ozo's other synth engines, drawn by genre
// weight and fixed per station seed: the same station always picks the same voice for the same genre.
//
// Pure (no audio, no DOM) and it never touches the composer's random stream, so the notes written are the same.
import type { Blend } from './genres';
import { lead } from './genres';

/** The engines a lead can run on: all hosted in the page's one AudioContext as the pads are (hostIn, noteOn at a time). */
export type LeadEngine = 'fm' | 'three-osc' | 'wavetable' | 'additive';
export interface LeadVoice { id: string; engine: LeadEngine; preset: string; /** Engine volume (the pads use 0.36). */ volume: number }

/** The voices, by id. Presets are the engines' own. */
export const LEAD_VOICES: Record<string, LeadVoice> = {
  'ziriz-tine': { id: 'ziriz-tine', engine: 'fm', preset: 'Tine Keys', volume: 0.34 },
  'ziriz-bell': { id: 'ziriz-bell', engine: 'fm', preset: 'Lantern Bell', volume: 0.32 },
  'ziriz-pluck': { id: 'ziriz-pluck', engine: 'fm', preset: 'Ice Pluck', volume: 0.34 },
  'ziriz-brass': { id: 'ziriz-brass', engine: 'fm', preset: 'Brass Stab', volume: 0.3 },
  'wawaw-brass': { id: 'wawaw-brass', engine: 'three-osc', preset: 'Brass Lead', volume: 0.3 },
  'wawaw-pluck': { id: 'wawaw-pluck', engine: 'three-osc', preset: 'Rubber Pluck', volume: 0.32 },
  'tabat-keys': { id: 'tabat-keys', engine: 'wavetable', preset: 'Morph Keys', volume: 0.32 },
  'humuh-hollow': { id: 'humuh-hollow', engine: 'additive', preset: 'Hollow Lead', volume: 0.32 },
  'humuh-bell': { id: 'humuh-bell', engine: 'additive', preset: 'Stretched Bell', volume: 0.3 },
  'humuh-organ': { id: 'humuh-organ', engine: 'additive', preset: 'Drawbar Organ', volume: 0.3 },
};

/** Genres that really are chip: pipip leads them, unchanged. */
export const CHIP_GENRES: ReadonlySet<string> = new Set(['chiptune-keygen-tracker', 'hyperpop']);
/** A blend with this much weight in chip genres keeps pipip. */
export const CHIP_KEEP = 0.4;

type W = readonly (readonly [string, number])[];
/** Weighted voices per family; a genre may override (GENRE_VOICES). */
const FAMILY_VOICES: Record<string, W> = {
  'techno / house': [['wawaw-brass', 3], ['tabat-keys', 3], ['ziriz-tine', 2], ['ziriz-pluck', 1]],
  'bass music': [['wawaw-brass', 4], ['tabat-keys', 3], ['ziriz-brass', 2]],
  'breaks / jungle / DnB': [['ziriz-tine', 3], ['wawaw-pluck', 3], ['tabat-keys', 2], ['humuh-hollow', 1]],
  'IDM / glitch': [['ziriz-bell', 4], ['ziriz-pluck', 3], ['humuh-bell', 2]],
  'ambient / drone': [['humuh-hollow', 4], ['humuh-bell', 3], ['ziriz-bell', 2]],
  'hip-hop / beat scene': [['ziriz-tine', 5], ['tabat-keys', 3], ['humuh-organ', 1]],
  'synthwave / vapor': [['wawaw-brass', 4], ['tabat-keys', 3], ['humuh-hollow', 2]],
  'UKG / 2-step': [['ziriz-tine', 3], ['tabat-keys', 3], ['humuh-organ', 2], ['wawaw-pluck', 1]],
  'trance / psy': [['wawaw-brass', 4], ['tabat-keys', 3], ['ziriz-pluck', 1]],
  'dub / reggae / dancehall': [['humuh-organ', 4], ['ziriz-tine', 3], ['wawaw-pluck', 1]],
  'footwork / juke': [['ziriz-pluck', 3], ['tabat-keys', 3], ['wawaw-pluck', 2]],
  'jazz-adjacent': [['ziriz-tine', 5], ['humuh-organ', 2], ['tabat-keys', 2]],
  'world rhythms': [['ziriz-bell', 3], ['humuh-organ', 2], ['wawaw-pluck', 2], ['ziriz-tine', 2]],
  others: [['wawaw-brass', 2], ['ziriz-brass', 2], ['tabat-keys', 2], ['humuh-hollow', 1]],
};
/** Genres whose character says more than their family. */
const GENRE_VOICES: Record<string, W> = {
  'gamelan-voices': [['ziriz-bell', 5], ['humuh-bell', 3]],
  'dub-techno': [['tabat-keys', 4], ['humuh-hollow', 3], ['ziriz-tine', 1]],
  'house-deep-house': [['tabat-keys', 4], ['ziriz-tine', 4], ['humuh-organ', 1]],
  'acid-lines': [['wawaw-brass', 4], ['wawaw-pluck', 2]],
  'melodic-dubstep': [['wawaw-brass', 4], ['tabat-keys', 4]],
  'future-bass': [['wawaw-brass', 4], ['tabat-keys', 4]],
  'liquid-dnb': [['ziriz-tine', 4], ['humuh-hollow', 2], ['tabat-keys', 2]],
  'witch-house': [['humuh-hollow', 3], ['ziriz-bell', 3]],
  'ambient-glitch': [['ziriz-bell', 4], ['humuh-bell', 3]],
  'vaporwave': [['ziriz-tine', 3], ['humuh-hollow', 3], ['wawaw-brass', 2]],
  'k-pop-vocals': [['wawaw-brass', 3], ['tabat-keys', 3], ['ziriz-pluck', 2]],
};

/** 32-bit hash of the seed and a name, as 0..1: the same inputs, the same voice, on every device. */
export function hash01(seed: number, name: string): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  for (let i = 0; i < name.length; i++) { h = Math.imul(h ^ name.charCodeAt(i), 0x85ebca6b) >>> 0; h ^= h >>> 13; }
  h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** The lead voice for a blend under a station's seed: undefined means pipip (chip genres, unchanged). */
export function pickLead(b: Blend, seed: number): LeadVoice | undefined {
  const chipW = b.weights.reduce((a, x) => a + (CHIP_GENRES.has(x.genre.id) ? x.w : 0), 0);
  if (chipW >= CHIP_KEEP) return undefined;
  const g = lead(b);
  if (CHIP_GENRES.has(g.id)) return undefined;
  const w = GENRE_VOICES[g.id] ?? FAMILY_VOICES[g.family] ?? FAMILY_VOICES.others!;
  const total = w.reduce((a, [, n]) => a + n, 0);
  let r = hash01(seed, g.id) * total;
  for (const [id, n] of w) { if (r < n) return LEAD_VOICES[id]; r -= n; }
  return LEAD_VOICES[w[w.length - 1]![0]];
}
