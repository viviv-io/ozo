// ozo's engines and their icon glyphs: the single source for every engine icon (the SVG build, the EngineIcon
// component, the rail glyphs, and the design pass at ~/singularity/viviv/personal/design-pass/passes/engine-icons).
// Grid: 48 × 48, a 2 px keyline (the plate's edge), glyphs live inside 8..40. Every stroke is 2 px with round caps
// and joins; corners on boxes are 2 px radius (plates 12). `detail` parts are dropped for the mono glyph and the
// 16 px cut, so each glyph still reads as one clear shape at small sizes. No third-party marks or logos.

export type Part = {
  /** SVG element name. */
  el: 'path' | 'circle' | 'rect' | 'line' | 'ellipse' | 'polyline';
  /** Its attributes (geometry only; colour comes from the treatment). */
  a: Record<string, string | number>;
  /** Filled shape (grains, dots, pixels) instead of a stroke. */
  fill?: boolean;
  /** Fine detail: dropped from the mono glyph and the 16 px cut. */
  detail?: boolean;
  /** Fainter (back layers, echoes): 0..1. */
  dim?: number;
};

export type Engine = {
  /** Public palindrome (NAMES.md), or a working label while the name is pending. */
  name: string;
  /** Code name in ozo (registry id), or '' when none yet. */
  code: string;
  /** One line: what it is. */
  what: string;
  /** in ozo (Instruments), tool (in ozo outside Instruments), planned, or name pending. */
  status: 'in ozo' | 'tool' | 'planned' | 'name pending';
  /** What the icon draws, for the sheet. */
  draws: string;
  parts: Part[];
};

const p = (d: string, x: Partial<Part> = {}): Part => ({ el: 'path', a: { d }, ...x });
const c = (cx: number, cy: number, r: number, x: Partial<Part> = {}): Part => ({ el: 'circle', a: { cx, cy, r }, ...x });
const r = (x0: number, y0: number, w: number, h: number, rx = 2, x: Partial<Part> = {}): Part => ({ el: 'rect', a: { x: x0, y: y0, width: w, height: h, rx }, ...x });
const l = (x1: number, y1: number, x2: number, y2: number, x: Partial<Part> = {}): Part => ({ el: 'line', a: { x1, y1, x2, y2 }, ...x });
const e = (cx: number, cy: number, rx: number, ry: number, rot: number, x: Partial<Part> = {}): Part => ({ el: 'ellipse', a: { cx, cy, rx, ry, transform: `rotate(${rot} ${cx} ${cy})` }, ...x });

