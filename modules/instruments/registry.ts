// The registry of playable engines: the Instruments gallery, its player and the Keys page's Sound picker all read
// this list, so a new engine shows up everywhere by adding one entry. Engines load on demand (a dynamic import), so
// the page only pays for an engine when it plays. Phrases are original, written for these previews.
//
// Adding an engine: give it an id, its public name, one line on what kind of synthesis it is, three to five of its
// own presets to feature, a short phrase (beats at the phrase's tempo), the keyboard's starting octave, and `load`.
// If it has its own panel (a pad, a tune list), add a case to `EnginePanel` in InstrumentsPage.tsx.
import '../../src/sharedFlag';
import type { Phrase, Playable } from './types';
import { busRouted } from '../bus/flag';
import { routing } from '../bus/router';
import { mountSpace } from '../space/mount';

export interface InstrumentDef {
  /** Registry id: routes (#/instruments/<id>) and saved settings use it. */
  id: string;
  /** Public name: the engine's palindrome (~/singularity/viviv/NAMES.md, "Engine names"). Code names stay in ids. */
  name: string;
  /** A plain subtitle under the name, e.g. "Subtractive synth". */
  subtitle: string;
  /** One line: what kind of synthesis it is. */
  kind: string;
  /** A sentence or two for the player's header. */
  about: string;
  /** Presets (or styles) shown on the gallery card, by the engine's preset name. The first is the default. */
  featured: readonly string[];
  /** The Play preview. */
  phrase: Phrase;
  /** The octave the computer keys start on (A plays C of it) when the player opens; the piano starts an octave lower. */
  octave: number;
  /** An engine-specific panel in the player. */
  panel?: 'vox' | 'chip' | 'additive' | 'sampler' | 'vocoder' | 'texture' | 'granular' | 'catcher' | 'nature';
  /** Params the generic controls leave out (an engine panel draws them instead). */
  hide?: (id: string) => boolean;
  load: () => Promise<Playable>;
}

const n = (at: number, dur: number, note: number, vel = 0.8) => ({ at, dur, note, vel });

