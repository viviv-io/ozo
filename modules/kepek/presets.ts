// kepek's presets: whole states (wells, rings, coins, time mode, seed), so Keep and capture can rebuild any of them
// exactly. Engines are instruments registry ids; 'slices' is tumut's break, cut in sixteen.
import { type Coin, type KepekState, type Ring, type WellSettings, defaultWell } from './well';

const ring = (outer: number, gates: number, num: number, den: number, note: number, extra: Partial<Ring> = {}): Ring =>
  ({ outer, gates, meter: { num, den }, lapBars: 1, note, ...extra });
const coin = (id: string, target: string, r: number, speed: number, fall: number, extra: Partial<Coin> = {}): Coin =>
  ({ id, target, r, theta: 0, speed, mass: 1, fall, ...extra });
const well = (p: Partial<WellSettings>): WellSettings => ({ ...defaultWell(), ...p });

export interface KepekPreset { name: string; about: string; listen: string; state: KepekState }

export const PRESETS: readonly KepekPreset[] = [
  {
    name: 'Penny drop',
    about: 'One coin rolled in at the rim. It spirals down, speeding up, and ends in a roll that turns into the hole.',
    listen: 'A slow pulse that gathers into a drum roll, then starts again from the rim.',
    state: {
      version: 1, bpm: 120, seed: 1, time: 'gravity', morph: 0.5,
      wells: [well({ rings: [ring(1, 4, 4, 4, 38), ring(0.6, 4, 4, 4, 38), ring(0.3, 4, 4, 4, 38)], pitchFrom: 'ring', centre: 'loop', maxRate: 12, gate: 0.4 })],
      coins: [coin('penny', 'drums', 0.98, 1, 0.12)],
    },
  },
  {
    name: 'Orbit 5:7',
    about: 'Two stable orbits locked to the bar: five gates against seven. They line up again every bar.',
    listen: 'Five against seven: a lopsided cross-rhythm that resolves on every downbeat.',
    state: {
      version: 1, bpm: 108, seed: 2, time: 'locked', morph: 1,
      wells: [well({ rings: [ring(1, 5, 4, 4, 62, { notes: [62, 65, 69, 72, 69] }), ring(0.55, 7, 4, 4, 50, { notes: [50, 57, 53, 60, 57, 55, 52] })], pitchFrom: 'gate', centre: 'loop', gate: 0.6 })],
      coins: [coin('five', 'macro-osc', 0.8, 1, 0), coin('seven', 'three-osc', 0.4, 1, 0, { mass: 1.5 })],
    },
  },
  {
    name: 'Odd 7/8 groove',
    about: 'A 7/8 bar in the outer ring and a 4/4 pulse inside: polymeter that comes round every seven bars.',
    listen: 'A limping 7/8 bass against a steady four; count along and you lose the one, then find it again.',
    state: {
      version: 1, bpm: 126, seed: 3, time: 'locked', morph: 1,
      wells: [well({ rings: [ring(1, 7, 7, 8, 36, { notes: [36, 36, 43, 36, 39, 36, 46], chance: 0.9 }), ring(0.5, 4, 4, 4, 60, { notes: [60, 63, 67, 70] })], pitchFrom: 'gate', centre: 'loop', gate: 0.45 })],
      coins: [coin('bass', 'sub37', 0.85, 1.15, 0), coin('keys', 'wavetable', 0.35, 1, 0, { mass: 0.7 })],
    },
  },
  {
    name: 'Rolling 11',
    about: 'Eleven gates in 11/16, with a coin falling slowly through it: the grid holds while the density climbs.',
    listen: 'A fast 11/16 figure that fills in as the coin drops, then thins out when it loops to the rim.',
    state: {
      version: 1, bpm: 140, seed: 11, time: 'morph', morph: 0.75,
      wells: [well({ rings: [ring(1, 11, 11, 16, 0), ring(0.5, 11, 11, 16, 0)], pitchFrom: 'scale', root: 57, scale: 'phrygian', centre: 'loop', maxRate: 8, gate: 0.35 })],
      coins: [coin('eleven', 'fm', 0.95, 0.75, 0.2)],
    },
  },
  {
    name: 'Binary star',
    about: 'Two coins dropped at different speeds. The first to reach the centre waits there; when the second arrives they merge into one body that plays both notes as a chord on both engines.',
    listen: 'Two separate lines, a short silence, then a chord voice played by both engines at once.',
    state: {
      version: 1, bpm: 96, seed: 4, time: 'gravity', morph: 0.5,
      wells: [well({ rings: [ring(1, 6, 4, 4, 60), ring(0.6, 6, 4, 4, 64), ring(0.3, 6, 4, 4, 67)], pitchFrom: 'coin', centre: 'merge', maxRate: 6, capMode: 'roll', gate: 0.7, kepler: 0.8 })],
      coins: [coin('alpha', 'wavetable', 0.9, 0.8, 0.28, { notes: [57, 60, 64] }), coin('beta', 'additive', 0.7, 1.2, 0.18, { notes: [64, 67, 71], theta: 0.5 })],
    },
  },
  {
    name: 'Wormhole relay',
    about: 'Two wells. A coin swallowed by the first comes out of the second, which plays another engine, and back again.',
    listen: 'A phrase on one engine that falls away, then reappears on a second engine in a new meter, back and forth.',
    state: {
      version: 1, bpm: 118, seed: 5, time: 'morph', morph: 0.6,
      wells: [
        well({ rings: [ring(1, 5, 5, 4, 0), ring(0.5, 5, 5, 4, 0)], pitchFrom: 'scale', root: 50, scale: 'dorian', centre: 'wormhole', target: 'three-osc', gate: 0.5 }),
        well({ rings: [ring(1, 7, 7, 8, 0), ring(0.5, 7, 7, 8, 0)], pitchFrom: 'scale', root: 62, scale: 'dorian', centre: 'wormhole', target: 'macro-osc', gate: 0.4 }),
      ],
      coins: [coin('traveller', 'three-osc', 0.95, 1, 0.3)],
    },
  },
  {
    name: 'Spiral breakbeat',
    about: "tumut's break cut in sixteen slices, one per gate. A coin spiralling in replays the slices faster and faster, then rolls on the last ones.",
    listen: 'The break plays in order at first, then speeds up into stutters and rolls, then snaps back to the top.',
    state: {
      version: 1, bpm: 170, seed: 6, time: 'locked', morph: 1,
      wells: [well({
        rings: [ring(1, 16, 4, 4, 36, { notes: Array.from({ length: 16 }, (_, i) => 36 + i), lapBars: 2, grid: 16 }), ring(0.45, 16, 4, 4, 36, { notes: Array.from({ length: 16 }, (_, i) => 36 + i), grid: 32 })],
        pitchFrom: 'gate', centre: 'loop', maxRate: 8, gate: 0.95,
      })],
      coins: [coin('break', 'slices', 0.99, 0.5, 0.1, { mass: 1.4 })],
    },
  },
  {
    name: 'Rule ring',
    about: 'Step components on the gates of one locked 7/8 orbit: a ratchet, a gate every other lap, a jump back, a random scale note, a filter lock, a pulse; and a motion coin that sends scene and colour changes to the visuals.',
    listen: 'A 7/8 riff that changes shape from lap to lap: a triplet stutter on 3, a note that only comes every second time, an open-filter stab on 6, and the riff skipping back on itself.',
    state: {
      version: 1, bpm: 122, seed: 12, time: 'locked', morph: 1,
      wells: [well({
        rings: [ring(1, 7, 7, 8, 45, {
          notes: [45, 48, 52, 45, 55, 53, 50],
          rules: { 0: { firstOnly: false }, 2: { ratchet: 3 }, 4: { every: { n: 2 } }, 5: { locks: { 'filter.cutoff': 4200, 'filter.res': 9 } }, 6: { random: true, jump: 1, every: { n: 4 } }, 3: { pulse: true, chance: 0.6 } },
        }), ring(0.5, 4, 4, 4, 0, { motion: 'scene' })],
        pitchFrom: 'gate', root: 45, scale: 'dorian', centre: 'loop', maxRate: 12, gate: 0.5,
      })],
      coins: [coin('riff', 'three-osc', 0.9, 1, 0), coin('lights', 'three-osc', 0.4, 1, 0, { motion: 'colour' })],
    },
  },
  {
    name: 'Song: fall, orbit, break',
    about: 'Pattern chaining: Penny drop for 4 bars, Orbit 5:7 for 8, Spiral breakbeat for 8, then round again.',
    listen: 'Three scenes in a row, each change on the bar line: the roll, the cross-rhythm, then the break.',
    state: {
      version: 1, bpm: 120, seed: 1, time: 'gravity', morph: 0.5, wells: [defaultWell()], coins: [],
      chain: [{ preset: 'Penny drop', bars: 4 }, { preset: 'Orbit 5:7', bars: 8 }, { preset: 'Spiral breakbeat', bars: 8 }],
    },
  },
  {
    name: 'Ambient: slow orbit',
    about: 'One heavy coin far out, barely falling, on a pentatonic scale. A lap takes several bars.',
    listen: 'Sparse bell-like notes, a little brighter each time round as the coin edges inward.',
    state: {
      version: 1, bpm: 72, seed: 7, time: 'gravity', morph: 0.5,
      wells: [well({ rings: [ring(1, 5, 4, 4, 0, { chance: 0.8 }), ring(0.6, 7, 4, 4, 0, { chance: 0.7 })], pitchFrom: 'scale', root: 57, scale: 'major-pent', centre: 'loop', gate: 1, kepler: 0.6 })],
      coins: [coin('moon', 'resonator', 0.95, 0.2, 0.02, { mass: 3 })],
    },
  },
  {
    name: 'Ambient: twin moons',
    about: 'Two slow coins on lydian, a long way apart, never quite lining up.',
    listen: 'Two soft voices drifting past each other; a chord forms and dissolves now and then.',
    state: {
      version: 1, bpm: 64, seed: 8, time: 'gravity', morph: 0.5,
      wells: [well({ rings: [ring(1, 3, 4, 4, 0), ring(0.65, 5, 4, 4, 0), ring(0.35, 9, 4, 4, 0)], pitchFrom: 'scale', root: 53, scale: 'lydian', centre: 'loop', gate: 1, kepler: 0.5, maxRate: 2 })],
      coins: [coin('io', 'granular', 0.9, 0.17, 0.015, { mass: 2.5 }), coin('europa', 'texture', 0.55, 0.23, 0.01, { mass: 2, theta: 0.37 })],
    },
  },
];

export const presetByName = (name: string): KepekPreset | undefined => PRESETS.find((p) => p.name === name);
/** A fresh copy (presets are never changed in place). */
export const presetState = (name: string): KepekState => structuredClone((presetByName(name) ?? PRESETS[0]!).state);
