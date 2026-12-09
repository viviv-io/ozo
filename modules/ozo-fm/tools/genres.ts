// `bun modules/ozo-fm/tools/genres.ts [genres.csv]`: turns the project's genre map (the genre-map Parcel's genres.csv)
// into ozo fm's genre matrix, modules/ozo-fm/genres.gen.json. Only names, families and musical traits are written:
// the map's private columns (where we tried it, songs, sketch ids, our tools) never reach the page.
//
// Placement: x is tempo (60 to 180 BPM, slow to fast), y is dark to bright (from the harmony and sound words).
// Families are the parents (placed at their genres' centre); genres are the children that phase in near the puck.
// Traits (drum feel, swing, density, how much pipip, acid, pads and texture, modes) come from the row's words by
// the rules below, so a change to the map is one re-run away.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const src = process.argv[2] ?? resolve(homedir(), 'singularity/viviv/personal/parcels/genre-map/genres.csv');
const out = resolve(import.meta.dir, '../genres.gen.json');

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i] ?? ''])));
}

const has = (s: string, ...w: string[]) => w.some((x) => s.toLowerCase().includes(x.toLowerCase()));
const slug = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const SKIP = /sound design|voices|k-pop|gospel/i;
// Words in the map that name our own songs, not genres: dropped from labels.
const PRIVATE = /\s*\((bloom)\)/gi;

type Drums = 'four' | 'break' | 'dnb' | 'half' | 'twostep' | 'triplet' | 'boombap' | 'dembow' | 'chip' | 'backbeat' | 'thrash' | 'blast' | 'swing' | 'none';
const KIT: Record<Drums, string> = {
  four: 'Tight Techno', break: 'Synth Breaks', dnb: 'Synth Breaks', half: 'Deep Halftime', twostep: 'UKG 2-Step', triplet: 'Footwork 160',
  boombap: 'Dusty Boom-Bap', dembow: 'Dusty Boom-Bap', chip: 'Chip Kit', backbeat: 'Synth Breaks', thrash: 'Chip Kit', blast: 'Chip Kit',
  swing: 'Model E · Parlour', none: 'Deep Halftime',
};
const DENSITY: Record<Drums, number> = { none: 0.1, half: 0.45, swing: 0.45, boombap: 0.5, dembow: 0.6, backbeat: 0.6, four: 0.7, twostep: 0.7, chip: 0.75, dnb: 0.8, triplet: 0.8, break: 0.85, thrash: 0.9, blast: 0.95 };

function drumsOf(g: string, fam: string): Drums {
  if (has(g, 'chiptune')) return 'chip';
  if (has(g, 'ambient', 'drone', 'vaporwave')) return 'none';
  if (has(g, 'footwork', 'juke')) return 'triplet';
  if (has(g, 'garage') && !has(g, 'speed')) return 'twostep';
  if (has(g, 'jungle', 'breakbeat', 'glitch hop', 'idm', 'broken beat')) return 'break';
  if (has(fam, 'dnb')) return 'dnb';
  if (has(g, 'reggaeton', 'dancehall', 'baile', 'cumbia', 'guarachero')) return 'dembow';
  if (has(g, 'lo-fi', 'beat scene', 'trip-hop', 'dub reggae', 'nu-jazz')) return 'boombap';
  if (has(g, 'synthwave', 'hyperpop', 'grime')) return 'backbeat';
  if (has(fam, 'bass music') || has(g, 'witch', 'phonk', 'drill', 'trap', 'halftime')) return 'half';
  return 'four';
}

function tempoOf(t: string, g: string): number {
  const m = /(\d{2,3})/.exec(t);
  if (m) return Number(m[1]);
  if (has(t, 'slowed') || has(g, 'vapor')) return 78;
  if (has(t, 'free')) return 72;
  return 110;
}

function swingOf(s: string): number {
  if (has(s, 'heavy', 'strong', 'drunk')) return 0.7;
  if (has(s, 'triplet')) return 0.35;
  if (has(s, 'slight', 'little')) return 0.2;
  if (has(s, 'swing', 'swung', 'shuffle')) return 0.45;
  return 0;
}

