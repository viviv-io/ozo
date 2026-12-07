// senes (code name daw): one song, two views. A song is tracks (each plays one Instruments engine), scenes, a clip per
// slot (track x scene) and an arrangement (clips placed in time). Plain data and pure helpers: no React, no Web Audio,
// so the tests run it in Bun. Times are beats (quarter notes); a bar is 4 beats.
import { arpOrder } from '../sequencer';

export interface DawNote {
  /** Start, beats from the clip's start. */
  t: number;
  /** Length in beats. */
  len: number;
  note: number;
  /** 0..1 */
  vel: number;
}
export interface DawClip { id: string; name: string; /** Loop length in beats. */ length: number; notes: DawNote[] }
export interface DawTrack {
  id: string;
  name: string;
  /** An Instruments registry id (modules/instruments/registry.ts): 'drums', 'sub37', 'wavetable', … */
  instrument: string;
  /** The engine's preset (one of its own names). */
  preset: string;
  /** A CSS colour (the track palette, var(--track-N)). */
  color: string;
  /** dusud only: the engine its grains read (an index into dusud's FEED_ENGINES), started with the rig. */
  feed?: number;
  /** Engine params set after the preset (by param id), for a preset tuned to this song. */
  params?: Readonly<Record<string, number>>;
}
/** A scene; `color` is its section's colour from the Structure Legend. */
export interface DawScene { id: string; name: string; color?: string }
/** A clip placed in the arrangement: `clip` plays from `offset` beats into it, looping, from `start` for `length`. */
export interface ArrClip { id: string; track: number; start: number; length: number; clip: string; offset: number; /** Deactivated (0): kept, not played. */ off?: boolean }
export interface DawSong {
  name: string;
  bpm: number;
  tracks: DawTrack[];
  scenes: DawScene[];
  /** slots[track][scene]: a clip id or null. */
  slots: (string | null)[][];
  clips: Record<string, DawClip>;
  arrangement: ArrClip[];
  /** The loop brace in beats, or null. */
  loop: { start: number; end: number } | null;
  /** The song's key as pitch classes (0 = C), for the piano roll's tinted rows. */
  scale?: number[];
}

export const BAR = 4;

export function clipAt(song: DawSong, t: number, s: number): DawClip | null {
  const id = song.slots[t]?.[s];
  return id ? song.clips[id] ?? null : null;
}

/** Where the song ends in the arrangement (beats), at least 16 bars. */
export const songLength = (song: DawSong): number =>
  Math.max(16 * BAR, ...song.arrangement.map((c) => c.start + c.length));

/**
 * The notes a looping clip starts in [a, b), as absolute beats: the clip's beat 0 sits at `zero` (it repeats every
 * `clip.length` both ways), and only notes inside [from, to) count. Each note ends at its own length, cut at `to`.
 */
export function loopNotes(clip: DawClip, zero: number, a: number, b: number, from = -Infinity, to = Infinity): { at: number; off: number; note: number; vel: number }[] {
  const lo = Math.max(a, from), hi = Math.min(b, to);
  if (hi <= lo || clip.length <= 0) return [];
  const out: { at: number; off: number; note: number; vel: number }[] = [];
  const k0 = Math.floor((lo - zero) / clip.length) - 1, k1 = Math.floor((hi - zero) / clip.length) + 1;
  for (let k = k0; k <= k1; k++) {
    const base = zero + k * clip.length;
    for (const n of clip.notes) {
      const at = base + n.t;
      if (at >= lo - 1e-9 && at < hi - 1e-9) out.push({ at, off: Math.min(at + n.len, to), note: n.note, vel: n.vel });
    }
  }
  return out.sort((x, y) => x.at - y.at || x.note - y.note);
}

/** The arrangement's notes on one track starting in song beats [a, b). */
export function arrangementNotes(song: DawSong, track: number, a: number, b: number) {
  const out: { at: number; off: number; note: number; vel: number }[] = [];
  for (const c of song.arrangement) {
    if (c.track !== track || c.off) continue;
    const clip = song.clips[c.clip];
    if (!clip) continue;
    out.push(...loopNotes(clip, c.start - c.offset, a, b, c.start, c.start + c.length));
  }
  return out.sort((x, y) => x.at - y.at);
}

/** Next launch boundary at or after `beat` for quantise `q` beats (0 = now). */
export function nextBoundary(beat: number, q: number): number {
  if (q <= 0) return beat;
  return Math.ceil(beat / q - 1e-6) * q + 0;
}

