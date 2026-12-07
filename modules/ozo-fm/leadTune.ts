// Per-station tuning of the lead voice (the Instruments panel, 7 Dec 2026): which voice leads, three macros that every
// engine answers the same way (tone, envelope, level), the mix of each layer, and the listener's notes. Pure data and
// maths, no audio and no DOM, so it is tested; engine.ts and layers.ts apply it, leadPick.ts reads it for the pick.
import type { LeadEngine } from './leadPick';

export type Verdict = 'keep' | 'drop' | null;
export interface VoiceNote { note: string; verdict: Verdict }
export const MIX_LAYERS = ['lead', 'arps', 'bass', 'pad', 'drums'] as const;
export type MixLayer = (typeof MIX_LAYERS)[number];

export interface StationTune {
  /** False: the A side of the A/B, the built-in sound whatever else is set (nothing is lost). */
  on: boolean;
  /** A voice id to force (leadPick's), 'pipip' for the chip, null to let the genre pool pick. */
  lead: string | null;
  /** The macros, -1..1 (0 is the preset): brightness, envelope length, and level. */
  tone: number; env: number; level: number;
  /** Each layer's level, 0..2 (1 is as mixed). */
  mix: Record<MixLayer, number>;
  /** A note about the station, and notes and keep/drop per voice (they teach the picker). */
  note: string;
  voices: Record<string, VoiceNote>;
}

export const defaultTune = (): StationTune => ({ on: true, lead: null, tone: 0, env: 0, level: 0, mix: { lead: 1, arps: 1, bass: 1, pad: 1, drums: 1 }, note: '', voices: {} });

/** Whether a tune changes nothing (so it needs no badge and no saved copy). */
export function isNeutral(t: StationTune): boolean {
  return t.lead === null && t.tone === 0 && t.env === 0 && t.level === 0 && MIX_LAYERS.every((l) => t.mix[l] === 1) && !t.note && !Object.values(t.voices).some((v) => v.note || v.verdict);
}

/** A tune read defensively from saved JSON. */
export function readTune(raw: unknown): StationTune {
  const d = defaultTune();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
  const mix = { ...d.mix };
  if (r.mix && typeof r.mix === 'object') for (const l of MIX_LAYERS) mix[l] = num((r.mix as Record<string, unknown>)[l], 0, 2, 1);
  const voices: Record<string, VoiceNote> = {};
  if (r.voices && typeof r.voices === 'object') for (const [id, v] of Object.entries(r.voices as Record<string, unknown>)) {
    const o = v as { note?: unknown; verdict?: unknown };
    voices[id] = { note: typeof o?.note === 'string' ? o.note.slice(0, 300) : '', verdict: o?.verdict === 'keep' || o?.verdict === 'drop' ? o.verdict : null };
  }
  return { on: r.on !== false, lead: typeof r.lead === 'string' ? r.lead : null, tone: num(r.tone, -1, 1, 0), env: num(r.env, -1, 1, 0), level: num(r.level, -1, 1, 0), mix, note: typeof r.note === 'string' ? r.note.slice(0, 600) : '', voices };
}

/** The tune in force for the station playing (null: none, or the A side). Set by the page; read by the pick. */
let active: StationTune | null = null;
export function setActiveTune(t: StationTune | null): void { active = t; }
/** The tune that changes the sound now: null when none is set or A/B is on the built-in side. */
export const activeTune = (): StationTune | null => (active && active.on ? active : null);
/** A/B is on the built-in side: the genre pools' own settings are set aside too. */
export const builtinSide = (): boolean => !!active && !active.on;

/** The weight a keep or drop gives a voice in a genre pool: dropped never, kept twice as often. */
export const verdictWeight = (t: StationTune | null, id: string, w: number): number => {
  const v = t?.voices[id]?.verdict;
  return v === 'drop' ? 0 : v === 'keep' ? w * 2 : w;
};

/** The macro params an engine takes, from its preset's own values (`base`): the same moves in every engine. */
export function macroValues(engine: LeadEngine, base: Record<string, number>, t: Pick<StationTune, 'tone' | 'env'>): Record<string, number> {
  const out: Record<string, number> = {};
  const len = 2 ** (1.6 * t.env);
  const scale = (id: string, k: number) => { if (base[id] !== undefined) out[id] = base[id]! * k; };
  if (engine === 'three-osc' || engine === 'wavetable') {
    scale('filter.cutoff', 2 ** (1.6 * t.tone));
    scale('amp.decay', len); scale('amp.release', len);
  } else if (engine === 'additive') {
    if (base['add.tilt'] !== undefined) out['add.tilt'] = base['add.tilt']! + 5 * t.tone;
    scale('amp.decay', len); scale('amp.release', len);
  } else {
    // FM: the modulators' levels are the brightness; every operator's decay and release the length.
    for (const n of [2, 4]) scale(`op${n}.level`, 2 ** (1.2 * t.tone));
    for (const n of [1, 2, 3, 4]) { scale(`op${n}.decay`, len); scale(`op${n}.release`, len); }
  }
  return out;
}
/** The macro params to read the base values of, per engine. */
export const MACRO_IDS: Record<LeadEngine, readonly string[]> = {
  'three-osc': ['filter.cutoff', 'amp.decay', 'amp.release'],
  wavetable: ['filter.cutoff', 'amp.decay', 'amp.release'],
  additive: ['add.tilt', 'amp.decay', 'amp.release'],
  fm: [1, 2, 3, 4].flatMap((n) => [`op${n}.level`, `op${n}.decay`, `op${n}.release`]),
};
/** The engine volume the level macro gives (a preset's volume times up to two, down to a quarter). */
export const levelVolume = (base: number, level: number): number => Math.min(1, Math.max(0.02, base * 2 ** (2 * level)));
