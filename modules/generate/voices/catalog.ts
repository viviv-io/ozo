// What each engine can be asked for: its display name and its presets. Pure data from the engines' own modules
// (their params files, vovov's 51 styles), so a map entry naming a preset that doesn't exist fails the tests.
import { PRESETS as THREE_OSC } from '../../synths/three-osc/params';
import { PRESETS as WAVETABLE } from '../../synths/wavetable/params';
import { STYLES } from '../../vox/data.gen';
import type { EngineId, PartId, VoiceSpec } from './types';

/** pipip voices for Generate's parts: a chip character, a wave and a width. Our own settings. */
export interface ChipVoicePreset { name: string; chip: 'nes' | 'gb' | 'c64'; wave: 'pulse' | 'triangle' | 'saw'; duty: number; decay: number; arp: boolean }
export const CHIP_VOICES: readonly ChipVoicePreset[] = [
  { name: 'NES pulse 25', chip: 'nes', wave: 'pulse', duty: 0.25, decay: 0.35, arp: false },
  { name: 'NES pulse 12 arp', chip: 'nes', wave: 'pulse', duty: 0.125, decay: 0.12, arp: true },
  { name: 'NES triangle bass', chip: 'nes', wave: 'triangle', duty: 0.5, decay: 0, arp: false },
  { name: 'GB pulse 50', chip: 'gb', wave: 'pulse', duty: 0.5, decay: 0.25, arp: false },
  { name: 'C64 saw lead', chip: 'c64', wave: 'saw', duty: 0.5, decay: 0.5, arp: false },
];

export const ENGINE_NAMES: Readonly<Record<EngineId, string>> = {
  builtin: 'built-in', 'three-osc': '3-Osc', wavetable: 'Wavetable', vox: 'vovov', chip: 'pipip',
};

/** Every engine's preset names (vovov's are its style ids). */
export function presetsOf(engine: EngineId): string[] {
  switch (engine) {
    case 'three-osc': return THREE_OSC.map((p) => p.name);
    case 'wavetable': return WAVETABLE.map((p) => p.name);
    case 'vox': return STYLES.map((s) => s.id);
    case 'chip': return CHIP_VOICES.map((p) => p.name);
    default: return ['Built-in'];
  }
}

/** vovov style names for the menus ("Halftime dark growl vowel"). */
export function presetLabel(engine: EngineId, preset: string): string {
  if (engine === 'vox') return STYLES.find((s) => s.id === preset)?.name ?? preset;
  return preset;
}

/** Which engines may play which part. vovov sings (vocal, pad as a choir, lead); pipip plays anything tonal. */
export const ALLOWED: Readonly<Record<PartId, readonly EngineId[]>> = {
  bass: ['builtin', 'three-osc', 'wavetable', 'chip'],
  pad: ['builtin', 'three-osc', 'wavetable', 'vox'],
  lead: ['builtin', 'three-osc', 'wavetable', 'vox', 'chip'],
  vocal: ['builtin', 'vox'],
  chip: ['builtin', 'chip'],
};

/** A spec's problems: an engine the part can't use, a preset the engine doesn't have, a param it doesn't know. */
export function specProblems(part: PartId, spec: VoiceSpec, paramIds?: (e: EngineId) => readonly string[]): string[] {
  const out: string[] = [];
  if (!ALLOWED[part].includes(spec.engine)) out.push(`${part}: ${spec.engine} can't play this part`);
  if (spec.engine !== 'builtin' && !presetsOf(spec.engine).includes(spec.preset)) out.push(`${part}: ${spec.engine} has no preset "${spec.preset}"`);
  if (spec.params && paramIds) {
    const ids = paramIds(spec.engine);
    for (const k of Object.keys(spec.params)) if (!ids.includes(k)) out.push(`${part}: ${spec.engine} has no param ${k}`);
  }
  if (spec.trimDb !== undefined && (spec.trimDb < -24 || spec.trimDb > 6)) out.push(`${part}: trim ${spec.trimDb} dB is outside -24..6`);
  return out;
}

/** "lead: pipip · bass: 3-Osc": the parts our engines play, for credits and the now-playing panel. */
export function creditLine(playing: Partial<Record<PartId, VoiceSpec | null>>): string {
  const parts: string[] = [];
  for (const p of ['lead', 'bass', 'pad', 'vocal', 'chip'] as PartId[]) {
    const s = playing[p];
    if (s && s.engine !== 'builtin') parts.push(`${p}: ${ENGINE_NAMES[s.engine]}`);
  }
  return parts.join(' · ');
}