export const ENGINES: Engine[] = [
  // ---------------------------------------------------------------- synth engines in Instruments
  {
    name: 'ziriz', code: 'fm', status: 'in ozo', what: 'FM synth: four sine operators modulating each other.',
    draws: 'Operators orbiting a carrier.',
    parts: [c(24, 24, 3.2, { fill: true }), e(24, 24, 15, 6.5, -32), e(24, 24, 15, 6.5, 32, { dim: 0.7 }), c(36.6, 16.2, 2.6, { fill: true }), c(11.4, 16.2, 2.6, { fill: true, detail: true }), c(24, 39, 2.2, { fill: true, detail: true })],
  },
  {
    name: 'dusud', code: 'granular', status: 'in ozo', what: 'Granular: clouds of tiny grains from a sound.',
    draws: 'A cloud made of grains.',
    parts: [c(15, 26, 4.2, { fill: true }), c(24, 20, 5.2, { fill: true }), c(33, 25, 4.4, { fill: true }), c(22, 31, 3.4, { fill: true }), c(29, 33, 2.4, { fill: true, detail: true }), c(10, 33, 1.6, { fill: true, detail: true, dim: 0.7 }), c(39, 18, 1.6, { fill: true, detail: true, dim: 0.7 }), c(18, 13, 1.4, { fill: true, detail: true, dim: 0.6 }), c(37, 35, 1.2, { fill: true, detail: true, dim: 0.5 })],
  },
  {
    name: 'gonog', code: 'physical', status: 'in ozo', what: 'Physical modelling: plucked, struck and bowed bodies.',
    draws: 'A struck string between two pegs, and the mallet.',
    parts: [c(9, 22, 2.2, { fill: true }), c(39, 22, 2.2, { fill: true }), p('M9 22 Q24 32 39 22'), p('M9 22 Q24 12 39 22', { dim: 0.45, detail: true }), l(31, 40, 25, 32), c(24, 30, 3, { fill: true })],
  },
  {
    name: 'pipip', code: 'chip', status: 'in ozo', what: 'Chiptune: pulse, 4-bit triangle and noise, moving in ticks.',
    draws: 'A square wave on the pixel grid.',
    parts: [p('M8 32 H14 V16 H22 V32 H28 V16 H34 V32 H40'), r(13, 35, 3, 3, 0.5, { fill: true, detail: true }), r(27, 35, 3, 3, 0.5, { fill: true, detail: true }), r(33, 10, 3, 3, 0.5, { fill: true, detail: true, dim: 0.7 })],
  },
  {
    name: 'wubuw', code: 'sub37', status: 'in ozo', what: 'Analog mono synth: two oscillators into a driven ladder filter.',
    draws: 'A big knob beside a four-rung ladder.',
    parts: [c(19, 25, 9.5), l(19, 25, 24.5, 18), p('M10.5 34.5 A12.5 12.5 0 1 1 27.5 34.5', { detail: true, dim: 0.5 }), l(34, 10, 34, 38), l(41, 10, 41, 38), l(34, 16, 41, 16), l(34, 22, 41, 22), l(34, 28, 41, 28), l(34, 34, 41, 34)],
  },
  {
    name: 'robor', code: 'vocoder', status: 'in ozo', what: 'Vocoder: a voice’s bands shape another sound.',
    draws: 'Voice bands mirrored about the centre.',
    parts: [l(10, 21, 10, 27), l(15, 16, 15, 32), l(20, 12, 20, 36), l(25, 18, 25, 30), l(30, 14, 30, 34), l(35, 19, 35, 29), l(40, 22, 40, 26), l(7, 24, 41, 24, { detail: true, dim: 0.35 })],
  },
  {
    name: 'tabat', code: 'wavetable', status: 'in ozo', what: 'Wavetable: one oscillator scanning a stack of frames.',
    draws: 'A 3D stack of wave frames.',
    parts: [p('M16 18 q4 -8 8 0 t8 0 t8 0', { dim: 0.4, detail: true }), p('M12 24 q4 -8 8 0 t8 0 t8 0', { dim: 0.65 }), p('M8 30 q4 -8 8 0 t8 0 t8 0'), l(8, 34, 16, 22, { dim: 0.35, detail: true }), l(32, 34, 40, 22, { dim: 0.35, detail: true })],
  },
  {
    name: 'tumut', code: 'drums', status: 'in ozo', what: 'Synthesized drums: thirteen voices from oscillators and noise.',
    draws: 'A pulse ring spreading from a hit.',
    parts: [c(24, 24, 4, { fill: true }), c(24, 24, 10), c(24, 24, 16, { dim: 0.5, detail: true }), l(24, 5, 24, 8, { detail: true }), l(24, 40, 24, 43, { detail: true })],
  },
  {
    name: 'vovov', code: 'vox', status: 'in ozo', what: 'Formant voice: a glottal pulse sung through vowel resonators.',
    draws: 'An open vowel with its formants rising.',
    parts: [e(17, 24, 6.5, 9, 0), p('M28 15 Q33 24 28 33'), p('M33 11 Q40 24 33 37', { dim: 0.6 }), c(17, 24, 2, { fill: true, detail: true })],
  },
  {
    name: 'humuh', code: 'additive', status: 'in ozo', what: 'Additive: up to 32 sine partials, morphed over time.',
    draws: 'Partials falling off like a harmonic series.',
    parts: [l(10, 38, 10, 10), l(16, 38, 16, 22), l(22, 38, 22, 28), l(28, 38, 28, 31), l(34, 38, 34, 33), l(40, 38, 40, 35), p('M8 10 Q20 6 41 35', { detail: true, dim: 0.4 })],
  },
  {
    name: 'lupul', code: 'sampler', status: 'in ozo', what: 'Sampler: your Pool sounds across the keys.',
    draws: 'A loop around a slice of waveform.',
    parts: [p('M27 14 H15 A10 10 0 0 0 15 34 H33 A10 10 0 0 0 36 14.5'), p('M34 10.5 L30.5 14 L34 17.5'), p('M15 24 l3 -5 l3 9 l3 -7 l3 5 l3 -3 l3 1', { detail: true })],
  },
  {
    name: 'nemen', code: 'catcher', status: 'in ozo', what: 'Sample anything: catch any sound and play it at once.',
    draws: 'A net scooping a falling wave, the caught sound inside.',
    parts: [p('M9 20 H39'), p('M11 20 Q24 46 37 20'), c(24, 29, 3, { fill: true }), p('M13 13 l3 -4 l3 6 l3 -7 l3 7 l3 -5 l3 4 l3 -2', { detail: true }), p('M17 22 L24 35 L31 22', { detail: true, dim: 0.5 })],
  },
  {
    name: 'sasas', code: 'texture', status: 'in ozo', what: 'Noise and texture beds: hiss, rain, vinyl, wind, room.',
    draws: 'A hiss line through a speckle of noise.',
    parts: [p('M8 26 l3 -5 l2 8 l3 -10 l3 9 l2 -6 l3 7 l3 -9 l2 6 l3 -4 l3 6 l2 -3'), c(12, 14, 1.2, { fill: true, detail: true }), c(19, 11, 1, { fill: true, detail: true, dim: 0.7 }), c(27, 15, 1.2, { fill: true, detail: true }), c(35, 12, 1, { fill: true, detail: true, dim: 0.7 }), c(15, 37, 1, { fill: true, detail: true, dim: 0.7 }), c(24, 36, 1.2, { fill: true, detail: true }), c(33, 38, 1, { fill: true, detail: true, dim: 0.7 })],
  },
  {
    name: 'nature', code: 'nature', status: 'name pending', what: 'Nature beds: water, birds, insects, fire, wind and thunder, synthesised and never looping. Name being picked (murum, kirik, lulul).',
    draws: 'A bird over water, the sun or moon above.',
    parts: [p('M8 32 q4 -5 8 0 t8 0 t8 0 t8 0'), p('M11 20 Q16 13 21 19 Q26 13 31 20'), c(37, 12, 2.6, { fill: true, detail: true }), p('M8 39 q4 -4 8 0 t8 0 t8 0 t8 0', { dim: 0.5, detail: true })],
  },
  {
    name: 'wawaw', code: 'three-osc', status: 'in ozo', what: 'Subtractive synth: three oscillators into a resonant filter.',
    draws: 'A resonant filter curve, three oscillators below.',
    parts: [p('M8 22 H23 C28 22 29 12 32 12 C35 12 35 30 41 36'), c(12, 34, 2.2, { fill: true }), c(19, 34, 2.2, { fill: true }), c(26, 34, 2.2, { fill: true })],
  },

  // ---------------------------------------------------------------- tools and effects
  {
    name: 'kerek', code: 'fx', status: 'tool', what: 'The shared effects rack every engine plays through.',
    draws: 'A loop with effects hanging on it.',
    parts: [c(24, 24, 13), r(21, 8, 6, 6, 2, { fill: true }), r(35, 21, 6, 6, 2, { fill: true }), r(21, 34, 6, 6, 2, { fill: true }), r(7, 21, 6, 6, 2, { fill: true, detail: true })],
  },
  {
    name: 'tikit', code: 'sequencer', status: 'tool', what: 'Arpeggiator and step sequencer.',
    draws: 'Steps, some lit, and a playhead.',
    parts: [r(8, 13, 6, 8), r(17, 13, 6, 8, 2, { fill: true }), r(26, 13, 6, 8), r(35, 13, 6, 8, 2, { fill: true }), r(8, 27, 6, 8, 2, { fill: true }), r(17, 27, 6, 8), r(26, 27, 6, 8, 2, { fill: true }), r(35, 27, 6, 8), l(24.5, 8, 24.5, 40, { detail: true, dim: 0.5 })],
  },
  {
    name: 'modom', code: 'moods', status: 'tool', what: 'Mood and transition engine in Generate.',
    draws: 'Two moods crossfading.',
    parts: [p('M8 14 C22 14 26 34 40 34'), p('M8 34 C22 34 26 14 40 14', { dim: 0.6 }), c(24, 24, 3, { fill: true })],
  },
  {
    name: 'nubun', code: '', status: 'planned', what: 'Spatial delays and reverbs.',
    draws: 'Reflections receding into a room.',
    parts: [r(8, 8, 32, 32, 6), r(14, 14, 20, 20, 4, { dim: 0.6 }), r(20, 20, 8, 8, 2, { dim: 0.35, detail: true }), c(24, 24, 1.6, { fill: true })],
  },
  {
    name: 'kuruk', code: '', status: 'planned', what: 'Bitcrusher: fewer bits, lower sample rate.',
    draws: 'A smooth curve that turns into steps.',
    parts: [p('M8 30 C11 14 17 14 21 24'), p('M21 24 V28 H25 V34 H29 V28 H33 V18 H37 V24 H40'), l(21, 10, 21, 38, { detail: true, dim: 0.35 })],
  },
  {
    name: 'wobow', code: 'bbd', status: 'planned', what: 'Bucket-brigade delay: the warble of a clocked analog line.',
    draws: 'A brigade of buckets passing the sound along.',
    parts: [c(10, 20, 3.4), c(19, 20, 3, { dim: 0.85 }), c(27, 20, 2.6, { dim: 0.7 }), c(34, 20, 2.2, { dim: 0.55 }), c(40, 20, 1.8, { dim: 0.4, detail: true }), p('M8 33 q4 -5 8 0 t8 0 t8 0 t8 0')],
  },
  {
    name: 'nobon', code: '', status: 'planned', what: 'One-knob transition and macro tool.',
    draws: 'One knob, all the way round.',
    parts: [c(24, 25, 11), l(24, 25, 31, 17), p('M12 39 A17 17 0 1 1 36 39', { dim: 0.5 }), c(12, 39, 1.4, { fill: true, detail: true }), c(36, 39, 1.4, { fill: true, detail: true })],
  },

  // ---------------------------------------------------------------- coming: Playground and its two new modules
  {
    name: 'playground', code: 'playground', status: 'name pending', what: 'Modular playground: engines as modules, patched with cables. Name being picked (tesset, ozozo, rewiwer, nodedon, kabelebak).',
    draws: 'Two modules and a sagging cable.',
    parts: [r(7, 9, 12, 24), r(29, 9, 12, 24), c(13, 27, 2.2, { fill: true }), c(35, 27, 2.2, { fill: true }), p('M13 27 C13 44 35 44 35 27'), l(11, 15, 15, 15, { detail: true }), l(33, 15, 37, 15, { detail: true })],
  },
  {
    name: 'polop', code: 'macro-osc', status: 'in ozo', what: 'Macro oscillator: many synthesis models behind one small set of knobs.',
    draws: 'A model selector ring around a morphing wave.',
    parts: [c(24, 24, 15, { dim: 0.55 }), p('M14 24 q2.5 -6 5 0 t5 0 H29 V19 H34 V24'), c(24, 9, 1.6, { fill: true }), c(34.6, 13.4, 1.3, { fill: true, detail: true }), c(39, 24, 1.3, { fill: true, detail: true }), c(13.4, 13.4, 1.3, { fill: true, detail: true }), c(9, 24, 1.3, { fill: true, detail: true })],
  },
  {
    name: 'rinir', code: 'resonator', status: 'in ozo', what: 'Modal resonator: strings, bars and bells rung by a strike.',
    draws: 'A struck bar and its standing wave.',
    parts: [r(8, 14, 32, 5, 2), c(24, 8, 2, { fill: true }), p('M8 31 Q16 24 24 31 Q32 38 40 31'), p('M8 31 Q16 38 24 31 Q32 24 40 31', { dim: 0.5 })],
  },
];

export const TREATMENTS = [
  { id: 'A', name: 'Foil sticker', note: 'A die-cut dark sticker with the glyph stamped in iridescent foil (ecto, violet, pink, amber), a fine diffraction grating across it and a light band sweeping over every few seconds.' },
  { id: 'B', name: 'Glass prism', note: 'Two translucent glass planes stacked for depth; the glyph splits into ecto and pink fringes like light through a prism, with a slow sheen drifting across the glass.' },
  { id: 'C', name: 'Projected hologram', note: 'The glyph projected from an emitter at the base: ecto to violet light, scanlines rolling through it, and a thin pink glitch slice that flickers now and then.' },
  { id: 'D', name: 'Wireframe light', note: 'Glyph as a lit filament: a thin bright core in a spectrum glow, over a faint perspective grid. Lightest and most technical; no plate fill colour, only the frame.' },
] as const;
export type TreatmentId = (typeof TREATMENTS)[number]['id'];