/* ---- Low tide (the first demo song; kept as the tests' fixture) --------------------------------------------------- */
// "Low tide", an original sketch written for this view (6 Dec 2026): A minor, 140 BPM half time, six scenes named by
// the Structure Legend (Intro, Verse, Build, Drop, Break, Outro). Chords i-VI-III-VII; the arp clips are built with the
// shared arp's order (tikit's arpOrder), so the same up-down shape the arp plays live.

const CHORDS: number[][] = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
const ROOTS = [33, 29, 36, 31]; // A1 F1 C2 G1

const n = (t: number, len: number, note: number, vel = 0.8): DawNote => ({ t, len, note, vel });

function drums(kind: 'intro' | 'verse' | 'build' | 'drop' | 'break'): DawNote[] {
  const out: DawNote[] = [];
  for (let bar = 0; bar < 2; bar++) {
    const o = bar * 4;
    if (kind === 'intro') { for (let i = 0; i < 8; i++) out.push(n(o + i * 0.5, 0.1, 42, i % 2 ? 0.35 : 0.5)); continue; }
    if (kind === 'break') { out.push(n(o, 0.2, 36, 0.7)); out.push(n(o + 2.5, 0.1, 37, 0.5)); continue; }
    if (kind === 'build') { for (let i = 0; i < (bar ? 16 : 8); i++) out.push(n(o + i * (bar ? 0.25 : 0.5), 0.1, 38, 0.4 + (i / 16) * 0.5)); out.push(n(o, 0.2, 36, 0.9)); continue; }
    // verse and drop: half-time, kick on 1, snare on 3, hats in eighths
    out.push(n(o, 0.2, 36, 1));
    out.push(n(o + 2, 0.2, 38, 0.95));
    if (kind === 'drop') { out.push(n(o + 1.75, 0.2, 36, 0.7)); out.push(n(o + 3.5, 0.2, 36, 0.8)); out.push(n(o + 3, 0.2, 46, 0.6)); }
    for (let i = 0; i < 8; i++) out.push(n(o + i * 0.5, 0.1, 42, i % 2 ? 0.4 : 0.6));
  }
  return out;
}

function bass(kind: 'verse' | 'drop' | 'outro'): DawNote[] {
  const out: DawNote[] = [];
  ROOTS.forEach((r, bar) => {
    const o = bar * 4;
    if (kind === 'verse') out.push(n(o, 3.5, r, 0.8));
    else if (kind === 'outro') out.push(n(o, 4, r, 0.6));
    else { out.push(n(o, 1.4, r, 1)); out.push(n(o + 1.5, 0.4, r + 12, 0.8)); out.push(n(o + 2, 1.4, r, 0.95)); out.push(n(o + 3.5, 0.4, r + 7, 0.8)); }
  });
  return out;
}

function pad(vel: number): DawNote[] {
  return CHORDS.flatMap((c, bar) => c.map((note) => n(bar * 4, 4, note, vel)));
}

function arp(rate: number, octaves: number, vel: number): DawNote[] {
  const out: DawNote[] = [];
  CHORDS.forEach((c, bar) => {
    const order = arpOrder(c.map((x) => x + 12), 'up-down', octaves);
    const steps = Math.round(4 / rate);
    for (let i = 0; i < steps; i++) out.push(n(bar * 4 + i * rate, rate * 0.8, order[i % order.length]![0]!, vel * (i % 4 === 0 ? 1 : 0.75)));
  });
  return out;
}

const clip = (id: string, name: string, length: number, notes: DawNote[]): DawClip => ({ id, name, length, notes });