function brightOf(r: Record<string, string>): number {
  const t = `${r.harmony} ${r.sound_design} ${r.genre}`;
  let b = 0.5;
  if (has(t, 'bright', 'uplifting', 'pop', 'major', 'happy', 'soulful')) b += 0.25;
  if (has(t, 'lydian')) b += 0.15;
  if (has(t, 'jazz', 'sevenths', 'ninths')) b += 0.08;
  if (has(t, 'dark', 'witch', 'drill', 'gqom', 'neuro')) b -= 0.25;
  if (has(t, 'phrygian', 'harmonic minor', 'chromatic')) b -= 0.15;
  if (has(t, 'atonal', 'one note', 'almost none')) b -= 0.08;
  return Math.max(0.05, Math.min(0.95, b));
}

function modesOf(h: string): string[] {
  const m: string[] = [];
  if (has(h, 'phrygian')) m.push('phrygian');
  if (has(h, 'harmonic')) m.push('harmonic');
  if (has(h, 'lydian')) m.push('lydian');
  if (has(h, 'dorian')) m.push('dorian');
  if (has(h, 'melodic')) m.push('melodic');
  if (has(h, 'major', 'bright', 'uplifting', 'pop')) m.push('major');
  if (has(h, 'jazz', 'sevenths', 'ninths', 'soulful')) m.push('dorian');
  if (!m.length || has(h, 'minor')) m.push('minor');
  return [...new Set(m)];
}

const rows = parseCsv(readFileSync(src, 'utf8')).filter((r) => r.genre && !SKIP.test(r.genre));
const seen = new Set<string>();
const genres: ({ label: string; family: string; x: number; y: number } & Record<string, unknown>)[] = rows.map((r, i) => {
  const g = r.genre!.trim(), fam = r.family!.trim(), drums = drumsOf(g, fam), tempo = tempoOf(r.tempo!, g), bright = brightOf(r);
  let id = slug(g); if (seen.has(id)) id = `${id}-${i}`; seen.add(id);
  const chip = has(g, 'chiptune') ? 1 : has(g, 'synthwave', 'hyperpop', 'idm') ? 0.55 : has(fam, 'techno') ? 0.3 : 0.25;
  const acid = has(g, 'acid') ? 1 : has(g, 'techno (peak)', 'psytrance', 'psybass') ? 0.65 : has(g, 'minimal', 'tech house', 'house', 'trance', 'gqom') ? 0.35 : has(fam, 'bass music', 'dnb') ? 0.2 : 0.1;
  const pad = has(g, 'ambient', 'drone', 'vaporwave') ? 1 : has(g, 'dub techno', 'deep house', 'synthwave', 'liquid', 'future garage', 'trance', 'wave', 'melodic', 'lo-fi', 'trip-hop', 'nu-jazz', 'future bass') ? 0.7 : 0.25;
  const padEngine = has(g, 'ambient', 'drone', 'vaporwave', 'witch', 'trip-hop') ? 'humuh' : has(g, 'wave', 'future bass', 'trance', 'synthwave', 'melodic', 'hyperpop') ? 'tabat' : 'wawaw';
  const texture = has(g, 'lo-fi', 'vaporwave') ? 'Worn record' : has(g, 'future garage') ? 'Light rain' : has(g, 'ambient', 'drone') ? 'Night wind' : has(g, 'dub') ? 'Tape bed' : null;
  const bass = drums === 'none' || has(g, 'dub', 'dubstep', 'riddim', 'witch', 'ambient') ? 'long' : acid >= 0.6 || has(g, 'acid') ? 'acid' : drums === 'chip' ? 'chip' : 'roll';
  const x = Math.max(0.03, Math.min(0.97, (tempo - 60) / 120 + (((i * 37) % 11) - 5) * 0.004));
  const y = Math.max(0.05, Math.min(0.95, bright + (((i * 53) % 9) - 4) * 0.012));
  return { id, label: g.replace(PRIVATE, ''), family: fam, x: +x.toFixed(3), y: +y.toFixed(3), tempo, swing: swingOf(r.swing!), drums, kit: KIT[drums], density: DENSITY[drums], chip, acid, pad, padEngine, texture, bass, bright: +bright.toFixed(2), modes: modesOf(r.harmony!) };
});
// ozo fm's own corners, not in the genre map: the warped, textural end of bass music (a genre reference only:
// granular smears, mangled breaks, dropouts into air). Placed past hyperpop and future bass, just outside the reach of
// the shipped liked moments' paths (fm.test.ts checks they still rebuild the same).
const EXTRA = [
  { id: 'glitch-experimental-bass', label: 'glitch / experimental bass', family: 'bass music', x: 0.71, y: 0.56, tempo: 146, swing: 0.1, drums: 'half' as Drums, density: 0.55, chip: 0.35, acid: 0.2, pad: 0.55, padEngine: 'humuh', texture: 'Tape bed', bass: 'long', bright: 0.42, modes: ['phrygian', 'minor'] },
  { id: 'ambient-glitch', label: 'ambient glitch', family: 'IDM / glitch', x: 0.78, y: 0.47, tempo: 146, swing: 0.15, drums: 'none' as Drums, density: 0.2, chip: 0.3, acid: 0.1, pad: 1, padEngine: 'humuh', texture: 'Night wind', bass: 'long', bright: 0.55, modes: ['lydian', 'minor'] },
].map((g) => ({ ...g, kit: KIT[g.drums] }));
genres.push(...EXTRA);

