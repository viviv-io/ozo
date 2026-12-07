// bilib's planner: from genres, a key, a tempo range, a size and a seed to a list of item specs. Pure and seeded:
// the same options always give the same specs, and each spec is enough to render its item again bit for bit.
// Only ozo's own engines are used (OWN_ENGINES); nothing reads an outside sample. polop's six-op FM banks (DX7-derived)
// and its Speech model (TI speech words) are left out until the owner decides on their rights (EXCLUDED_POLOP_MODELS).
import GENRE_DATA from '../ozo-fm/genres.gen.json';
import { arpOrder, type ArpMode } from '../sequencer/arp';
import { hash32, unit } from '../sequencer/rng';
import { KITS } from '../synths/drums/kits';
import { VOICE_NOTE } from '../synths/drums/gm';
import { parsePattern, seeded, stepHits, stepSeconds } from '../synths/drums/sequencer';
import type { VoiceId } from '../synths/drums/processor.js';
import type { BuildOptions, Category, ItemSpec, NoteEvent, Size } from './types';
import { CATEGORIES } from './types';

export interface Genre {
  id: string; label: string; family: string; tempo: number; swing: number; drums: string; kit: string; density: number;
  chip: number; acid: number; pad: number; padEngine: string; texture: string | null; bass: string; bright: number; modes: string[];
}
export const GENRES = (GENRE_DATA as { genres: Genre[] }).genres;
export const genreById = (id: string): Genre | undefined => GENRES.find((g) => g.id === id);

/** Engines bilib may use: registry id to public name. lupul (sampler) and dusud (granular) play other sounds, so
 *  they are not sources here; robor (vocoder) has no offline path yet. */
export const OWN_ENGINES: Readonly<Record<string, string>> = {
  drums: 'tumut', 'three-osc': 'wawaw', wavetable: 'tabat', fm: 'ziriz', additive: 'humuh', physical: 'gonog',
  sub37: 'wubuw', texture: 'sasas', vox: 'vovov', chip: 'pipip', 'macro-osc': 'polop', resonator: 'rinir',
};
/** polop models left out of generated packs until the owner rules on their rights. */
export const EXCLUDED_POLOP_MODELS = ['Six-op FM I', 'Six-op FM II', 'Six-op FM III', 'Speech'] as const;
/** polop presets bilib may use (none of them on an excluded model; a test checks). */
export const POLOP_OK = ['Rubber Pluck', 'Glass Keys', 'Wave Bass', 'Modal Mallet', 'Particle Rain', 'String Chords'] as const;

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const noteName = (m: number): string => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