export function lowTideSong(): DawSong {
  const clips: DawClip[] = [
    clip('d-intro', 'Hats', 8, drums('intro')), clip('d-verse', 'Half beat', 8, drums('verse')), clip('d-build', 'Roll', 8, drums('build')),
    clip('d-drop', 'Drop beat', 8, drums('drop')), clip('d-break', 'Sparse', 8, drums('break')),
    clip('b-verse', 'Long low', 16, bass('verse')), clip('b-drop', 'Push', 16, bass('drop')), clip('b-outro', 'Fade low', 16, bass('outro')),
    clip('p-soft', 'Soft chords', 16, pad(0.45)), clip('p-full', 'Full chords', 16, pad(0.7)),
    clip('a-slow', 'Eighths', 16, arp(0.5, 1, 0.55)), clip('a-fast', 'Sixteenths', 16, arp(0.25, 2, 0.6)),
  ];
  const by = Object.fromEntries(clips.map((c) => [c.id, c]));
  //          Intro      Verse      Build      Drop       Break      Outro
  const slots: (string | null)[][] = [
    ['d-intro', 'd-verse', 'd-build', 'd-drop', 'd-break', 'd-intro'],
    [null, 'b-verse', 'b-verse', 'b-drop', null, 'b-outro'],
    ['p-soft', 'p-soft', 'p-full', 'p-full', 'p-soft', 'p-soft'],
    [null, 'a-slow', 'a-fast', 'a-fast', 'a-slow', null],
  ];
  const song: DawSong = {
    name: 'Low tide',
    bpm: 140,
    tracks: [
      { id: 'drums', name: 'Drums', instrument: 'drums', preset: 'Deep Halftime', color: 'var(--track-0)' },
      { id: 'bass', name: 'Bass', instrument: 'sub37', preset: 'Tar Floor', color: 'var(--track-7)' },
      { id: 'pad', name: 'Chords', instrument: 'wavetable', preset: 'Thin Pulse Pad', color: 'var(--track-9)' },
      { id: 'arp', name: 'Arp', instrument: 'three-osc', preset: 'Rubber Pluck', color: 'var(--track-4)' },
    ],
    scenes: ['Intro', 'Verse', 'Build', 'Drop', 'Break', 'Outro'].map((name) => ({ id: name.toLowerCase(), name })),
    slots,
    clips: by,
    arrangement: [],
    loop: null,
  };
  // The arrangement: the scenes in song order, so Arrangement plays the whole song out of the box.
  arrangeScenes(song, [[0, 8], [1, 16], [2, 8], [3, 16], [4, 8], [3, 16], [5, 8]]);
  song.loop = { start: 24 * BAR, end: 40 * BAR };
  return song;
}

/** Lay scenes end to end in the arrangement: [scene, bars] pairs. Replaces the arrangement. */
export function arrangeScenes(song: DawSong, plan: readonly (readonly [number, number])[]): void {
  song.arrangement = [];
  let at = 0, i = 0;
  for (const [s, bars] of plan) {
    song.tracks.forEach((_, t) => {
      const id = song.slots[t]?.[s];
      if (id) song.arrangement.push({ id: `arr${i++}`, track: t, start: at, length: bars * BAR, clip: id, offset: 0 });
    });
    at += bars * BAR;
  }
}

/* ---- Section colours (Structure Legend.md) ---------------------------------------------------------------------- */
/** Each section kind's colour, as the Structure track shows it in Live (Structure Legend.md), lifted for a dark page. */
export const SECTION_COLORS: Readonly<Record<string, string>> = {
  Intro: '#62b8e6', Verse: '#9cd27c', Build: '#e6cf5c', Drop: '#e8605c', Chorus: '#eea258', 'Half time': '#a585e8',
  Break: '#ee90b6', Breakdown: '#5ccfd2', Bridge: '#dc62d4', Outro: '#8d929b',
};
/** A section's colour by its kind: "Drop 2" takes Drop's, "Half time break" Half time's. Null when it is no kind. */
export function sectionColor(name: string): string | null {
  const kinds = Object.keys(SECTION_COLORS).sort((a, b) => b.length - a.length);
  const k = kinds.find((x) => name.toLowerCase().startsWith(x.toLowerCase()));
  return k ? SECTION_COLORS[k]! : null;
}

/* ---- The demo song: Static Bloom ---------------------------------------------------------------------------------- */
// "Static Bloom", written for senes on 6 Dec 2026 after the owner asked for "more g jones like": the sound of that world
// (half-time weight, glitchy stutters and pitch ramps, twinkling glassy grains, wide detuned pads, a wobbling sub, crunchy sparse drums, swells) in our
// own notes. Nothing is copied from any song. B harmonic minor (the project's home key), 145 BPM felt at 72.5:
// Bm, G, Em, F# two bars each, the raised F# pulling home, as in Hold the Static and the clip library's first entry.
// Scenes: Intro, Build, Drop, Half time, Drop 2, Outro, coloured by the Structure Legend.

/** Bm G Em F#: [root for the sub (octave 1), pad voicing]. Two bars each. */
const SB_CHORDS: readonly (readonly [number, readonly number[]])[] = [
  [35, [59, 62, 66, 71]], [31, [59, 62, 67, 71]], [28, [59, 64, 67, 71]], [30, [58, 61, 66, 70]],
];
const SB_LEN = 32; // the progression: 8 bars