// fm's extra layers per genre: how much tumut's break builder plays (brk, with its style and kit), how warped
// (granular smears, mangled chops, glitches) and how airy (atmospheric sections) the corner is.
type BrkStyle = 'hiphop' | 'breaks' | 'jungle' | 'dnb';
function layersOf(g: string, fam: string): { brk: number; brkStyle: BrkStyle; brkKit: string; warp: number; air: number } {
  const RUSH = 'Model F · Rush (DnB)', BYTE = 'Model D · Byte', PUNCH = 'Model B · Punch', BOOM = 'Model A · Boom';
  let brk = 0, brkStyle: BrkStyle = 'breaks', brkKit = PUNCH;
  if (has(g, 'jungle')) { brk = 0.95; brkStyle = 'jungle'; brkKit = RUSH; }
  else if (has(g, 'breakbeat', 'broken beat')) { brk = 0.9; brkStyle = 'breaks'; brkKit = PUNCH; }
  else if (has(g, 'glitch hop')) { brk = 0.8; brkStyle = 'hiphop'; brkKit = BOOM; }
  else if (has(g, 'glitch / experimental')) { brk = 0.75; brkStyle = 'breaks'; brkKit = BYTE; }
  else if (has(g, 'ambient glitch')) { brk = 0.35; brkStyle = 'hiphop'; brkKit = BOOM; }
  else if (has(g, 'idm')) { brk = 0.7; brkStyle = 'breaks'; brkKit = BYTE; }
  else if (has(fam, 'dnb')) { brk = has(g, 'liquid') ? 0.5 : has(g, 'neuro') ? 0.6 : 0.75; brkStyle = 'dnb'; brkKit = RUSH; }
  else if (has(g, 'acid')) { brk = 0.6; brkStyle = 'breaks'; brkKit = PUNCH; }
  else if (has(g, 'chiptune')) { brk = 0.5; brkStyle = 'breaks'; brkKit = BYTE; }
  else if (has(g, 'footwork', 'juke')) { brk = 0.3; brkStyle = 'jungle'; brkKit = BYTE; }
  else if (has(g, 'techno (peak)', 'psybass')) { brk = 0.2; brkStyle = 'breaks'; brkKit = BOOM; }
  else if (has(g, 'hyperpop')) { brk = 0.25; brkStyle = 'breaks'; brkKit = BYTE; }
  else if (has(g, 'trip-hop', 'beat scene', 'lo-fi')) { brk = 0.3; brkStyle = 'hiphop'; brkKit = BOOM; }
  const warp = has(g, 'glitch / experimental') ? 1 : has(g, 'ambient glitch') ? 0.85 : has(g, 'idm') ? 0.35 : has(g, 'glitch hop') ? 0.3 : has(g, 'psybass') ? 0.2 : has(g, 'hyperpop') ? 0.15 : 0;
  const air = has(g, 'ambient', 'drone') ? 1 : has(g, 'future garage') ? 0.9 : has(g, 'dub techno') ? 0.8 : has(g, 'deep house', 'vaporwave') ? 0.7 : has(g, 'liquid', 'deep dubstep', 'glitch / experimental', 'melodic dubstep') ? 0.6 : has(g, 'trip-hop', 'lo-fi', 'future bass') ? 0.45 : 0.25;
  return { brk, brkStyle, brkKit, warp, air };
}
for (const g of genres) Object.assign(g, layersOf(g.label, g.family));

