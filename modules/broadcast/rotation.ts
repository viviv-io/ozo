// Rotation: what plays next on the station. Pure (tested). His songs come round at least every `songEveryMin`
// minutes, Generate fills the gaps, nothing repeats within `noRepeatHours`, and favourites are weighted up.

export interface RotSettings { songEveryMin: number; fillMin: number; noRepeatHours: number; favouriteWeight: number }
export const ROT_DEFAULTS: RotSettings = { songEveryMin: 15, fillMin: 6, noRepeatHours: 3, favouriteWeight: 3 };
export interface RotTrack { id: string; seconds: number; favourite: boolean }
export interface Play { id: string; t: number }
export type Slot = { kind: 'song'; id: string; seconds: number } | { kind: 'generate'; seconds: number; why: string };

/** Songs not played within the no-repeat window. */
export function fresh(tracks: readonly RotTrack[], plays: readonly Play[], now: number, s: RotSettings): RotTrack[] {
  const since = now - s.noRepeatHours * 3600_000;
  const recent = new Set(plays.filter((p) => p.t >= since).map((p) => p.id));
  return tracks.filter((t) => !recent.has(t.id));
}

/** One song, weighted: a favourite counts favouriteWeight times. null when every song played too recently. */
export function pickSong(tracks: readonly RotTrack[], plays: readonly Play[], now: number, s: RotSettings, rand = Math.random): RotTrack | null {
  const f = fresh(tracks, plays, now, s);
  if (!f.length) return null;
  const w = f.map((t) => (t.favourite ? Math.max(1, s.favouriteWeight) : 1));
  let r = rand() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < f.length; i++) { r -= w[i]; if (r < 0) return f[i]; }
  return f[f.length - 1];
}

/** The slot after `last`: a fill after a song (never longer than the song interval), else a song, else Generate. */
export function nextSlot(last: Slot['kind'] | null, tracks: readonly RotTrack[], plays: readonly Play[], now: number, s: RotSettings, rand = Math.random): Slot {
  const fill = Math.min(s.fillMin, s.songEveryMin) * 60;
  if (last === 'song' && fill > 0) return { kind: 'generate', seconds: fill, why: 'fill between songs' };
  const t = pickSong(tracks, plays, now, s, rand);
  if (t) return { kind: 'song', id: t.id, seconds: t.seconds };
  return { kind: 'generate', seconds: Math.max(60, s.songEveryMin * 60), why: tracks.length ? `every song played in the last ${s.noRepeatHours} h` : 'no songs on air' };
}

/** How long the fresh songs last (with their fills) before only Generate is left. Infinity when none were ever played. */
export function freshMinutes(tracks: readonly RotTrack[], plays: readonly Play[], now: number, s: RotSettings): number {
  const f = fresh(tracks, plays, now, s);
  return f.reduce((a, t) => a + t.seconds / 60 + Math.min(s.fillMin, s.songEveryMin), 0);
}
