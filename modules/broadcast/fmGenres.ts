// ozo fm's genre map (modules/ozo-fm/genres.gen.json) as the station's genre blend sees it: the playable genres (the
// voice-led ones wait for vovov), each with its family and its place on fm's map (x: slow to fast, y: dark to bright).
// Data only (no engine), so the server, chat and the dashboard can use it.
import DATA from '../ozo-fm/genres.gen.json';

export interface FmGenre { id: string; name: string; family: string; x: number; y: number; tempo: number; density: number }
interface Raw { id: string; label: string; family: string; x: number; y: number; tempo: number; density: number; voice?: boolean }

export const FM_GENRES: readonly FmGenre[] = (DATA.genres as Raw[]).filter((g) => !g.voice)
  .map((g) => ({ id: g.id, name: g.label, family: g.family, x: g.x, y: g.y, tempo: g.tempo, density: g.density }));
/** Families in map order, each with its genres. */
export const FM_FAMILIES: readonly { name: string; ids: string[] }[] = [...new Set(FM_GENRES.map((g) => g.family))]
  .map((name) => ({ name, ids: FM_GENRES.filter((g) => g.family === name).map((g) => g.id) }));
const BY_ID = new Map(FM_GENRES.map((g) => [g.id, g]));
export const fmGenre = (id: string): FmGenre | undefined => BY_ID.get(id);

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
const KEYS: [string, FmGenre][] = FM_GENRES.flatMap((g) => [g.id, g.name, ...g.name.split('/')].map((k) => [norm(k), g] as [string, FmGenre])).filter(([k]) => k.length >= 2);
/** An fm genre by id or name (any of a "a / b / c" label's parts), then a prefix. Null when nothing is close. */
export function findFmGenre(q: string): FmGenre | null {
  const n = norm(q); if (n.length < 2) return null;
  return KEYS.find(([k]) => k === n)?.[1] ?? (n.length >= 3 ? KEYS.find(([k]) => k.startsWith(n))?.[1] : undefined) ?? null;
}
