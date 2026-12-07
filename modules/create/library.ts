// What Create reads from your library, through the routes ozo already serves (modules/library, modules/credits):
// GET /api/sounds for the list, /api/audio?p= for the audio, POST /api/credits for each sound's credit and rights.
// Nothing here writes. When the server is not reachable, Create plays its own synth sounds only.

import type { Drum, PartId, SoundRef } from './song';

export interface LibSound { id: string; path: string; name: string; pool: string; source: string; kind: string; key: string; seconds: number | null; tags: string[] }
export interface Credit { library: string; maker: string; own: boolean; rights: string; file: string; line: string }

export const audioUrl = (s: Pick<SoundRef, 'path'>) => `/api/audio?p=${encodeURIComponent(s.path)}`;

/** The pools worth seeding from: approved sounds, staging, drum picks and resamples. */
const SOURCES = 'pool,staging,frommars,review,library';

export async function loadLibrary(signal?: AbortSignal): Promise<LibSound[]> {
  const r = await fetch(`/api/sounds?sources=${SOURCES}`, { signal });
  if (!r.ok) throw new Error(`the library answered ${r.status}`);
  const j = (await r.json()) as { sounds?: LibSound[] };
  if (!Array.isArray(j.sounds)) throw new Error('the library sent no sounds');
  // audio files only (racks and presets are not sounds a browser can play); long takes and whole songs are not
  // starting sounds; keep one-shots, loops and textures
  return j.sounds.filter((s) => s.path && /\.(wav|wave|aif|aiff|mp3|m4a|flac|ogg)$/i.test(s.path) && s.kind !== 'take' && s.kind !== 'long take' && !(s.seconds && s.seconds > 40));
}

export async function loadCredits(paths: string[]): Promise<Record<string, Credit>> {
  if (!paths.length) return {};
  const r = await fetch('/api/credits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths }) });
  if (!r.ok) throw new Error(`credits answered ${r.status}`);
  return r.json();
}

/** Where a library sound most likely belongs, from its kind and name. */
export type Slot = { part: 'beat'; drum: Drum } | { part: Exclude<PartId, 'beat'> };
export function suggestSlot(s: Pick<LibSound, 'kind' | 'name' | 'pool'>): Slot {
  const k = `${s.kind} ${s.name}`.toLowerCase();
  if (/kick|\bbd\b|bassdrum/.test(k)) return { part: 'beat', drum: 'kick' };
  if (/snare|clap|rim/.test(k)) return { part: 'beat', drum: 'snare' };
  if (/hat|cymbal|ride|shaker/.test(k)) return { part: 'beat', drum: 'hat' };
  if (/perc|\btoms?\b|conga|bongo|click/.test(k)) return { part: 'beat', drum: 'perc' };
  if (/bass|sub|reese|growl|808/.test(k)) return { part: 'bass' };
  if (/pad|chord|bloom|choir|string/.test(k)) return { part: 'chords' };
  if (/lead|pluck|bell|key|blip|arp/.test(k)) return { part: 'melody' };
  return { part: 'texture' };
}

export const slotKey = (s: Slot) => (s.part === 'beat' ? `beat:${s.drum}` : s.part);
export const SLOTS: { key: string; label: string; slot: Slot }[] = [
  { key: 'beat:kick', label: 'Beat: kick', slot: { part: 'beat', drum: 'kick' } },
  { key: 'beat:snare', label: 'Beat: snare', slot: { part: 'beat', drum: 'snare' } },
  { key: 'beat:hat', label: 'Beat: hats', slot: { part: 'beat', drum: 'hat' } },
  { key: 'beat:perc', label: 'Beat: little hits', slot: { part: 'beat', drum: 'perc' } },
  { key: 'bass', label: 'Bass', slot: { part: 'bass' } },
  { key: 'chords', label: 'Chords', slot: { part: 'chords' } },
  { key: 'melody', label: 'Melody', slot: { part: 'melody' } },
  { key: 'texture', label: 'Texture', slot: { part: 'texture' } },
];

export const toRef = (s: LibSound): SoundRef => ({ id: s.id, path: s.path, name: s.name, kind: s.kind, source: s.source });