/** A run of short notes: a stutter or a pitch ramp (`step` semitones per hit), velocity moving from v0 to v1. */
function run(t: number, hits: number, every: number, note: number, step: number, v0: number, v1: number, gate = 0.7): DawNote[] {
  return Array.from({ length: hits }, (_, i) => n(t + i * every, every * gate, note + Math.round(i * step), v0 + ((v1 - v0) * i) / Math.max(1, hits - 1)));
}

type SbDrums = 'intro' | 'build' | 'drop' | 'half' | 'drop2' | 'outro';
/** tumut, GM notes: 36 kick, 37 ghost (side stick), 38 snare, 39 clap, 42 closed hat, 46 open hat. */
function sbDrums(kind: SbDrums): DawNote[] {
  const out: DawNote[] = [];
  const bars = kind === 'build' ? 8 : kind === 'drop' || kind === 'drop2' ? 4 : kind === 'intro' || kind === 'half' || kind === 'outro' ? 4 : 2;
  for (let bar = 0; bar < bars; bar++) {
    const o = bar * 4;
    const last = bar === bars - 1;
    switch (kind) {
      case 'intro':
        // hats and ghosts only, the kick once every two bars
        if (bar % 2 === 0) out.push(n(o, 0.2, 36, 0.55));
        out.push(n(o + 1.5, 0.08, 42, 0.32), n(o + 2.75, 0.08, 37, 0.28), n(o + 3.5, 0.08, 42, 0.38));
        if (last) out.push(...run(o + 3, 4, 0.125, 42, 0, 0.15, 0.45, 0.5));
        break;
      case 'build':
        // the snare roll speeds up every two bars: quarters, eighths, sixteenths, thirty-seconds
        { const k = Math.floor(bar / 2);
          out.push(n(o, 0.2, 36, 0.85));
          out.push(...run(o, 4 * 2 ** k, 1 / 2 ** k, 38, 0, 0.3 + k * 0.12, 0.45 + k * 0.15, 0.5)); }
        break;
      case 'drop':
      case 'drop2':
        // half time: kick on 1, snare on 3, a syncopated second kick. Broken and busy on top (the sound profile asks
        // for 6-9 hits a second): sixteenth hats, ghost snares at 30-50 velocity a little late (+0.03 beat, ~12 ms).
        // Bar 3 drops the first beat out (a switch-up); bar 4 ends in a fill.
        if (bar !== 2) out.push(n(o, 0.25, 36, 1));
        out.push(n(o + 2, 0.25, 38, 1), n(o + 2, 0.2, 39, 0.55));
        for (const g of [0.75, 1.75, 2.75, 3.25]) out.push(n(o + g + 0.03, 0.08, 38, 0.3 + ((g * 7) % 2) * 0.1));
        out.push(n(o + (bar % 2 ? 3.5 : 2.75), 0.2, 36, 0.8));
        for (let i = 0; i < 16; i++) if (i !== 8 && !(bar === 2 && i < 4) && !(last && i >= 12)) out.push(n(o + i * 0.25, 0.05, 42, i % 4 === 0 ? 0.55 : i % 2 ? 0.28 : 0.4));
        out.push(n(o + 3.5, 0.3, 46, 0.45));
        if (bar === 1) out.push(...run(o + 3.5, 4, 0.125, 42, 0, 0.3, 0.6, 0.5)); // a 32nd hat stutter
        // the fill: 32nd snares climbing (drop 2 adds the clap and starts earlier)
        if (last) out.push(...(kind === 'drop' ? run(o + 3, 8, 0.125, 38, 0, 0.3, 0.85, 0.5) : [...run(o + 2.5, 12, 0.125, 38, 0, 0.25, 0.9, 0.5), n(o + 3.75, 0.2, 39, 0.8)]));
        if (kind === 'drop2') out.push(n(o + 1.25 + 0.03, 0.08, 37, 0.32), n(o + 3.75, 0.08, 37, 0.3));
        break;
      case 'half':
        // the floor drops out: a soft kick, a clap on 3 every other bar, air
        out.push(n(o, 0.3, 36, 0.7));
        if (bar % 2) out.push(n(o + 2, 0.25, 39, 0.6));
        out.push(n(o + 3.75, 0.08, 37, 0.22));
        break;
      case 'outro':
        out.push(n(o + 1, 0.08, 42, 0.3 - bar * 0.05), n(o + 3, 0.08, 42, 0.25 - bar * 0.04));
        if (bar === 0) out.push(n(o, 0.3, 36, 0.6));
        break;
    }
  }
  return out;
}

