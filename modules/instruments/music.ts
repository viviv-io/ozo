// Whether music is playing on this machine, and at what tempo, so an LFO can offer Sync. The station page's own
// report says if sound is coming out; the tempo is the genre the blend is on (a song with no genre has none).
import { fmGenre } from '../broadcast/fmGenres';

export interface Music { playing: boolean; bpm: number | null }

/** Sound is coming out of the station page, and the report is recent. `silentFor` is seconds. */
export function musicPlaying(reportAgeMs: number, silentFor: number | null): boolean {
  return reportAgeMs >= 0 && reportAgeMs < 8_000 && silentFor !== null && silentFor < 2;
}

/** The tempo to lock to: the blend's reported genre, else the heaviest genre in the mix. Null when neither has one. */
export function musicTempo(genre: string | null, effective: Record<string, number> | null): number | null {
  const named = genre ? fmGenre(genre)?.tempo : undefined;
  if (named) return named;
  let best = '', w = 0;
  for (const [id, v] of Object.entries(effective ?? {})) if (v > w) { w = v; best = id; }
  return w > 0 ? fmGenre(best)?.tempo ?? null : null;
}

interface StatusLike { now?: number; page?: { t?: number; audio?: { silentFor?: number } } | null }
interface BlendLike { now?: { genre?: string | null; at?: number }[]; effective?: Record<string, number> }

/** From the two broadcast reads. A failed or empty read is "nothing playing". */
export function musicFrom(status: StatusLike | null, blend: BlendLike | null): Music {
  const page = status?.page;
  const age = status?.now != null && page?.t != null ? status.now - page.t : Infinity;
  const playing = musicPlaying(age, page?.audio?.silentFor ?? null);
  const fresh = (blend?.now ?? []).filter((n) => status?.now == null || n.at == null || status.now - n.at < 15_000);
  const genre = fresh.find((n) => n.genre)?.genre ?? null;
  return { playing, bpm: playing ? musicTempo(genre, blend?.effective ?? null) : null };
}