const ALL_INSTRUMENTS: readonly InstrumentDef[] = [
  {
    id: 'three-osc',
    name: 'wawaw',
    subtitle: 'Subtractive synth',
    kind: 'Subtractive: three oscillators into a resonant low-pass with two envelopes.',
    about: 'The classic analogue-style voice: saws, squares, triangles and sines, detuned and stacked, shaped by a low-pass filter and its envelope.',
    featured: ['Round Bass', 'Brass Lead', 'Slow Glass Pad', 'Rubber Pluck'],
    phrase: { bpm: 140, notes: [n(0, 0.45, 35), n(0.5, 0.45, 35), n(1, 0.9, 38), n(2, 0.45, 42), n(2.5, 0.45, 43), n(3, 0.9, 42, 0.9)] },
    octave: 2,
    load: async () => { const { ThreeOscSynth } = await import('../synths/three-osc/engine'); return new ThreeOscSynth(); },
  },
  {
    id: 'wavetable',
    name: 'tabat',
    subtitle: 'Wavetable synth',
    kind: 'Wavetable: one oscillator scanning generated tables, its position swept by an envelope.',
    about: 'One oscillator reads a table of 64 frames drawn in code (basic morph, vowel formants, digital pulse); the envelope can sweep the frame, so a note changes colour as it plays.',
    featured: ['Morph Keys', 'Talking Bass', 'Thin Pulse Pad'],
    phrase: { bpm: 100, notes: [n(0, 0.9, 59), n(0, 0.9, 62), n(0, 0.9, 66), n(1, 0.9, 55), n(1, 0.9, 59), n(1, 0.9, 62), n(2, 1.8, 54), n(2, 1.8, 58), n(2, 1.8, 61)] },
    octave: 4,
    load: async () => { const { WavetableSynth } = await import('../synths/wavetable/engine'); return new WavetableSynth(); },
  },
  {
    id: 'vox',
    name: 'vovov',
    subtitle: 'Vocal synth',
    kind: 'Formant voice: a glottal pulse and breath through eight vowel resonators, sung as syllables.',
    about: 'Vocal chops and vowels made from scratch, with 51 styles. Drag the vowel pad to sing between vowels, or type the syllables each note sings.',
    featured: ['melodic_dubstep_aah_lead', 'choir_pad_dark_ooh', 'psy_alien_vowel_morph', 'future_bass_bright_chops'],
    phrase: { bpm: 120, notes: [n(0, 0.45, 59), n(0.5, 0.45, 62), n(1, 0.95, 66), n(2, 0.45, 64), n(2.5, 1.4, 62)] },
    octave: 4,
    panel: 'vox',
    load: async () => { const { VoxEngine } = await import('../vox/engine'); return new VoxEngine(); },
  },
  {
    id: 'pipip',
    name: 'pipip',
    subtitle: 'Chiptune synth',
    kind: 'Chiptune: pulse, 4-bit triangle and wave, noise and 8-bit samples, moving in sixtieth-of-a-second ticks.',
    about: 'The keygen chip voices on the keys: pulse width and PWM, arpeggios, vibrato and zaps per tick, NES-, Game Boy-, C64- and Amiga-style characters, and the tracker tunes to play along to.',
    featured: ['Square Lead', 'Arp Chords', 'Wave Bass', 'Laser Zap'],
    phrase: { bpm: 150, notes: [n(0, 0.25, 71), n(0.25, 0.25, 74), n(0.5, 0.25, 78), n(0.75, 0.25, 83), n(1, 0.5, 81), n(1.5, 0.5, 78), n(2, 1, 79, 0.9)] },
    octave: 4,
    panel: 'chip',
    load: async () => { const { ChipKeysEngine } = await import('../synths/chip-keys/engine'); return new ChipKeysEngine(); },
  },
  {
    id: 'fm',
    name: 'ziriz',
    subtitle: 'FM synth',
    kind: 'FM: four sine operators in phase modulation, eight algorithms, feedback on op 4.',
    about: 'Four operators, each with a ratio or fixed frequency and its own envelope, level, velocity and key scale, wired by one of eight algorithms: bells, tines, metallic bass, brass, glass and FM drums.',
    featured: ['Lantern Bell', 'Tine Keys', 'Iron Bass', 'Brass Stab', 'FM Kick'],
    phrase: { bpm: 110, notes: [n(0, 0.45, 66), n(0.5, 0.45, 71), n(1, 0.45, 74), n(1.5, 0.45, 73), n(2, 1.8, 71, 0.9)] },
    octave: 4,
    load: async () => { const { FmSynth } = await import('../synths/fm/engine'); return new FmSynth(); },
  },
  {
    id: 'additive',
    name: 'humuh',
    subtitle: 'Additive synth',
    kind: 'Additive: up to 32 sine partials from two drawn spectra, morphed by an envelope.',
    about: 'Draw two harmonic spectra and morph between them over the note (all at once, or each partial on its own curve), with odd/even balance, brightness tilt and an inharmonic stretch for bells. Nothing ever plays above Nyquist.',
    featured: ['Drawbar Organ', 'Evolving Morph', 'Choir Ah to Oo', 'Stretched Bell'],
    phrase: { bpm: 90, notes: [n(0, 1.9, 59), n(0, 1.9, 62), n(0, 1.9, 66), n(2, 1.9, 57), n(2, 1.9, 61), n(2, 1.9, 64)] },
    octave: 4,
    panel: 'additive',
    hide: (id) => /^[ab]\.\d+$/.test(id),
    load: async () => { const { AdditiveSynth } = await import('../synths/additive/engine'); return new AdditiveSynth(); },
  },
  {
    id: 'drums',
    name: 'tumut',
    subtitle: 'Drum machine',
    kind: 'Synthesized drums: thirteen voices, six machine models and a break builder, no samples.',
    about: 'A drum machine where every sound is synthesized: kick, snare, clap, rim, two hats with choke, three toms, cowbell, crash, ride and a noise texture. Keys play the General MIDI drum map (C2 kick, D2 snare, F#2 closed hat, A#2 open hat, C#3 crash).',
    featured: ['Tight Techno', 'Model F · Rush (DnB)', 'Dusty Boom-Bap', 'Model A · Boom', 'Deep Halftime', 'Synth Breaks', 'Chip Kit'],
    phrase: { bpm: 130, notes: [n(0, 0.2, 36, 1), n(0.5, 0.2, 42, 0.6), n(1, 0.2, 39, 0.9), n(1, 0.2, 36), n(1.5, 0.2, 46, 0.7), n(2, 0.2, 36, 1), n(2.5, 0.2, 42, 0.6), n(2.75, 0.2, 36, 0.7), n(3, 0.2, 38, 0.9), n(3.5, 0.2, 49, 0.8)] },
    octave: 2,
    load: async () => { const { DrumMachine } = await import('../synths/drums/engine'); return new DrumMachine(); },
  },
  {
    id: 'physical',
    name: 'gonog',
    subtitle: 'Physical modelling synth',
    kind: 'Physical modelling: a plucked string, a bank of up to 24 struck or bowed modes, or a bowed string and a blown flute.',
    about: 'Instruments built from their physics: a Karplus-Strong string with stiffness, pick position and a body; bells, bars, glass, plates, tubes and pans struck by a mallet or rubbed by a bow; a waveguide bow and a jet-and-bore flute, with sympathetic strings.',
    featured: ['Nylon Pluck', 'Kalimba', 'Tubular Bell', 'Bowed Drone', 'Breathy Flute'],
    phrase: { bpm: 96, notes: [n(0, 0.45, 62), n(0.5, 0.45, 66), n(1, 0.45, 69), n(1.5, 0.45, 74), n(2, 1.8, 73, 0.9)] },
    octave: 4,
    load: async () => { const { PhysicalSynth } = await import('../synths/physical/engine'); return new PhysicalSynth(); },
  },
  {
    id: 'sampler',
    name: 'lupul',
    subtitle: 'Sampler',
    kind: 'Sampler: your approved Pool sounds across the keys, pitched by resampling (cubic, mip-levelled to ±24 st).',
    about: 'Pick sounds from the approved Pool by id, type, tags and mood; spread them across the keys or make a velocity pair; loop with crossfade, reverse, one-shot, or slice a loop to pads. Kits save ids and settings, never audio. Silent until you add a sound.',
    featured: ['Init', 'Held Pad', 'Dark Hit', 'Glide Bass', 'Chop Pads'],
    phrase: { bpm: 120, notes: [n(0, 0.9, 48), n(1, 0.9, 55), n(2, 0.9, 51), n(3, 0.9, 53)] },
    octave: 3,
    panel: 'sampler',
    load: async () => { const { SamplerEngine } = await import('../synths/sampler/engine'); return new SamplerEngine(); },
  },
  {
    id: 'vocoder',
    name: 'robor',
    subtitle: 'Vocoder',
    kind: 'Channel vocoder: 16 to 32 bands of a talker shape the carrier, with band and formant shift and freeze.',
    about: "vovov sings your keys and its vowels shape a saw, pulse or noise chord, pipip's pulse, or another engine. The mic (live only, never recorded) or an approved Pool sound can talk instead.",
    featured: ['Robot choir', 'Talk-bass', 'Whisper pad', 'Chip voice', 'Frozen vowel drone'],
    phrase: { bpm: 96, notes: [n(0, 1.9, 50), n(0, 1.9, 57), n(0, 1.9, 62), n(2, 1.9, 48), n(2, 1.9, 55), n(2, 1.9, 64)] },
    octave: 3,
    panel: 'vocoder',
    load: async () => { const { VocoderEngine } = await import('../synths/vocoder/engine'); return new VocoderEngine(); },
  },
  {
    id: 'texture',
    name: 'sasas',
    subtitle: 'Noise and texture',
    kind: 'Noise beds: white, pink, brown, velvet and crackle, with wind, rain, vinyl, room, tape, sub and hum generators.',
    about: 'Beds to sit under a track, from night wind to a worn record, with slow drift and wide stereo. Keys play pitched, resonant noise; the bed runs from its Start bed button.',
    featured: ['Whistle keys', 'Night wind', 'Light rain', 'Worn record', 'Static storm'],
    phrase: { bpm: 70, notes: [n(0, 1.8, 69, 0.7), n(2, 1.8, 76, 0.7), n(4, 3.5, 74, 0.7)] },
    octave: 4,
    panel: 'texture',
    load: async () => { const { TextureEngine } = await import('../synths/texture/engine'); return new TextureEngine(); },
  },
  {
    id: 'sub37',
    name: 'wubuw',
    subtitle: 'Analog-style mono synth',
    kind: 'Subtractive mono/duo: two morphing oscillators with hard sync, a sub and noise into a driven 4-pole ladder.',
    about: 'A fat two-oscillator analog-style mono synth: triangle-to-pulse oscillators, a locked sub, feedback and a driven ladder filter (6 to 24 dB) with two looping envelopes, two LFOs and glide. Mono or duo (two notes on the two oscillators).',
    featured: ['Tar Floor', 'Rubber Acid', 'Solar Lead', 'Wobble Wub', 'Sync Scream'],
    phrase: { bpm: 124, notes: [n(0, 0.45, 35), n(0.5, 0.7, 47), n(1, 0.45, 38), n(1.5, 0.45, 35), n(2, 0.95, 42, 0.9), n(3, 0.45, 40), n(3.5, 0.45, 38)] },
    octave: 2,
    load: async () => { const { Sub37Synth } = await import('../synths/sub37/engine'); return new Sub37Synth(); },
  },
  {
    id: 'granular',
    name: 'dusud',
    subtitle: 'Granular synth',
    kind: 'Granular: clouds of short grains from a Pool sound, the live input or another engine, pitched cleanly to ±24 st.',
    about: 'Pick an approved Pool sound, open the live input (memory only, never recorded) or feed it another engine, then play: position, scan and freeze move through the sound; size, density, spray, pitch with per-grain random, window, reverse and spread shape the cloud. Keys track pitch from the sound\'s root. Silent until a source is picked.',
    featured: ['Cloud Pad', 'Shimmer', 'Frozen Texture', 'Stutter', 'Dust'],
    phrase: { bpm: 80, notes: [n(0, 3.5, 48, 0.7), n(0, 3.5, 55, 0.7), n(0, 3.5, 60, 0.7), n(4, 3.5, 51, 0.7), n(4, 3.5, 58, 0.7)] },
    octave: 3,
    panel: 'granular',
    load: async () => { const { GranularEngine } = await import('../synths/granular/engine'); return new GranularEngine(); },
  },
  {
    id: 'catcher',
    name: 'nemen',
    subtitle: 'Sample anything (experimental)',
    kind: 'Sampler for any source: the mic, a tab, the system sound, an ozo sound, a file or a video, caught and played at once.',
    about: 'Listen to anything, catch the last seconds (or record, or drop a file), and play it straight away: one-shot, across the keys, as slices on its hits, or frozen into grains, through a lofi chain (wow and flutter, bits and rate, vinyl, low-pass). Every capture is measured and tagged; the dice rolls a random region. Memory only: nothing is uploaded. Silent until you catch something.',
    featured: ['Dusty Keys', 'SP Chops', 'Cassette Freeze', 'Half Speed', 'Next Room Radio'],
    phrase: { bpm: 84, notes: [n(0, 0.9, 60), n(1, 0.45, 63), n(1.5, 0.45, 67), n(2, 1.4, 65, 0.7)] },
    octave: 3,
    panel: 'catcher',
    hide: (id) => id === 'region.start' || id === 'region.end',
    load: async () => { const { CatcherEngine } = await import('../synths/catcher/engine'); return new CatcherEngine(); },
  },
  {
    id: 'macro-osc',
    name: 'polop',
    subtitle: 'Macro oscillator',
    kind: 'Macro oscillator: 24 synthesis models (analog, FM, wavetable, chords, speech, strings, drums) behind three knobs, through a low-pass gate.',
    about: 'Pick a model, then shape it with harmonics, timbre and morph; the low-pass gate plucks, holds or drones each note, up to 16 voices. Built on open-source eurorack DSP (MIT), compiled to WebAssembly; every input can be patched in the Playground.',
    featured: ['Rubber Pluck', 'Glass Keys', 'Choir Pad', 'Wave Bass', 'Modal Mallet'],
    phrase: { bpm: 118, notes: [n(0, 0.4, 60), n(0.5, 0.4, 63), n(1, 0.4, 67), n(1.5, 0.4, 70), n(2, 0.9, 72, 0.9), n(3, 0.4, 67), n(3.5, 0.4, 63)] },
    octave: 4,
    load: async () => { const { MacroOscSynth } = await import('../synths/macro-osc/engine'); return new MacroOscSynth(); },
  },
  {
    id: 'resonator',
    name: 'rinir',
    subtitle: 'Resonator',
    kind: 'Resonator: modal bars, plucked and sympathetic strings and an FM voice, struck round-robin across up to four voices.',
    about: 'Each key strums the next of up to four voices, which ring out on their own; structure, brightness, damping and position shape the body. Built on open-source eurorack DSP (MIT), compiled to WebAssembly; in the Playground any audio can excite it.',
    featured: ['Glass Mallets', 'Nylon', 'Bell Tree', 'Sitar Drone', 'Plate Wash'],
    phrase: { bpm: 96, notes: [n(0, 0.5, 57), n(0.5, 0.5, 64), n(1, 0.5, 69), n(1.5, 0.5, 71), n(2, 0.5, 72), n(2.5, 0.5, 71), n(3, 1, 64, 0.9)] },
    octave: 4,
    load: async () => { const { ResonatorSynth } = await import('../synths/resonator/engine'); return new ResonatorSynth(); },
  },
  {
    id: 'nature',
    name: 'nature',
    subtitle: 'Nature beds (name pending)',
    kind: 'Generative outdoor scenes: bubble resonators, FM bird calls, cricket pulse trains, formant frogs, fire, wind and thunder, all synthesised.',
    about: 'A bed that never loops: water, birds, insects, fire, wind and thunder from seeded schedulers, on an XY pad (time of day, closeness) with weather and warmth. Keys fire events (a wren, a log pop, thunder); the bed runs from its Start bed button, and its own page (#/nature) has the scenes and layers.',
    featured: ['Campfire', 'Creek at dawn', 'Summer night', 'Rainy forest'],
    phrase: { bpm: 60, notes: [n(0, 0.5, 60, 0.9), n(1, 0.5, 62, 0.7), n(2, 0.5, 76, 0.9), n(3, 1, 64, 0.6)] },
    octave: 4,
    panel: 'nature',
    load: async () => { const { NatureEngine } = await import('../synths/nature/engine'); return new NatureEngine(); },
  },
];