/** wubuw (Wobble Wub): the sub. Its own LFO does the wobble; the notes give it the half-time shape. */
function sbSub(kind: 'build' | 'drop' | 'half' | 'drop2' | 'outro'): DawNote[] {
  const out: DawNote[] = [];
  SB_CHORDS.forEach(([r], c) => {
    const o = c * 8;
    if (kind === 'build') { if (c === 3) out.push(n(o, 6, r, 0.55)); else out.push(n(o, 7.5, r, 0.6)); return; }
    if (kind === 'half') { out.push(n(o, 7.5, r, 0.55)); return; }
    if (kind === 'outro') { out.push(n(o, 7.5, r, 0.45 - c * 0.06)); return; }
    // drops: the root on 1, a growl up the octave in the gap, the root again behind the snare
    out.push(n(o, 1.5, r, 1), n(o + 1.75, 0.25, r + 12, 0.75), n(o + 2.5, 1.25, r, 0.9));
    out.push(n(o + 4, 1.5, r, 1), n(o + 6, 1, r + (kind === 'drop2' ? 7 : 0), 0.85));
    // the turn into the next chord: a ramp up (drop 2 climbs further, in 32nds)
    if (kind === 'drop2') out.push(...run(o + 7.25, 6, 0.125, r + 5, 1, 0.6, 0.9));
    else out.push(...run(o + 7.5, 4, 0.125, r, 1, 0.55, 0.8));
  });
  return out;
}

/** ziriz (Iron Bass): growl stabs that answer the sub between its notes, with pitch dives and climbs. */
function sbGrowl(kind: 'drop' | 'drop2'): DawNote[] {
  const out: DawNote[] = [];
  SB_CHORDS.forEach(([r, v], c) => {
    const o = c * 8, g = r + 12;
    out.push(n(o + 1, 0.4, g, 0.85), n(o + 3.25, 0.25, v[1]! - 12, 0.7));
    out.push(...run(o + 5, 4, 0.125, g + 12, -3, 0.9, 0.5)); // a dive
    if (kind === 'drop2') { out.push(n(o + 3.75, 0.2, g + 7, 0.6)); out.push(...run(o + 6.5, 6, 0.0833, g, 2, 0.4, 0.95)); } // a climb in triplet 32nds
  });
  return out;
}

/** polop (Choir Pad): wide chords; the half time adds a colour note on top. */
function sbPad(vel: number, ninth = false): DawNote[] {
  return SB_CHORDS.flatMap(([, v], c) => [
    ...v.map((note) => n(c * 8, 8, note, vel)),
    // one colour note on top, all in the key: the ninth over Bm and Em, the major seventh over G, the flat ninth over F#
    ...(ninth ? [n(c * 8 + 2, 6, [73, 78, 78, 79][c]!, vel * 0.8)] : []),
  ]);
}