// The map's rows the rules above skip (SKIP), unlocked 6 Dec 2026 ("unlock all genres it can meld between"): glitch
// as sound design (tumut's breaks with fm's warp layer at full), and the voice rows, which vovov sings (its styles
// per row: modules/vox/data.gen.ts; its use per genre: vovov.ts VOX_FIT). The world-voices row names five traditions
// and vovov has a style set for each, so it becomes five genres. Appended after the others so every earlier genre keeps
// its place on the map (kept moments rebuild the same). Voice-led genres carry "voice": true: they join the public
// matrix only when vovov does (vox-gate.ts). Each still has to match a row in the map.
const UNLOCK: { row: RegExp; id: string; label: string; family?: string; tempo: number; bright: number; t: Partial<Record<string, unknown>> }[] = [
  { row: /^glitch \(sound design\)/i, id: 'glitch', label: 'glitch', tempo: 152, bright: 0.38, t: { swing: 0, drums: 'break', density: 0.65, chip: 0.4, acid: 0.15, pad: 0.35, padEngine: 'humuh', texture: null, bass: 'roll', modes: ['phrygian', 'minor'], brk: 0.8, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 1, air: 0.35 } },
  { row: /^gospel/i, id: 'gospel-voices', label: 'gospel voices', tempo: 76, bright: 0.82, t: { swing: 0.45, drums: 'boombap', density: 0.45, chip: 0.15, acid: 0.05, pad: 0.9, padEngine: 'humuh', texture: null, bass: 'long', modes: ['major', 'dorian'], voice: true, air: 0.55 } },
  { row: /^k-pop/i, id: 'k-pop-vocals', label: 'k-pop vocals', tempo: 118, bright: 0.9, t: { swing: 0.1, drums: 'backbeat', density: 0.65, chip: 0.4, acid: 0.1, pad: 0.6, padEngine: 'tabat', texture: null, bass: 'roll', modes: ['major', 'minor'], voice: true } },
  { row: /^West African/i, id: 'west-african-voices', label: 'West African voices', tempo: 112, bright: 0.76, t: { swing: 0.35, drums: 'four', density: 0.65, chip: 0.2, acid: 0.1, pad: 0.4, padEngine: 'wawaw', texture: null, bass: 'roll', modes: ['major', 'mixolydian'], voice: true } },
  { row: /^West African/i, id: 'balkan-voices', label: 'Balkan voices', tempo: 132, bright: 0.3, t: { swing: 0.2, drums: 'dembow', density: 0.6, chip: 0.25, acid: 0.15, pad: 0.45, padEngine: 'humuh', texture: null, bass: 'roll', modes: ['harmonic', 'phrygian'], voice: true } },
  { row: /^West African/i, id: 'maqam-voices', label: 'maqam voices', tempo: 96, bright: 0.3, t: { swing: 0.2, drums: 'dembow', density: 0.55, chip: 0.15, acid: 0.05, pad: 0.6, padEngine: 'humuh', texture: 'Night wind', bass: 'long', modes: ['phrygian', 'harmonic'], voice: true, air: 0.5 } },
  { row: /^West African/i, id: 'filmi-voices', label: 'filmi voices', tempo: 102, bright: 0.66, t: { swing: 0.1, drums: 'backbeat', density: 0.6, chip: 0.25, acid: 0.05, pad: 0.6, padEngine: 'tabat', texture: null, bass: 'roll', modes: ['harmonic', 'major'], voice: true } },
  { row: /^West African/i, id: 'gamelan-voices', label: 'gamelan-inspired voices', tempo: 86, bright: 0.55, t: { swing: 0, drums: 'none', density: 0.1, chip: 0.6, acid: 0, pad: 0.8, padEngine: 'humuh', texture: 'Night wind', bass: 'long', modes: ['phrygian', 'lydian'], voice: true, air: 0.8 } },
];
const all = parseCsv(readFileSync(src, 'utf8'));
UNLOCK.forEach((u, k) => {
  const r = all.find((x) => u.row.test(x.genre ?? ''));
  if (!r) throw new Error(`genres: no row in the map for ${u.id}`);
  const fam = u.family ?? r.family!.trim(), drums = u.t.drums as Drums;
  const x = Math.max(0.03, Math.min(0.97, (u.tempo - 60) / 120 + (((k * 37) % 11) - 5) * 0.004));
  const y = Math.max(0.05, Math.min(0.95, u.bright + (((k * 53) % 9) - 4) * 0.012));
  genres.push({ id: u.id, label: u.label, family: fam, x: +x.toFixed(3), y: +y.toFixed(3), tempo: u.tempo, kit: KIT[drums], bright: u.bright, brk: 0, brkStyle: 'breaks', brkKit: 'Model B · Punch', warp: 0, air: 0.25, ...u.t });
});

