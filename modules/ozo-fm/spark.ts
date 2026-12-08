// ozo factory: a generated station (experiment/spark-station, 8 Dec 2026). The owner: "spark me being the way some of the
// radio stations get generated. we roll the dice and get full length songs. with different instruments and feels all
// melding together", and "it would be cool for this experimental station to be an assembly line ... like pulling the
// different arrangements in".
//
// Every SONG_SECONDS of the shared clock is one song, rolled from the station seed and the song's number, so every
// listener hears the same song at the same bar. A song picks a home genre, a partner next to it on the genre map and
// a third from further off, then pulls in an arrangement (Create's rollArrangement: intro, builds, drops, breaks,
// outro). Each section is one stop: a blend of those genres (drops lean on the partner more each time round, breaks
// borrow the third's colour), an atmosphere and an energy. The station's driver (stations.ts) plays them on fm's own
// engine like any synced station's stops, so the blend, Auto blend and the Streams grid need no second player.
// Pure: tested in spark.test.ts.
import { ENERGY, barsFor, rollArrangement, type ArrangeKind } from '../create/arrange';
import { ALL_GENRES, blendAt, dist, type Genre } from './genres';
import { stopPoint, type Stop } from './playlists';
import type { AtmosLevel } from './colour';

/** One song's length on the clock: about three minutes. */
export const SONG_SECONDS = 180;

const KIND_WORD: Record<ArrangeKind, string> = { intro: 'Intro', build: 'Build', drop: 'Drop', break: 'Break', outro: 'Outro' };
const ATMOS: Record<ArrangeKind, AtmosLevel> = { intro: 2, build: 1, drop: 0, break: 2, outro: 2 };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const mix = (a: number, b: number) => { let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0; h = Math.imul(h ^ (b | 0) ^ (h >>> 13), 0xc2b2ae35) >>> 0; return (h ^ (h >>> 16)) >>> 0; };

export interface SparkSection { kind: ArrangeKind; label: string; bars: number; variant: number; energy: number; stop: Stop }
export interface SparkSong {
  /** The song's number on the clock (0 from the station's epoch). */
  n: number;
  seed: number;
  title: string;
  home: Genre; partner: Genre; third: Genre;
  /** The tempo the schedule counts bars at (the home genre's, nudged so the song fills SONG_SECONDS exactly). */
  tempo: number;
  sections: SparkSection[];
}

/** The genre weights a section plays: the arrangement pulling the three genres in and out. */
function weights(kind: ArrangeKind, variant: number, home: Genre, partner: Genre, third: Genre): Record<string, number> {
  const w = (a: number, b: number, c: number) => Object.fromEntries([[home.id, a], [partner.id, b], [third.id, c]].filter(([, v]) => (v as number) > 0));
  switch (kind) {
    case 'intro': return w(0.7, 0, 0.3);
    case 'build': return w(0.6, 0.4, 0);
    case 'drop': return variant === 0 ? w(0.85, 0.15, 0) : variant === 1 ? w(0.45, 0.55, 0) : w(0.35, 0.4, 0.25);
    case 'break': return w(0.4, 0, 0.6);
    case 'outro': return w(0.6, 0.4, 0);
  }
}

/** The genres songs are rolled from: never the voice-led ones, so every build (vovov live or not) rolls the same song. */
export const SPARK_GENRES: readonly Genre[] = ALL_GENRES.filter((g) => !g.voice);

/** Song `n` of a generated station with seed `seed`. */
export function sparkSong(seed: number, n: number, genres: readonly Genre[] = SPARK_GENRES): SparkSong {
  const s = mix(seed, n), r = rng(s);
  const home = genres[Math.floor(r() * genres.length)]!;
  const byDist = genres.filter((g) => g.id !== home.id).map((g) => ({ g, d: dist(g, home) })).sort((a, b) => a.d - b.d);
  const partner = byDist[Math.floor(r() * Math.min(5, byDist.length))]!.g;
  const farther = byDist.slice(Math.floor(byDist.length / 3)).filter((x) => x.g.id !== partner.id);
  const third = (farther[Math.floor(r() * farther.length)] ?? byDist[byDist.length - 1]!).g;
  const tempo0 = Math.round(home.tempo);
  const blocks = rollArrangement(mix(s, 1), barsFor(SONG_SECONDS, tempo0));
  const bars = blocks.reduce((a, b) => a + b.bars, 0);
  const tempo = (bars * 240) / SONG_SECONDS; // the bars fill the song's minutes exactly
  const sections = blocks.map((b): SparkSection => {
    const energy = Math.min(1, ENERGY[b.kind] + (b.kind === 'drop' ? 0 : 0.05 * b.variant));
    const stop: Stop = { genres: weights(b.kind, b.variant, home, partner, third), bars: b.bars, atmos: ATMOS[b.kind], meld: null, energy };
    return { kind: b.kind, label: `${KIND_WORD[b.kind]}${b.variant ? ` ${b.variant + 1}` : ''}`, bars: b.bars, variant: b.variant, energy, stop };
  });
  // the title is what the first drop sounds like: the two genres that weigh most in the blend under its point
  const drop = sections.find((x) => x.kind === 'drop') ?? sections[0]!;
  const b = blendAt(stopPoint(drop.stop, []) ?? { x: home.x, y: home.y });
  const names = [...b.weights].sort((x, y) => y.w - x.w).slice(0, 2).map((w) => w.genre.label);
  return { n, seed: s, title: names.join(' × '), home, partner, third, tempo, sections };
}
