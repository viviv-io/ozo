// bilib, the library builder: shared types. Plain data, no DOM, no audio.

export const CATEGORIES = ['drum-hit', 'drum-loop', 'bass', 'lead', 'stab', 'loop', 'texture', 'fx', 'vocal'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  'drum-hit': 'Drum one-shots', 'drum-loop': 'Drum loops', bass: 'Bass one-shots', lead: 'Lead one-shots', stab: 'Chord stabs',
  loop: 'Melodic loops', texture: 'Textures and beds', fx: 'FX', vocal: 'Vocal chops',
};

/** Short labels for tabs. */
export const CATEGORY_SHORT: Record<Category, string> = {
  'drum-hit': 'Hits', 'drum-loop': 'Beats', bass: 'Bass', lead: 'Leads', stab: 'Stabs', loop: 'Loops', texture: 'Beds', fx: 'FX', vocal: 'Vocals',
};

/** Folder of each category inside a pack. */
export const CATEGORY_FOLDER: Record<Category, string> = {
  'drum-hit': 'Drums/One-shots', 'drum-loop': 'Drums/Loops', bass: 'Bass', lead: 'Leads', stab: 'Stabs', loop: 'Loops',
  texture: 'Textures', fx: 'FX', vocal: 'Vocals',
};

export type Size = 'small' | 'medium' | 'large';

export interface BuildOptions {
  /** Genre ids from the fm genre matrix (modules/ozo-fm/genres.gen.json). */
  genres: string[];
  /** Pitch class of the key, 0 = C. */
  root: number;
  /** A scale id from SCALES (plan.ts). */
  scale: string;
  /** Tempo range in BPM; loops use the genre's own tempo clamped into it. */
  tempo: [number, number];
  size: Size;
  /** The library seed: the same options and seed always plan the same items. */
  seed: number;
  /** Only these categories (all when left out). */
  only?: Category[];
}

/** One note to play: seconds from the start, MIDI note, velocity 0..1. Drum notes are GM drum notes. */
export interface NoteEvent { t: number; dur: number; note: number; vel: number }

/** One item to render: everything needed to make it again, bit for bit. */
export interface ItemSpec {
  /** Stable id: a hash of the seed and the recipe. */
  id: string;
  category: Category;
  genre: string;
  /** Registry id of the engine (modules/instruments/registry.ts), e.g. 'drums', 'three-osc', 'vox'. */
  engine: string;
  /** Public name (tumut, wawaw, ...). */
  engineName: string;
  preset: string;
  seed: number;
  /** "A minor"; empty for unpitched items. */
  key: string;
  /** The root note of a one-shot (MIDI), tagged so a sampler maps it. */
  rootNote: number | null;
  tempo: number | null;
  bars: number | null;
  notes: NoteEvent[];
  /** Rendered length in seconds before trimming (loops: exactly bars at tempo). */
  seconds: number;
  /** How the render is finished: one-shots trimmed, loops cut bar-exact with their tail folded back to the start. */
  finish: 'oneshot' | 'loop' | 'bed';
  /** nobon transition run over the render (kerek's stage rack), for FX. */
  fx?: 'riser' | 'impact' | 'downlifter';
  /** vovov: pattern (chops) at the tempo. */
  voxPattern?: boolean;
  /** sasas: run the bed instead of keys. */
  bed?: boolean;
  /** 0..1: how far params may be nudged from the preset ("more like this"). 0 plays the preset as it is. */
  vary: number;
  /** Parent item when this is a variation. */
  parent?: string;
  name: string;
  tags: string[];
}

/** Measurements (measure.ts). */
export interface Measure {
  seconds: number;
  peakDb: number;
  /** Integrated loudness, ITU-R BS.1770 (K-weighted, gated), LUFS. */
  lufs: number;
  /** Spectral centroid, Hz. */
  centroid: number;
  /** Fundamental, Hz, and how sure (0..1); null when unpitched. */
  pitchHz: number | null;
  pitchConf: number;
  midi: number | null;
  onsets: number;
  /** Peak over RMS, dB (high for hits). */
  crestDb: number;
}

/** The JSON sidecar next to every WAV. */
export interface Sidecar {
  kind: 'ozo-library-item';
  version: 1;
  app: 'ozo';
  builder: 'bilib';
  id: string;
  name: string;
  category: Category;
  engine: string;
  engineName: string;
  preset: string;
  seed: number;
  vary: number;
  parent?: string;
  key: string;
  rootNote: number | null;
  noteName: string | null;
  tempo: number | null;
  bars: number | null;
  genre: string;
  tags: string[];
  loudness: { lufs: number; peakDb: number };
  measure: Measure;
  /** Everything that went into it: the engines and tools, the spec to rebuild it, and that no outside audio was used. */
  provenance: {
    madeWith: string[];
    sources: [];
    spec: ItemSpec;
    licence: string;
    createdAt: string;
  };
}

/** A finished item: the files and what was measured. */
export interface BuiltItem {
  spec: ItemSpec;
  measure: Measure;
  tags: string[];
  wav: Uint8Array;
  mid: Uint8Array | null;
  sidecar: Sidecar;
  /** SHA-256 of the WAV, hex (determinism checks). */
  hash: string;
}

export interface KitSlot { note: number; item: string; name: string }
export interface Kit { name: string; slots: KitSlot[] }
