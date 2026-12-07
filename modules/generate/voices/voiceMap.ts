// The per-genre voice map (voiceMap.json): which engine and preset plays each part. Data, not code.
import MAP from './voiceMap.json';
import { ALLOWED, specProblems } from './catalog';
import { GENRE_IDS } from './genres';
import { PARTS, type PartId, type VoiceSpec } from './types';

export type GenreVoices = Partial<Record<PartId, VoiceSpec>> & { match?: 'genre' | 'stand-in' | 'none' };
export interface VoiceMap { about?: string; default: Record<PartId, VoiceSpec>; genres: Record<string, GenreVoices> }

export const VOICE_MAP = MAP as unknown as VoiceMap;

/** The voice each part takes in a genre: the genre's own entry, else the default. */
export function voicesFor(genre: string | null, map: VoiceMap = VOICE_MAP): Record<PartId, VoiceSpec> {
  const g = (genre && map.genres[genre]) || {};
  const out = {} as Record<PartId, VoiceSpec>;
  for (const p of PARTS) out[p] = (g as GenreVoices)[p] ?? map.default[p];
  return out;
}

/** Everything wrong with a map: unknown genres, parts an engine can't play, presets and params that don't exist. */
export function mapProblems(map: VoiceMap = VOICE_MAP, paramIds?: Parameters<typeof specProblems>[2]): string[] {
  const out: string[] = [];
  for (const p of PARTS) {
    if (!map.default[p]) out.push(`default: no ${p}`);
    else out.push(...specProblems(p, map.default[p], paramIds).map((x) => `default ${x}`));
  }
  for (const [g, v] of Object.entries(map.genres)) {
    if (!GENRE_IDS.includes(g)) out.push(`${g}: not one of Generate's genres`);
    for (const [k, spec] of Object.entries(v)) {
      if (k === 'match') continue;
      if (!(k in ALLOWED)) { out.push(`${g}: unknown part ${k}`); continue; }
      out.push(...specProblems(k as PartId, spec as VoiceSpec, paramIds).map((x) => `${g} ${x}`));
    }
  }
  return out;
}