// ozo fm's chip metal corner (8 Dec 2026, the owner: "can we make a chiptune metal station", then "hardcore deathcore
// but its chiptune"): not in the genre map, placed by hand past the DnB rows where the fast, dark end has room, each
// more than a reach (0.11) from neurofunk, jump-up, glitch and gabber so the stations around keep their blends. tumut
// plays the double kick and blasts on the Chip Kit ('thrash' and 'blast', compose.ts), pipip the twin leads, the
// triangle gallop and power-chord stabs. Appended last so every earlier genre keeps its place.
const METAL = [
  { id: 'chip-metal', label: 'chip metal', family: 'chip / metal', x: 0.84, y: 0.18, tempo: 184, swing: 0, drums: 'thrash' as Drums, density: 0.9, chip: 1, acid: 0, pad: 0.2, padEngine: 'tabat', texture: null, bass: 'chip', bright: 0.22, modes: ['harmonic', 'phrygian', 'minor'], brk: 0, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 0, air: 0.1 },
  { id: 'chip-deathcore', label: 'chip deathcore', family: 'chip / metal', x: 0.97, y: 0.31, tempo: 200, swing: 0, drums: 'blast' as Drums, density: 0.95, chip: 1, acid: 0, pad: 0.15, padEngine: 'humuh', texture: null, bass: 'chip', bright: 0.1, modes: ['phrygian', 'locrian', 'harmonic'], brk: 0, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 0.1, air: 0.1 },
].map((g) => ({ ...g, kit: KIT[g.drums] }));
genres.push(...METAL);

// ozo fm's retro swing corner (8 Dec 2026, the owner: Streams wants a retro swing station): not in the genre map,
// placed by hand in the bright empty pocket above vaporwave / gospel so neighbours keep their blends (reach 0.11).
// Model E · Parlour on 'swing' drums (brushes / light ride), walking bass on wubuw, brass and reed leads. Appended
// last so every earlier genre keeps its place.
const SWING = [
  { id: 'swing-era', label: 'swing era', family: 'swing / big band', x: 0.27, y: 0.95, tempo: 156, swing: 0.68, drums: 'swing' as Drums, density: 0.45, chip: 0.1, acid: 0, pad: 0.35, padEngine: 'humuh' as const, texture: 'Worn record', bass: 'walk' as const, bright: 0.78, modes: ['major', 'mixolydian', 'dorian'], brk: 0, brkStyle: 'breaks' as const, brkKit: 'Model E · Parlour', warp: 0, air: 0.35 },
  { id: 'big-band', label: 'big band', family: 'swing / big band', x: 0.34, y: 0.94, tempo: 140, swing: 0.65, drums: 'swing' as Drums, density: 0.5, chip: 0.08, acid: 0, pad: 0.45, padEngine: 'wawaw' as const, texture: 'Tape bed', bass: 'walk' as const, bright: 0.72, modes: ['major', 'mixolydian'], brk: 0, brkStyle: 'breaks' as const, brkKit: 'Model E · Parlour', warp: 0, air: 0.4 },
].map((g) => ({ ...g, kit: KIT[g.drums] }));
genres.push(...SWING);