/** lupul (the sampler) plays only the owner's approved Pool, which stays on his machine: the shared studio build
 *  (modules/ozo-studio) leaves it out. Every other engine makes its own sound in the browser. */
export const POOL_ONLY: readonly string[] = ['sampler'];
export const INSTRUMENTS: readonly InstrumentDef[] = __OZO_SHARED__ ? ALL_INSTRUMENTS.filter((i) => !POOL_ONLY.includes(i.id)) : ALL_INSTRUMENTS;

export const instrumentById = (id: string): InstrumentDef | undefined => INSTRUMENTS.find((i) => i.id === id);

/** Problems with the registry (tests): duplicate ids, empty fields, featured presets the engine lacks. */
export function registryProblems(list: readonly InstrumentDef[], engines: Record<string, Playable>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const d of list) {
    if (seen.has(d.id)) out.push(`${d.id}: duplicate id`);
    seen.add(d.id);
    if (!/^[a-z0-9-]+$/.test(d.id)) out.push(`${d.id}: id must be lower-case letters, digits and dashes`);
    if (!d.name.trim() || !d.subtitle.trim() || !d.kind.trim() || !d.about.trim()) out.push(`${d.id}: name, subtitle, kind and about are required`);
    if (d.featured.length < 1) out.push(`${d.id}: feature at least one preset`);
    if (!d.phrase.notes.length || d.phrase.bpm <= 0) out.push(`${d.id}: the phrase is empty`);
    if (!Number.isInteger(d.octave) || d.octave < 1 || d.octave > 7) out.push(`${d.id}: octave must be 1 to 7`);
    const e = engines[d.id];
    if (e) for (const p of d.featured) if (!e.presets.some((x) => x.name === p)) out.push(`${d.id}: no preset "${p}"`);
  }
  return out;
}

