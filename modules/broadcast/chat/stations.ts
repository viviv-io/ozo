// The ozo fm stations viewers may pick with !station: the sixteen synced ones only (the stream's own live station and
// the studio songs station aren't something chat can tune). A name, a close spelling or a genre word finds one:
// "garage", "dnb", "amen", "footwork", "lofi", "techno", "swing". Pure and Node-free (the dashboard and the overlay read it).
import { SYNCED, type StationDef } from '../../ozo-fm/stations';

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');

/** Genre words and nicknames, to a station id (normalised keys). */
export const STATION_ALIASES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries({
  'garage-nights': ['garage', 'ukg', 'uk garage', '2 step', 'two step', 'speed garage', 'future garage', 'nights'],
  'deep-and-dubby': ['deep', 'dub', 'dubby', 'dub techno', 'deep house'],
  'warp-field': ['warp', 'glitch', 'experimental', 'ambient glitch', 'experimental bass'],
  'hyper-bloom': ['bloom', 'future bass', 'melodic dubstep', 'melodic', 'hyper'],
  'amen-rinse': ['amen', 'dnb', 'd&b', 'drum and bass', 'drum n bass', 'drumandbass', 'jungle', 'liquid', 'rinse'],
  'footwork-circle': ['footwork', 'juke', 'footwork and juke', 'circle'],
  'slow-tide': ['ambient', 'drone', 'dub reggae', 'reggae', 'trip hop', 'triphop', 'tide', 'slow', 'chill'],
  'dust-and-tape': ['lofi', 'lo fi', 'lo-fi', 'lofi hip hop', 'beats', 'beat scene', 'nu jazz', 'jazz', 'tape', 'dust'],
  'sunday-house': ['house', 'amapiano', 'afro', 'afro house', 'tech house', 'sunday'],
  'night-shift': ['techno', 'minimal', 'acid', '303', 'gqom', 'peak techno', 'night'],
  'broken-glass': ['breaks', 'breakbeat', 'broken beat', 'glitch hop', 'idm', 'broken', 'glass'],
  'pixel-pop': ['chip', 'chiptune', 'hyperpop', 'pixel', '8 bit', '8bit', 'pipip'],
  'low-pressure': ['dubstep', 'deep dubstep', 'halftime', 'dark halftime', 'psybass', 'low', 'pressure', 'bass'],
  'neon-dusk': ['synthwave', 'darksynth', 'witch house', 'retro', 'neon', 'dusk', 'outrun'],
  'pulse-pit': ['metal', 'chip metal', 'chiptune metal', 'deathcore', 'chip deathcore', 'blast', 'mosh', 'pit', 'pulse'],
  // Keep "swing" / "big band" here; leave "jazz" and "retro" on dust-and-tape / neon-dusk.
  'retro-swing': ['swing', 'big band', 'bigband', 'swing era', 'jump blues', 'brass band', 'parlour', 'foxtrot'],
  'square-wall': ['square', 'gabber', 'square wall', 'chip gabber'],
  'acid-blast': ['squelch', 'acid blast', '303 metal'],
  'chip-parlour': ['cartridge', 'chip parlour', 'chip swing'],
  'byte-jungle': ['byte', 'byte jungle', 'amen chip'],
  'dembow-chip': ['dembow', 'baile chip', 'chip dembow'],
  'vowel-dream': ['vowel', 'vowel dream', 'throat'],
  'theta-hush': ['theta', 'hypno', 'binaural', 'theta hush'],
}).flatMap(([id, words]) => words.map((w) => [norm(w), id] as const)));

/** Edit distance, capped (cheap: names are short). */
function dist(a: string, b: string, cap = 3): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, cur[j]!); }
    if (best > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** A station by name, id, alias, then a prefix, then a close spelling (one or two letters off). Synced ones only. */
export function findStation(q: string, stations: readonly StationDef[] = SYNCED): StationDef | null {
  const n = norm(q); if (n.length < 2) return null;
  const by = (id: string | undefined) => (id ? stations.find((s) => s.id === id) ?? null : null);
  const keys = (s: StationDef) => [norm(s.id), norm(s.title)];
  return stations.find((s) => keys(s).includes(n))
    ?? by(STATION_ALIASES[n])
    ?? (n.length >= 3 ? stations.find((s) => keys(s).some((k) => k.startsWith(n))) ?? null : null)
    ?? (n.length >= 4 ? stations.find((s) => keys(s).some((k) => dist(n, k, 2) <= 2)) ?? by(Object.entries(STATION_ALIASES).find(([k]) => k.length >= 4 && dist(n, k, 1) <= 1)?.[1]) : null);
}