// Stations added 9 Dec 2026, each pair sat in empty map so a stop on one genre stays that genre (reach 0.11)
// and the zone between them is only the pair. Appended last so every earlier genre keeps its place.
const MORE: { id: string; label: string; family: string; x: number; y: number; tempo: number; swing: number; drums: Drums; density: number; chip: number; acid: number; pad: number; padEngine: 'humuh' | 'wawaw' | 'tabat'; texture: string | null; bass: 'acid' | 'roll' | 'long' | 'chip' | 'walk'; bright: number; modes: string[]; brk: number; brkStyle: 'hiphop' | 'breaks' | 'jungle' | 'dnb'; brkKit: string; warp: number; air: number; kit?: string }[] = [
  { id: 'chip-gabber', label: 'chip gabber', family: 'chip / gabber', x: 0.17, y: 0.08, tempo: 176, swing: 0, drums: 'four', density: 0.95, chip: 1, acid: 0, pad: 0.12, padEngine: 'tabat', texture: null, bass: 'chip', bright: 0.16, modes: ['phrygian', 'minor'], brk: 0, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 0, air: 0.05 },
  { id: 'chip-hardcore', label: 'chip hardcore', family: 'chip / gabber', x: 0.31, y: 0.05, tempo: 190, swing: 0, drums: 'four', density: 0.98, chip: 1, acid: 0, pad: 0.08, padEngine: 'humuh', texture: null, bass: 'chip', bright: 0.1, modes: ['phrygian', 'locrian'], brk: 0, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 0.05, air: 0.05 },
  { id: 'acid-blast', label: 'acid blast', family: 'chip / acid', x: 0.74, y: 0.05, tempo: 188, swing: 0, drums: 'blast', density: 0.95, chip: 1, acid: 1, pad: 0.12, padEngine: 'humuh', texture: null, bass: 'acid', bright: 0.12, modes: ['phrygian', 'locrian', 'harmonic'], brk: 0, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 0.15, air: 0.05 },
  { id: 'acid-chug', label: 'acid chug', family: 'chip / acid', x: 0.86, y: 0.05, tempo: 172, swing: 0, drums: 'thrash', density: 0.9, chip: 1, acid: 1, pad: 0.15, padEngine: 'tabat', texture: null, bass: 'acid', bright: 0.18, modes: ['phrygian', 'minor', 'harmonic'], brk: 0, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 0.1, air: 0.08 },
  { id: 'chip-swing', label: 'chip swing', family: 'chip / swing', x: 0.59, y: 0.89, tempo: 150, swing: 0.7, drums: 'swing', density: 0.48, chip: 1, acid: 0, pad: 0.4, padEngine: 'humuh', texture: 'Worn record', bass: 'walk', bright: 0.8, modes: ['major', 'mixolydian', 'dorian'], brk: 0, brkStyle: 'breaks', brkKit: 'Model E · Parlour', warp: 0, air: 0.3 },
  { id: 'chip-jump', label: 'chip jump', family: 'chip / swing', x: 0.72, y: 0.94, tempo: 168, swing: 0.62, drums: 'swing', density: 0.55, chip: 1, acid: 0, pad: 0.3, padEngine: 'wawaw', texture: null, bass: 'walk', bright: 0.74, modes: ['mixolydian', 'major'], brk: 0, brkStyle: 'breaks', brkKit: 'Model E · Parlour', warp: 0, air: 0.2 },
  { id: 'chip-amen', label: 'chip amen', family: 'chip / breaks', x: 0.37, y: 0.2, tempo: 168, swing: 0, drums: 'break', density: 0.9, chip: 1, acid: 0, pad: 0.15, padEngine: 'tabat', texture: null, bass: 'chip', bright: 0.28, modes: ['minor', 'harmonic'], brk: 0.8, brkStyle: 'jungle', brkKit: 'Model D · Byte', warp: 0.1, air: 0.15, kit: 'Chip Kit' },
  { id: 'chip-rinse', label: 'chip rinse', family: 'chip / breaks', x: 0.42, y: 0.05, tempo: 176, swing: 0, drums: 'break', density: 0.92, chip: 1, acid: 0, pad: 0.1, padEngine: 'humuh', texture: null, bass: 'chip', bright: 0.16, modes: ['phrygian', 'minor'], brk: 0.65, brkStyle: 'jungle', brkKit: 'Model D · Byte', warp: 0.15, air: 0.1, kit: 'Chip Kit' },
  { id: 'chip-dembow', label: 'chip dembow', family: 'chip / dembow', x: 0.53, y: 0.04, tempo: 126, swing: 0, drums: 'dembow', density: 0.75, chip: 1, acid: 0, pad: 0.2, padEngine: 'tabat', texture: null, bass: 'chip', bright: 0.4, modes: ['minor', 'dorian'], brk: 0.2, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 0, air: 0.15, kit: 'Chip Kit' },
  { id: 'chip-baile', label: 'chip baile', family: 'chip / dembow', x: 0.64, y: 0.1, tempo: 138, swing: 0.08, drums: 'dembow', density: 0.8, chip: 1, acid: 0, pad: 0.25, padEngine: 'wawaw', texture: null, bass: 'chip', bright: 0.48, modes: ['dorian', 'major'], brk: 0.25, brkStyle: 'breaks', brkKit: 'Model D · Byte', warp: 0, air: 0.2, kit: 'Chip Kit' },
  { id: 'throat-break', label: 'throat break', family: 'vox / dream', x: 0.2, y: 0.38, tempo: 152, swing: 0.08, drums: 'break', density: 0.92, chip: 0.2, acid: 0.1, pad: 0.35, padEngine: 'humuh', texture: null, bass: 'roll', bright: 0.22, modes: ['phrygian', 'minor'], brk: 0.75, brkStyle: 'jungle', brkKit: 'Model D · Byte', warp: 0.45, air: 0.2 },
  { id: 'glass-clean', label: 'glass clean', family: 'vox / dream', x: 0.24, y: 0.23, tempo: 74, swing: 0, drums: 'none', density: 0.22, chip: 0.15, acid: 0, pad: 1, padEngine: 'humuh', texture: 'Night wind', bass: 'long', bright: 0.7, modes: ['lydian', 'major', 'dorian'], brk: 0.1, brkStyle: 'breaks', brkKit: 'Model B · Punch', warp: 0.2, air: 1 },
  { id: 'hypno-theta', label: 'hypno theta', family: 'hypno / trance', x: 0.02, y: 0.93, tempo: 62, swing: 0, drums: 'none', density: 0.18, chip: 0.1, acid: 0, pad: 0.95, padEngine: 'humuh', texture: 'Night wind', bass: 'long', bright: 0.55, modes: ['dorian', 'lydian'], brk: 0, brkStyle: 'breaks', brkKit: 'Model B · Punch', warp: 0.35, air: 1 },
  { id: 'hypno-drift', label: 'hypno drift', family: 'hypno / trance', x: 0.05, y: 0.78, tempo: 50, swing: 0, drums: 'none', density: 0.12, chip: 0.08, acid: 0, pad: 1, padEngine: 'humuh', texture: 'Night wind', bass: 'long', bright: 0.4, modes: ['phrygian', 'lydian'], brk: 0, brkStyle: 'breaks', brkKit: 'Model B · Punch', warp: 0.9, air: 1 },
];
genres.push(...MORE.map((g) => ({ ...g, kit: g.kit ?? KIT[g.drums] })));

