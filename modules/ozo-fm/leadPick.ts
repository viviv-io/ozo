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
import { activeTune, builtinSide, verdictWeight } from './leadTune';
import { PRESETS as FM_PRESETS } from '../synths/fm/params';
import { PRESETS as OSC3_PRESETS } from '../synths/three-osc/params';
import { PRESETS as WT_PRESETS } from '../synths/wavetable/params';
import { PRESETS as ADD_PRESETS } from '../synths/additive/params';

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

/** The lead bus's gain in the fm engine, before its headroom (0.62 until 8 Dec 2026, the chip bus's; now about 2 dB
 *  under it, so a swapped-in lead and its arps sit inside the mix rather than on top). */
export const LEAD_BUS_GAIN = 0.5;

export const ENGINE_LABEL: Record<LeadEngine, string> = { fm: 'ziriz (FM)', 'three-osc': 'wawaw (three-osc)', wavetable: 'tabat (wavetable)', additive: 'humuh (additive)' };
const ENGINE_PRESETS: Record<LeadEngine, readonly { name: string }[]> = { fm: FM_PRESETS, 'three-osc': OSC3_PRESETS, wavetable: WT_PRESETS, additive: ADD_PRESETS };

/** A voice by id: a curated one above, or any preset of the four engines as `engine:Preset name` (the tuning overlay's
 *  catalog), at a middling engine volume. Unknown ids give undefined. */
export function voiceFor(id: string): LeadVoice | undefined {
  const v = LEAD_VOICES[id];
  if (v) return v;
  const i = id.indexOf(':');
  const engine = id.slice(0, i) as LeadEngine;
  const preset = id.slice(i + 1);
  return i > 0 && ENGINE_PRESETS[engine]?.some((p) => p.name === preset) ? { id, engine, preset, volume: 0.32 } : undefined;
}
/** Every voice the overlay can offer: the curated ones first, then each engine's presets. */
export function voiceCatalog(): LeadVoice[] {
  const out: LeadVoice[] = Object.values(LEAD_VOICES);
  for (const e of Object.keys(ENGINE_PRESETS) as LeadEngine[]) for (const p of ENGINE_PRESETS[e]) { const id = `${e}:${p.name}`; if (!out.some((v) => v.engine === e && v.preset === p.name)) out.push(voiceFor(id)!); }
  return out;
}
/** A voice in words: "Tine Keys · ziriz". */
export const voiceName = (v: LeadVoice): string => `${v.preset} · ${ENGINE_LABEL[v.engine].split(' ')[0]}`;

/** Genres that really are chip: pipip leads them, unchanged. */
export const CHIP_GENRES: ReadonlySet<string> = new Set(['chiptune-keygen-tracker', 'hyperpop', 'chip-metal', 'chip-deathcore', 'chip-gabber', 'chip-hardcore', 'acid-blast', 'acid-chug', 'chip-swing', 'chip-jump', 'chip-amen', 'chip-rinse', 'chip-dembow', 'chip-baile']);
/** A blend with this much weight in chip genres keeps pipip. */
export const CHIP_KEEP = 0.4;

type W = readonly (readonly [string, number])[];
/** Weighted voices per family; a genre may override (GENRE_VOICES). */
export const FAMILY_VOICES: Record<string, W> = {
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
  'swing / big band': [['ziriz-brass', 5], ['wawaw-brass', 4], ['humuh-organ', 2], ['ziriz-tine', 1]],
  'world rhythms': [['ziriz-bell', 3], ['humuh-organ', 2], ['wawaw-pluck', 2], ['ziriz-tine', 2]],
  'vox / dream': [['humuh-hollow', 5], ['humuh-bell', 3], ['ziriz-bell', 2]],
  'hypno / trance': [['humuh-hollow', 5], ['humuh-bell', 4], ['ziriz-bell', 2]],
  others: [['wawaw-brass', 2], ['ziriz-brass', 2], ['tabat-keys', 2], ['humuh-hollow', 1]],
};
/** Genres whose character says more than their family. */
export const GENRE_VOICES: Record<string, W> = {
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
  'swing-era': [['ziriz-brass', 5], ['wawaw-brass', 4], ['humuh-organ', 2]],
  'big-band': [['wawaw-brass', 5], ['ziriz-brass', 4], ['humuh-organ', 2]],
};

/** 32-bit hash of the seed and a name, as 0..1: the same inputs, the same voice, on every device. */
export function hash01(seed: number, name: string): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  for (let i = 0; i < name.length; i++) { h = Math.imul(h ^ name.charCodeAt(i), 0x85ebca6b) >>> 0; h ^= h >>> 13; }
  h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** What the tuning overlay changes (saved per machine by leadPoolsStore.ts): chip genres, and a weighted pool per genre. */
export interface LeadPools { chip?: string[]; pools?: Record<string, [string, number][]> }
let tuned: LeadPools = {};
/** Use these settings from the next phrase written (null: the built-in ones). */
export function setLeadPools(p: LeadPools | null): void { tuned = p ? { chip: p.chip, pools: p.pools } : {}; }
export const leadPools = (): LeadPools => tuned;
/** The pool overrides in force: none while the Instruments panel's A/B sits on the built-in side. */
const pools = (): LeadPools => (builtinSide() ? {} : tuned);
/** Whether a genre keeps pipip (the built-in chip genres, unless the settings say otherwise). */
export const isChipGenre = (id: string): boolean => { const p = pools(); return p.chip ? p.chip.includes(id) : CHIP_GENRES.has(id); };
/** A genre's weighted pool: the settings', else the built-in genre, else the family's. */
export function poolFor(g: { id: string; family: string }): [string, number][] {
  const w = pools().pools?.[g.id] ?? GENRE_VOICES[g.id] ?? FAMILY_VOICES[g.family] ?? FAMILY_VOICES.others!;
  return w.map(([id, n]) => [id, n]);
}
/** Whether a genre's pool or chip flag differs from the built-in. */
export const isTuned = (id: string): boolean => !!tuned.pools?.[id] || (!!tuned.chip && tuned.chip.includes(id) !== CHIP_GENRES.has(id));

/** The lead voice for a blend under a station's seed: undefined means pipip (chip genres, unchanged). */
export function pickLead(b: Blend, seed: number): LeadVoice | undefined {
  const tn = activeTune();
  // A voice forced for this station (the Instruments panel): that voice, or pipip, whatever the genre.
  if (tn?.lead) return tn.lead === 'pipip' ? undefined : voiceFor(tn.lead);
  // pipip dropped (the stream cockpit's blocked voices): chip genres draw from their pool like the rest
  const chipOk = verdictWeight(tn, 'pipip', 1) > 0;
  const chipW = b.weights.reduce((a, x) => a + (isChipGenre(x.genre.id) ? x.w : 0), 0);
  if (chipOk && chipW >= CHIP_KEEP) return undefined;
  const g = lead(b);
  if (chipOk && isChipGenre(g.id)) return undefined;
  const w = poolFor(g).map(([id, n]) => [id, verdictWeight(tn, id, n)] as [string, number]).filter(([id, n]) => n > 0 && voiceFor(id));
  // an emptied pool leaves the lead to pipip, or (pipip dropped too) to the first voice not dropped
  if (!w.length) return chipOk ? undefined : Object.values(LEAD_VOICES).find((v) => verdictWeight(tn, v.id, 1) > 0);
  const total = w.reduce((a, [, n]) => a + n, 0);
  let r = hash01(seed, g.id) * total;
  for (const [id, n] of w) { if (r < n) return voiceFor(id); r -= n; }
  return voiceFor(w[w.length - 1]![0]);
}
