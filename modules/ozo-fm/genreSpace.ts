// The genre matrix in Space: each genre's third and fourth value, the listening history behind the fog of war, and
// the loved spots. Pure helpers (plus localStorage), used by GenreMap.tsx and its tests.
//
// z, the third axis: ENERGY, from the map's public drums column (density: how busy the kit is, 0.1 for ambient up to
// 0.85 for breaks) with the break builder's share (brk) on top. Why energy rather than organic to synthetic: every
// ozo sound is synthesised, so organic to synthetic would mostly be guesswork from the sound-design words, while
// energy is what a DJ moves along between two genres of the same tempo and colour. It is also the axis the 2D map
// squashes: dub reggae and ambient, house and broken beat, phonk and nu-skool breaks sit on top of each other on the
// map and far apart in energy.
// w, the fourth value (colour): ATMOSPHERE, the genre's air (0..1, how airy and spacious the corner is), the same
// value the fm engine's Atmosphere level leans on. 0.25 until a genre carries it.
import { exploreTarget, heardCount, visitAdd, visitHeat, type SpacePoint, type Vec3, type VisitLog } from 'maia-ui';
import { blendAt, FAMILIES, GENRES, type Genre } from './genres';
import type { Moment } from './moments';

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The third axis: energy (see the header). */
export const genreZ = (g: Genre) => clamp01((num(g.density, 0.5) - 0.1) / 0.75 * 0.8 + num((g as unknown as Record<string, unknown>).brk, 0) * 0.2);
/** The fourth value: atmosphere (air). */
export const genreW = (g: Genre) => clamp01(num((g as unknown as Record<string, unknown>).air, 0.25));

/** The puck's height for a spot on the map: the energy of the blend there. */
export function zAt(at: { x: number; y: number }): number {
  return blendAt(at).weights.reduce((a, x) => a + genreZ(x.genre) * x.w, 0);
}

export const at3 = (at: { x: number; y: number }): Vec3 => ({ x: at.x, y: at.y, z: zAt(at) });

const famId = new Map(FAMILIES.map((f) => [f.label, f.id]));

/** Families (placed at their genres' mean energy) and genres, with heat from the visit log and loved stars. */
export function spacePoints(log: VisitLog, loved: ReadonlySet<string>): SpacePoint[] {
  const kids = new Map<string, Genre[]>();
  for (const g of GENRES) { const f = famId.get(g.family); if (f) (kids.get(f) ?? kids.set(f, []).get(f)!).push(g); }
  const mean = (gs: Genre[], f: (g: Genre) => number) => (gs.length ? gs.reduce((a, g) => a + f(g), 0) / gs.length : 0.5);
  return [
    ...FAMILIES.map((f) => { const gs = kids.get(f.id) ?? []; return { id: f.id, label: f.label, x: f.x, y: f.y, z: mean(gs, genreZ), w: mean(gs, genreW) }; }),
    ...GENRES.map((g) => ({
      id: g.id, label: g.label, x: g.x, y: g.y, z: genreZ(g), w: genreW(g), parent: famId.get(g.family),
      heat: visitHeat(log[g.id] ?? 0), loved: loved.has(g.id),
    })),
  ];
}

// ---- Listening history, per device ----

export const VISITS_KEY = 'ozo.fm.visits';

export function loadVisits(): VisitLog {
  try {
    const v = JSON.parse(localStorage.getItem(VISITS_KEY) ?? '{}') as unknown;
    if (!v || typeof v !== 'object') return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, s]) => typeof s === 'number' && s >= 0)) as VisitLog;
  } catch { return {}; }
}
export function saveVisits(log: VisitLog): void {
  try { localStorage.setItem(VISITS_KEY, JSON.stringify(log)); } catch { /* storage off: this visit only */ }
}

/** `seconds` of listening at the puck, shared by the blend's weights. */
export const listenAt = (log: VisitLog, at: { x: number; y: number }, seconds: number) =>
  visitAdd(log, blendAt(at).weights.map((x) => ({ id: x.genre.id, w: x.w })), seconds);

export const genresHeard = (log: VisitLog) => heardCount(log, GENRES.map((g) => g.id));

/** Explore: the next least-heard genre to travel to, nearest first, so the route stays musical. */
export function nextUnheard(log: VisitLog, from: { x: number; y: number }, skip: readonly string[] = []): Genre | null {
  return exploreTarget(GENRES.map((g) => ({ ...g, z: genreZ(g) })), log, at3(from), skip) as Genre | null;
}

// ---- Loved spots and kept moments ----

/** The lead genre of a kept moment (where it was sounding). */
export function momentGenre(m: Moment): Genre | null {
  const p = m.path[m.sounding] ?? [m.origin.x, m.origin.y];
  const b = blendAt({ x: p[0], y: p[1] });
  return b.weights.reduce((a, x) => (x.w > a.w ? x : a)).genre ?? null;
}

/** Loved genres: the shipped "Liked" moments, plus (dev only) the taste record's station rows, matched by name. */
export function lovedGenres(moments: readonly Moment[], tasteRows: readonly string[] = []): Set<string> {
  const ids = new Set<string>();
  for (const m of moments) if (m.id.startsWith('liked-') || m.name.startsWith('Liked')) { const g = momentGenre(m); if (g) ids.add(g.id); }
  for (const what of tasteRows) {
    // "Hyperpop 56% · future bass 27% · melodic dubstep 16%, B minor, ..." or "Deep house, B melodic minor, 121 BPM"
    const head = what.split(',')[0] ?? '';
    for (const part of head.split('·')) {
      const name = part.replace(/\d+%/, '').trim().toLowerCase();
      if (!name) continue;
      const lab = (x: Genre) => x.label.toLowerCase();
      const g = GENRES.find((x) => lab(x) === name)
        ?? GENRES.find((x) => lab(x).split('/').map((w) => w.replace(/\(.*?\)/g, '').trim()).includes(name))
        ?? GENRES.find((x) => lab(x).startsWith(name) || name.startsWith(lab(x)));
      if (g) { ids.add(g.id); break; }
    }
  }
  return ids;
}

/** The "what" column of the taste record's ozo fm rows (a CSV with quoted cells). */
export function tasteWhat(csv: string): string[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]!;
    if (q) { if (c === '"' && csv[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  const iWhat = head?.indexOf('what') ?? -1, iWhere = head?.indexOf('where') ?? -1;
  if (iWhat < 0) return [];
  return body.filter((r) => iWhere < 0 || /ozo fm/i.test(r[iWhere] ?? '')).map((r) => r[iWhat] ?? '').filter(Boolean);
}

/** A kept moment for the Space view: a diamond where it sounded and its path as a short trail. */
export function keptMark(m: Moment) {
  const p = m.path[m.sounding] ?? [m.origin.x, m.origin.y];
  return { id: m.id, label: m.name, at: at3({ x: p[0], y: p[1] }), path: m.path.slice(Math.max(0, m.sounding - 24), m.sounding + 1).map(([x, y]) => at3({ x, y })) };
}