const families = [...new Set(genres.map((g) => g.family))].map((f) => {
  // Placed at the centre of the genres every build has (voice-led ones wait on vovov), so the public map is unchanged.
  const fam = genres.filter((g) => g.family === f), pub = fam.filter((g) => !g.voice), kids = pub.length ? pub : fam;
  return { id: `fam-${slug(f)}`, label: f, x: +(kids.reduce((a, g) => a + g.x, 0) / kids.length).toFixed(3), y: +(kids.reduce((a, g) => a + g.y, 0) / kids.length).toFixed(3) };
});
writeFileSync(out, JSON.stringify({ about: 'Generated by tools/genres.ts from the genre map (names, families and traits only). Do not edit by hand.', families, genres }, null, 1) + '\n');
console.log(`wrote ${genres.length} genres in ${families.length} families to ${out}`);

// modom's transitions (modules/moods/moods.json), only the shape data the page uses: the rack names stay out.
const MOODS = JSON.parse(readFileSync(resolve(import.meta.dir, '../../moods/moods.json'), 'utf8')) as { transitions: Record<string, { name: string; bars: number; shape: string; release: string }> };
const trans = Object.fromEntries(Object.entries(MOODS.transitions).map(([id, t]) => [id, { name: t.name, bars: t.bars, shape: t.shape, release: t.release }]));
writeFileSync(resolve(import.meta.dir, '../transitions.gen.json'), JSON.stringify(trans, null, 1) + '\n');
console.log(`wrote ${Object.keys(trans).length} transitions`);