/** A small fixed random walk (an LCG), so the twinkles look scattered but every load is the same song. */
function lcg(seed: number) { let x = seed >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

/** dusud (Shimmer, tuned to short glassy grains): the twinkle layer, the song's feature. Grains read wawaw's glass pad
 *  held on C3, jump by octaves and fifths, pan at random and ring out in a long tail. Notes stay within two octaves of
 *  C3 (dusud's pitch range). Builds swell in density; every drop is entered through a reverse sparkle: quickening,
 *  brightening hits that stop dead on the downbeat. */
function sbTwinkle(kind: 'intro' | 'build' | 'drop' | 'half' | 'drop2' | 'outro'): DawNote[] {
  const out: DawNote[] = [];
  const rnd = lcg({ intro: 3, build: 5, drop: 7, half: 11, drop2: 13, outro: 17 }[kind]);
  SB_CHORDS.forEach(([, v], c) => {
    const o = c * 8;
    const tones = [v[0]! - 12, v[1]! - 12, v[2]! - 12, v[3]! - 12, v[1]!, v[2]!].filter((x) => x <= 72);
    const pick = () => tones[Math.floor(rnd() * tones.length)]!;
    // scattered twinkles on a sixteenth grid: `count` per chord, velocity lo..hi
    const scatter = (count: number, lo: number, hi: number, from = 0, span = 8) => {
      const used = new Set<number>(), slots = span * 4;
      for (let i = 0; i < Math.min(count, slots); i++) {
        let step = Math.floor(rnd() * slots);
        while (used.has(step)) step = (step + 1) % slots;
        used.add(step);
        out.push(n(o + from + step / 4, 0.2, pick(), lo + rnd() * (hi - lo)));
      }
    };
    // the reverse sparkle: 16ths then 32nds, rising in pitch and velocity, ending just before the next downbeat
    const sparkle = (beats: number) => {
      const hits = beats * 6;
      for (let i = 0; i < hits; i++) {
        const at = o + 8 - beats + (i < beats * 2 ? i * 0.25 : beats / 2 + (i - beats * 2) * 0.125);
        if (at >= o + 8) break;
        const base = tones[i % tones.length]!, up = i > hits / 2 && base + 12 <= 72 ? 12 : 0;
        out.push(n(at, 0.12, base + up, 0.15 + (0.85 * i) / hits));
      }
    };
    switch (kind) {
      case 'intro': scatter(3, 0.25, 0.45); break;
      case 'build': scatter([4, 8, 14, 20][c]!, 0.3 + c * 0.1, 0.5 + c * 0.12, 0, c === 3 ? 6 : 8); if (c === 3) sparkle(2); break; // denser each chord
      case 'drop': scatter(4, 0.35, 0.6); if (c === 3) sparkle(1); break;
      case 'half': scatter(10, 0.35, 0.75); out.push(n(o, 6, v[3]! - 12, 0.35)); if (c === 3) sparkle(2); break; // the feature: a field of glass
      case 'drop2': scatter(6, 0.4, 0.7); if (c % 2 === 1) sparkle(1); break;
      case 'outro': scatter(Math.max(1, 4 - c), 0.4 - c * 0.07, 0.5 - c * 0.08); break;
    }
  });
  return out.sort((x, y) => x.t - y.t);
}

/** rinir (Glass Mallets): tikit's up-down arp over each chord, an octave up. */
function sbBells(rate: number, vel: number): DawNote[] {
  const out: DawNote[] = [];
  SB_CHORDS.forEach(([, v], c) => {
    const order = arpOrder(v.map((x) => x + 12), 'up-down', 1);
    const steps = Math.round(8 / rate);
    for (let i = 0; i < steps; i++) out.push(n(c * 8 + i * rate, rate * 0.9, order[i % order.length]![0]!, vel * (i % 3 === 0 ? 1 : 0.65)));
  });
  return out;
}

/** sasas (Static storm): reverse swells: a long rise of quickening hits that stops dead on the downbeat. */
function sbSwell(kind: 'intro' | 'build' | 'half'): DawNote[] {
  if (kind === 'intro') return [n(0, 30, 59, 0.25)];
  const start = kind === 'build' ? 8 : 24; // the last 8 bars of the build clip, the last 2 of the half time
  const out: DawNote[] = [...run(start, (SB_LEN - start) / 0.5 - 4, 0.5, 71, 0, 0.05, 0.6, 0.9)];
  out.push(...run(SB_LEN - 2, 16, 0.125, 71, 0, 0.6, 1, 0.9));
  return out;
}

export function demoSong(): DawSong {
  const L = SB_LEN;
  const clips: DawClip[] = [
    clip('d-intro', 'Ghost hats', 16, sbDrums('intro')), clip('d-build', 'Roll up', 32, sbDrums('build')),
    clip('d-drop', 'Crunch', 16, sbDrums('drop')), clip('d-half', 'Floor out', 16, sbDrums('half')),
    clip('d-drop2', 'Stutter', 16, sbDrums('drop2')), clip('d-outro', 'Last hats', 16, sbDrums('outro')),
    clip('s-build', 'Held low', L, sbSub('build')), clip('s-drop', 'Wobble', L, sbSub('drop')), clip('s-half', 'Deep hold', L, sbSub('half')),
    clip('s-drop2', 'Climb', L, sbSub('drop2')), clip('s-outro', 'Fade low', L, sbSub('outro')),
    clip('g-drop', 'Dives', L, sbGrowl('drop')), clip('g-drop2', 'Dive, climb', L, sbGrowl('drop2')),
    clip('p-intro', 'Haze', L, sbPad(0.35)), clip('p-build', 'Haze up', L, sbPad(0.42)), clip('p-drop', 'Under', L, sbPad(0.4)),
    clip('p-half', 'Bloom', L, sbPad(0.6, true)),
    clip('t-intro', 'First glints', L, sbTwinkle('intro')), clip('t-build', 'Glint swell', L, sbTwinkle('build')),
    clip('t-drop', 'Sparkle', L, sbTwinkle('drop')), clip('t-half', 'Glass field', L, sbTwinkle('half')),
    clip('t-drop2', 'Sparkles', L, sbTwinkle('drop2')), clip('t-outro', 'Last glints', L, sbTwinkle('outro')),
    clip('b-slow', 'Glass 8ths', L, sbBells(0.5, 0.5)), clip('b-fast', 'Glass 16ths', L, sbBells(0.25, 0.4)),
    clip('x-intro', 'Hiss bed', L, sbSwell('intro')), clip('x-build', 'Reverse', L, sbSwell('build')), clip('x-half', 'Swell in', L, sbSwell('half')),
  ];
  // Silence before the drops: every build clip goes quiet for the last half beat, so the drop lands out of nothing.
  for (const c of clips) if (c.id.endsWith('-build')) {
    const cut = c.length - 0.5;
    c.notes = c.notes.filter((x) => x.t < cut).map((x) => (x.t + x.len > cut ? { ...x, len: cut - x.t } : x));
  }
  const by = Object.fromEntries(clips.map((c) => [c.id, c]));
  //          Intro       Build       Drop       Half time   Drop 2      Outro
  const slots: (string | null)[][] = [
    ['d-intro', 'd-build', 'd-drop', 'd-half', 'd-drop2', 'd-outro'],
    [null, 's-build', 's-drop', 's-half', 's-drop2', 's-outro'],
    [null, null, 'g-drop', null, 'g-drop2', null],
    ['p-intro', 'p-build', 'p-drop', 'p-half', 'p-drop', 'p-intro'],
    ['t-intro', 't-build', 't-drop', 't-half', 't-drop2', 't-outro'],
    ['b-slow', null, null, 'b-slow', 'b-fast', 'b-slow'],
    ['x-intro', 'x-build', null, 'x-half', null, 'x-intro'],
  ];
  const scenes = ['Intro', 'Build', 'Drop', 'Half time', 'Drop 2', 'Outro'];
  const song: DawSong = {
    name: 'Static Bloom',
    bpm: 145,
    scale: [11, 1, 2, 4, 6, 7, 10], // B harmonic minor
    tracks: [
      { id: 'drums', name: 'Drums', instrument: 'drums', preset: 'Deep Halftime', color: 'var(--track-0)' },
      { id: 'sub', name: 'Sub', instrument: 'sub37', preset: 'Wobble Wub', color: 'var(--track-7)' },
      { id: 'growl', name: 'Growl', instrument: 'fm', preset: 'Iron Bass', color: 'var(--track-1)' },
      { id: 'pad', name: 'Haze', instrument: 'macro-osc', preset: 'Choir Pad', color: 'var(--track-9)' },
      // the twinkle layer: Shimmer's octave-and-fifth grains made short and quick, a wider pan, some reversed, a long tail
      { id: 'twinkle', name: 'Twinkle', instrument: 'granular', preset: 'Shimmer', color: 'var(--track-10)', feed: 1,
        params: { size: 45, density: 60, spray: 60, 'pitch.rand': 24, 'pitch.randMode': 3, spread: 1, reverse: 0.35, 'amp.attack': 0.005, 'amp.release': 3.2 } },
      { id: 'bells', name: 'Glass', instrument: 'resonator', preset: 'Glass Mallets', color: 'var(--track-6)' },
      { id: 'swell', name: 'Static', instrument: 'texture', preset: 'Static storm', color: 'var(--track-2)' },
    ],
    scenes: scenes.map((name) => ({ id: name.toLowerCase().replace(/\s+/g, '-'), name, color: sectionColor(name) ?? undefined })),
    slots,
    clips: by,
    arrangement: [],
    loop: null,
  };
  // Intro 8, Build 8, Drop 16, Half time 16, Build 8, Drop 2 16, Outro 8: 80 bars, about 2:12.
  arrangeScenes(song, [[0, 8], [1, 8], [2, 16], [3, 16], [1, 8], [4, 16], [5, 8]]);
  song.loop = { start: 16 * BAR, end: 32 * BAR };
  return song;
}