/** One engine instance per registry entry for the whole app (gallery, player and Keys share it), kept on globalThis
 *  so a hot update never opens a second AudioContext for the same engine. */
const cache = ((globalThis as { __ozoInstruments?: Map<string, Promise<Playable>> }).__ozoInstruments ??= new Map());

/** With the bus flag on (modules/bus), an engine that can be hosted plays into its own channel on the routing core
 *  (`inst:<id>`) instead of the speakers. Engines with their own context (vovov, pipip, tumut, robor) stay direct. */
function mountOnBus(d: InstrumentDef, e: Playable): void {
  const h = e as Playable & { hostIn?(ctx: AudioContext, dest: AudioNode): void };
  if (!h.hostIn || !busRouted()) return;
  const r = routing();
  h.hostIn(r.ctx, r.channel(`inst:${d.id}`, { name: d.name, source: 'engine' }).input);
}

export function getEngine(id: string): Promise<Playable> {
  const d = instrumentById(id);
  if (!d) return Promise.reject(new Error(`no instrument ${id}`));
  let p = cache.get(id);
  if (!p) {
    // Space (modules/space) mounts on every engine: width, voice placement, room and the 4D moves.
    p = d.load().then((e) => { mountOnBus(d, e); mountSpace(e, d.id, { bpm: d.phrase.bpm }); e.loadPreset(d.featured[0]!); return e; });
    cache.set(id, p);
  }
  return p;
}

/** A preset's label: vovov's presets are style ids, shown by genre and name. */
export function presetLabel(engine: Playable, name: string): string {
  const styles = (engine as { styles?: readonly { id: string; genre: string; name: string }[] }).styles;
  const st = styles?.find((s) => s.id === name);
  return st ? `${st.name} (${st.genre})` : name;
}