export const SCALES: Readonly<Record<string, { label: string; steps: readonly number[] }>> = {
  minor: { label: 'minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  major: { label: 'major', steps: [0, 2, 4, 5, 7, 9, 11] },
  dorian: { label: 'dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { label: 'phrygian', steps: [0, 1, 3, 5, 7, 8, 10] },
  harmonic_minor: { label: 'harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  minor_pentatonic: { label: 'minor pentatonic', steps: [0, 3, 5, 7, 10] },
  major_pentatonic: { label: 'major pentatonic', steps: [0, 2, 4, 7, 9] },
};
export const keyLabel = (root: number, scale: string) => `${NOTE_NAMES[root]} ${SCALES[scale]?.label ?? scale}`;

/** The note on scale degree `d` (any integer; wraps into octaves) above `base`. */
export function degree(base: number, scale: string, d: number): number {
  const s = SCALES[scale]?.steps ?? SCALES.minor!.steps;
  const o = Math.floor(d / s.length), i = ((d % s.length) + s.length) % s.length;
  return base + 12 * o + s[i]!;
}
/** A chord on degree `d`, stacked in thirds inside the scale (pentatonics stack every other step too). */
export const chord = (base: number, scale: string, d: number, size = 3): number[] =>
  Array.from({ length: size }, (_, k) => degree(base, scale, d + 2 * k));

/** Seeded integer pick in [0, n). */
const pick = (n: number, ...parts: number[]) => Math.floor(unit(...parts) * n) % Math.max(1, n);
export function strHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');

/** Counts per category, per genre. */
export const SIZES: Readonly<Record<Size, Readonly<Record<Category, number>>>> = {
  small: { 'drum-hit': 6, 'drum-loop': 2, bass: 3, lead: 2, stab: 2, loop: 2, texture: 1, fx: 2, vocal: 1 },
  medium: { 'drum-hit': 10, 'drum-loop': 4, bass: 6, lead: 4, stab: 4, loop: 4, texture: 2, fx: 4, vocal: 3 },
  large: { 'drum-hit': 13, 'drum-loop': 8, bass: 12, lead: 8, stab: 8, loop: 8, texture: 4, fx: 6, vocal: 6 },
};
export const sizeTotal = (s: Size, genres: number, only?: Category[]) =>
  genres * CATEGORIES.filter((c) => !only || only.includes(c)).reduce((a, c) => a + SIZES[s][c], 0);

interface Voice { engine: string; preset: string }
const V = (engine: string, preset: string): Voice => ({ engine, preset });

/** Which engine and preset play each role, from the genre's traits. Data only; every name is checked by a test. */
export function voicesFor(g: Genre, role: 'bass' | 'lead' | 'stab' | 'texture'): Voice[] {
  const chip = g.chip > 0.5, bright = g.bright > 0.6;
  if (role === 'bass') {
    if (g.bass === 'chip') return [V('chip', 'NES triangle bass'), V('chip', 'GB pulse 50'), V('three-osc', 'Round Bass')];
    if (g.bass === 'acid') return [V('sub37', 'Rubber Acid'), V('sub37', 'Tar Floor'), V('three-osc', 'Round Bass')];
    if (g.bass === 'long') return [V('sub37', 'Tar Floor'), V('sub37', 'Wobble Wub'), V('macro-osc', 'Wave Bass'), V('additive', 'Round Sub'), V('sub37', 'Twin Reese')];
    return [V('three-osc', 'Round Bass'), V('fm', 'Iron Bass'), V('wavetable', 'Talking Bass'), V('sub37', 'Basement Sub')];
  }
  if (role === 'lead') {
    if (chip) return [V('chip', 'NES pulse 25'), V('chip', 'C64 saw lead'), V('fm', 'Laser Zap')];
    const base = [V('fm', 'Lantern Bell'), V('physical', 'Nylon Pluck'), V('resonator', 'Glass Mallets'), V('macro-osc', 'Rubber Pluck'), V('physical', 'Kalimba'), V('fm', 'Ice Pluck')];
    return bright ? [V('three-osc', 'Brass Lead'), V('sub37', 'Solar Lead'), V('sub37', 'Sync Scream'), ...base] : [V('sub37', 'Glass Pluck'), V('additive', 'Hollow Lead'), ...base];
  }
  if (role === 'stab') {
    const pad = g.padEngine === 'humuh' ? [V('additive', 'Drawbar Organ'), V('additive', 'Glass Pad')]
      : g.padEngine === 'tabat' ? [V('wavetable', 'Morph Keys'), V('wavetable', 'Thin Pulse Pad')] : [V('three-osc', 'Rubber Pluck'), V('three-osc', 'Slow Glass Pad')];
    return [...pad, V('fm', 'Brass Stab'), V('macro-osc', 'Glass Keys'), V('fm', 'Tine Keys'), V('sub37', 'Bronze Brass')];
  }
  const bed = g.texture ?? (g.bright > 0.5 ? 'Light rain' : 'Night wind');
  return [V('texture', bed), V('additive', 'Evolving Morph'), V('physical', 'Bowed Drone'), V('resonator', 'Plate Wash'), V('texture', 'Tape bed'), V('additive', 'Choir Ah to Oo'), V('physical', 'Sympathetic Pad'), V('macro-osc', 'Particle Rain')];
}

/** A vovov style for the genre: the style whose id shares the most words with the genre's, else by family. */
export function voxStylesFor(g: Genre, styles: readonly string[]): string[] {
  const own = new Set(g.id.split('-').filter((w) => w.length > 2));
  const fam = new Set(g.family.split(/\W+/).filter((w) => w.length > 2));
  // The genre's own words count double, the family's once, and a style that starts with a matching word gets one more.
  const score = (s: string) => { const w = s.split('_'); return w.reduce((t, x) => t + (own.has(x) ? 2 : fam.has(x) ? 1 : 0), 0) + (own.has(w[0]!) || fam.has(w[0]!) ? 1 : 0); };
  const ranked = [...styles].filter((s) => !s.startsWith('robot_')).sort((a, b) => score(b) - score(a) || a.localeCompare(b));
  const good = ranked.filter((s) => score(s) > 0);
  const fallback = ['future_bass_bright_chops', 'choir_pad_dark_ooh', 'ambient_slow_vowel_bloom', 'house_deep_vowel_loop', 'liquid_dnb_airy_ooh', 'lofi_soft_mm_hum'];
  return [...good, ...fallback.filter((s) => styles.includes(s) && !good.includes(s))];
}

/** The genre's tempo, halved or doubled into the range if that lands inside it, else clamped. */
export function tempoFor(g: Genre, [lo, hi]: [number, number], alt: number): number {
  let t = g.tempo;
  if (t > hi && t / 2 >= lo) t /= 2;
  else if (t < lo && t * 2 <= hi) t *= 2;
  t = Math.min(hi, Math.max(lo, t));
  // Every other loop takes a seeded tempo inside the range, so a pack covers it.
  if (alt % 2 === 1 && hi > lo) t = lo + Math.floor(unit(alt, lo, hi) * (hi - lo + 1));
  return Math.round(t);
}

const DRUM_ORDER: readonly VoiceId[] = ['kick', 'snare', 'clap', 'chh', 'ohh', 'rim', 'tomL', 'tomM', 'tomH', 'crash', 'ride', 'cow', 'tex'];

/** Drum hits of a kit's pattern for `bars` bars at `bpm` (probabilities drawn from the seed), as GM notes. */
export function drumNotes(kitName: string, patternName: string, bpm: number, bars: number, seed: number): NoteEvent[] {
  const kit = KITS.find((k) => k.name === kitName) ?? KITS[0]!;
  const pat = parsePattern(patternName, kit.patterns[patternName] ?? Object.values(kit.patterns)[0]!);
  const rand = seeded(seed);
  const out: NoteEvent[] = [];
  const steps = bars * 16, dur = stepSeconds(bpm);
  for (let n = 0; n < steps; n++) {
    for (const h of stepHits(pat, n % pat.length, n * dur, { bpm, swing: kit.swing, accent: 0.25 }, rand)) {
      out.push({ t: h.time, dur: 0.1, note: VOICE_NOTE[h.voice], vel: h.vel });
    }
  }
  return out;
}

/** A seeded 16th-note bass line over i-VI-iv-v (one chord a bar), rooted in octave 2. */
export function bassLine(root: number, scale: string, bpm: number, bars: number, seed: number, density: number): NoteEvent[] {
  const prog = [0, 5, 3, 4], s = stepSeconds(bpm), base = 36 + root;
  const out: NoteEvent[] = [];
  for (let b = 0; b < bars; b++) {
    const d = prog[b % prog.length]!;
    for (let k = 0; k < 16; k++) {
      const on = k === 0 || unit(seed, b, k) < 0.18 + density * 0.4;
      if (!on) continue;
      const len = k === 15 || unit(seed, b, k, 7) < 0.5 ? 1 : 2;
      const oct = unit(seed, b, k, 3) < 0.2 ? 12 : 0;
      const step = unit(seed, b, k, 5) < 0.25 ? 4 : 0; // the fifth now and then
      out.push({ t: (b * 16 + k) * s, dur: len * s * 0.9, note: degree(base, scale, d + step) + oct, vel: k % 4 === 0 ? 0.95 : 0.75 });
    }
  }
  return out;
}

/** tikit's arp order over each bar's chord (one chord a bar), 1/16 or 1/8. */
export function arpLine(root: number, scale: string, bpm: number, bars: number, seed: number, mode: ArpMode, rate: 16 | 8): NoteEvent[] {
  const prog = [0, 5, 3, 4], step = (60 / bpm) * (4 / rate), base = 60 + root;
  const out: NoteEvent[] = [];
  const perBar = rate;
  for (let b = 0; b < bars; b++) {
    const order = arpOrder(chord(base, scale, prog[b % prog.length]!, 4), mode, 2).flat();
    for (let k = 0; k < perBar; k++) {
      const note = order[(k + pick(order.length, seed, b)) % order.length]!;
      out.push({ t: (b * perBar + k) * step, dur: step * 0.7, note, vel: k % 4 === 0 ? 0.9 : 0.7 });
    }
  }
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Every item for these options, in a stable order. `voxStyles` is vovov's style list (passed in, so this stays light). */
export function planLibrary(o: BuildOptions, voxStyles: readonly string[] = []): ItemSpec[] {
  const out: ItemSpec[] = [];
  const key = keyLabel(o.root, o.scale);
  const want = CATEGORIES.filter((c) => !o.only || o.only.includes(c));
  for (const gid of o.genres) {
    const g = genreById(gid);
    if (!g) continue;
    const gs = hash32(o.seed, strHash(gid));
    for (const cat of want) {
      const count = SIZES[o.size][cat];
      for (let n = 0; n < count; n++) {
        const seed = hash32(gs, strHash(cat), n);
        const s = makeSpec(g, cat, n, seed, o, key, voxStyles);
        if (s) out.push(s);
      }
    }
  }
  return out;
}

function base(g: Genre, category: Category, seed: number, v: Voice, extra: Partial<ItemSpec>): ItemSpec {
  const engineName = OWN_ENGINES[v.engine] ?? v.engine;
  const spec: ItemSpec = {
    id: '', category, genre: g.id, engine: v.engine, engineName, preset: v.preset, seed, key: '', rootNote: null, tempo: null, bars: null,
    notes: [], seconds: 2, finish: 'oneshot', vary: 0, name: '', tags: [], ...extra,
  };
  spec.tags = [...new Set([category, g.id, slug(g.family), engineName, slug(v.preset), ...(spec.tags ?? [])])];
  spec.id = specId(spec);
  return spec;
}

/** The id: a hash of what makes the sound (engine, preset, seed, notes, finish), so equal specs share it. */
export function specId(s: Pick<ItemSpec, 'engine' | 'preset' | 'seed' | 'notes' | 'finish' | 'vary' | 'fx' | 'seconds' | 'category'>): string {
  const sig = JSON.stringify([s.category, s.engine, s.preset, s.seed, s.vary, s.fx ?? '', s.finish, Math.round(s.seconds * 1000), s.notes.map((n) => [Math.round(n.t * 1e4), n.note, Math.round(n.vel * 100), Math.round(n.dur * 1e4)])]);
  return `${hex(strHash(sig))}${hex(hash32(strHash(sig), s.seed))}`.slice(0, 12);
}

function makeSpec(g: Genre, cat: Category, n: number, seed: number, o: BuildOptions, key: string, voxStyles: readonly string[]): ItemSpec | null {
  const label = g.label.split(' / ')[0]!.replace(/\s*\(.*\)$/, '');
  switch (cat) {
    case 'drum-hit': {
      const voice = DRUM_ORDER[n % DRUM_ORDER.length]!;
      const note = VOICE_NOTE[voice];
      return base(g, cat, seed, V('drums', g.kit), {
        notes: [{ t: 0, dur: 0.1, note, vel: 0.9 }], seconds: voice === 'crash' || voice === 'ride' || voice === 'tex' ? 3 : 1.5,
        name: `${label} ${voice} (${g.kit})`, tags: ['one-shot', 'drums', voice], vary: n >= DRUM_ORDER.length ? 0.25 : 0,
      });
    }
    case 'drum-loop': {
      const kit = KITS.find((k) => k.name === g.kit) ?? KITS[0]!;
      const pats = Object.keys(kit.patterns);
      const pat = pats[n % pats.length]!;
      const bpm = tempoFor(g, o.tempo, n), bars = o.size === 'large' && n % 2 ? 4 : 2;
      return base(g, cat, seed, V('drums', kit.name), {
        notes: drumNotes(kit.name, pat, bpm, bars, seed), tempo: bpm, bars, seconds: (bars * 240) / bpm, finish: 'loop',
        name: `${label} beat ${pat} ${bpm}`, tags: ['loop', 'drums', `${bpm}bpm`],
      });
    }
    case 'bass': case 'lead': {
      const vs = voicesFor(g, cat);
      const v = vs[n % vs.length]!;
      const degs = [0, 4, 3, 5, 6, 2];
      const d = degs[Math.floor(n / vs.length) % degs.length]!;
      const note = degree((cat === 'bass' ? 36 : 60) + o.root, o.scale, d);
      return base(g, cat, seed, v, {
        key, rootNote: note, notes: [{ t: 0, dur: cat === 'bass' ? 0.6 : 0.5, note, vel: 0.85 }], seconds: 2.5,
        name: `${label} ${v.preset} ${noteName(note)}`, tags: ['one-shot', noteName(note).replace(/-?\d+$/, '')], vary: n >= vs.length ? 0.2 : 0,
      });
    }
    case 'stab': {
      const vs = voicesFor(g, 'stab');
      const v = vs[n % vs.length]!;
      const d = [0, 5, 3, 4, 2, 6][n % 6]!;
      const notes = chord(48 + o.root, o.scale, d, n % 2 ? 4 : 3);
      return base(g, cat, seed, v, {
        key, rootNote: notes[0]!, notes: notes.map((note) => ({ t: 0, dur: 0.35, note, vel: 0.8 })), seconds: 2.5,
        name: `${label} ${v.preset} stab ${noteName(notes[0]!)}`, tags: ['one-shot', 'chord'],
      });
    }
    case 'loop': {
      const bpm = tempoFor(g, o.tempo, n), bars = n % 3 === 2 ? 4 : 2;
      if (n % 2 === 0) {
        const v = voicesFor(g, 'bass')[Math.floor(n / 2) % voicesFor(g, 'bass').length]!;
        return base(g, cat, seed, v, {
          key, rootNote: 36 + o.root, tempo: bpm, bars, seconds: (bars * 240) / bpm, finish: 'loop',
          notes: bassLine(o.root, o.scale, bpm, bars, seed, g.density), name: `${label} bassline ${v.preset} ${bpm}`, tags: ['loop', 'bassline', `${bpm}bpm`],
        });
      }
      const v = voicesFor(g, 'lead')[Math.floor(n / 2) % voicesFor(g, 'lead').length]!;
      const modes: ArpMode[] = ['up', 'up-down', 'down', 'random'];
      const mode = modes[pick(modes.length, seed, 1)]!;
      return base(g, cat, seed, v, {
        key, rootNote: 60 + o.root, tempo: bpm, bars, seconds: (bars * 240) / bpm, finish: 'loop',
        notes: arpLine(o.root, o.scale, bpm, bars, seed, mode, g.density > 0.6 ? 16 : 8), name: `${label} arp ${v.preset} ${bpm}`, tags: ['loop', 'arp', mode, `${bpm}bpm`],
      });
    }
    case 'texture': {
      const vs = voicesFor(g, 'texture');
      const v = vs[n % vs.length]!;
      const bed = v.engine === 'texture';
      const notes = bed ? [] : (v.engine === 'physical' || v.engine === 'resonator' ? [36 + o.root] : chord(48 + o.root, o.scale, 0, 4)).map((note) => ({ t: 0, dur: 6, note, vel: 0.7 }));
      return base(g, cat, seed, v, {
        key: bed ? '' : key, rootNote: notes[0]?.note ?? null, notes, seconds: bed ? 10 : 8, finish: 'bed', bed,
        name: `${label} ${v.preset} bed`, tags: ['texture', bed ? 'noise' : 'pad'],
      });
    }
    case 'fx': {
      const kind = (['riser', 'impact', 'downlifter'] as const)[n % 3]!;
      const bpm = tempoFor(g, o.tempo, 0);
      if (kind === 'impact') {
        const notes = [{ t: 0, dur: 0.1, note: VOICE_NOTE.kick, vel: 1 }, { t: 0, dur: 0.1, note: VOICE_NOTE.crash, vel: 1 }, { t: 0, dur: 0.1, note: VOICE_NOTE.tomL, vel: 0.8 }];
        return base(g, cat, seed, V('drums', g.kit), { notes, seconds: 4, tempo: bpm, fx: 'impact', finish: 'oneshot', name: `${label} impact`, tags: ['impact', 'fx'] });
      }
      const bars = 2, seconds = (bars * 240) / bpm;
      if (kind === 'riser') {
        const v = n % 2 ? V('three-osc', 'Slow Glass Pad') : V('texture', 'Static storm');
        const notes = v.engine === 'texture' ? [] : chord(48 + o.root, o.scale, 0, 4).map((note) => ({ t: 0, dur: seconds, note, vel: 0.8 }));
        return base(g, cat, seed, v, { notes, seconds, tempo: bpm, bars, fx: 'riser', bed: v.engine === 'texture', finish: 'loop', key: notes.length ? key : '', name: `${label} riser ${bars} bars ${bpm}`, tags: ['riser', 'fx', `${bpm}bpm`] });
      }
      return base(g, cat, seed, V('texture', 'Night wind'), { notes: [], seconds, tempo: bpm, bars, fx: 'downlifter', bed: true, finish: 'loop', name: `${label} downlifter ${bars} bars ${bpm}`, tags: ['downlifter', 'fx', `${bpm}bpm`] });
    }
    case 'vocal': {
      const styles = voxStylesFor(g, voxStyles);
      if (!styles.length) return null;
      const style = styles[n % styles.length]!;
      const bpm = tempoFor(g, o.tempo, n);
      const pattern = n % 2 === 0;
      const note = degree(57 + ((o.root + 3) % 12), o.scale, [0, 4, 2][n % 3]!);
      const bars = 2, seconds = pattern ? (bars * 240) / bpm : 2.5;
      return base(g, cat, seed, V('vox', style), {
        key, rootNote: note, tempo: pattern ? bpm : null, bars: pattern ? bars : null, seconds, finish: pattern ? 'loop' : 'oneshot', voxPattern: pattern,
        notes: [{ t: 0, dur: pattern ? seconds : 0.8, note, vel: 0.85 }],
        name: `${label} vocal ${style.replace(/_/g, ' ')} ${noteName(note)}${pattern ? ` ${bpm}` : ''}`, tags: ['vocal', pattern ? 'chops' : 'one-shot', ...(pattern ? [`${bpm}bpm`] : [])],
      });
    }
  }
}

/** "More like this": `count` variations of an item, each its own seed (and a param nudge, a new note or pattern). */
export function variations(s: ItemSpec, count: number, salt = 1): ItemSpec[] {
  const out: ItemSpec[] = [];
  for (let k = 0; k < count; k++) {
    const seed = hash32(s.seed, salt, k + 1);
    const v: ItemSpec = { ...s, seed, parent: s.id, vary: Math.max(0.15, Math.min(0.5, s.vary + 0.15)), notes: s.notes.map((n) => ({ ...n })), tags: [...s.tags.filter((t) => t !== 'variation'), 'variation'] };
    if (s.finish === 'loop' && s.tempo && s.bars && s.category === 'drum-loop') {
      const kit = KITS.find((x) => x.name === s.preset) ?? KITS[0]!;
      const pats = Object.keys(kit.patterns);
      v.notes = drumNotes(kit.name, pats[pick(pats.length, seed)]!, s.tempo, s.bars, seed);
    } else if (s.finish === 'loop' && s.tempo && s.bars && s.category === 'loop' && s.rootNote !== null) {
      // a new line over the same chords
      const root = ((s.rootNote % 12) + 12) % 12, scale = scaleOfKey(s.key);
      v.notes = s.tags.includes('bassline') ? bassLine(root, scale, s.tempo, s.bars, seed, 0.5) : arpLine(root, scale, s.tempo, s.bars, seed, (['up', 'up-down', 'down', 'random'] as ArpMode[])[pick(4, seed)]!, 16);
    }
    v.name = `${s.name.replace(/ v\d+$/, '')} v${k + 2}`;
    v.id = specId(v);
    out.push(v);
  }
  return out;
}

export function scaleOfKey(key: string): string {
  const label = key.split(' ').slice(1).join(' ');
  return Object.entries(SCALES).find(([, v]) => v.label === label)?.[0] ?? 'minor';
}
