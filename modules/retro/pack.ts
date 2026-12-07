// The retro pack's one-click presets: each sets the look (a folof preset and its Intensity), the filter chain (yesey's
// values) and the sounds (loops that play through the filter, and a stinger played once on the click) together.
// Pure data, read by the page and checked by retro.test.ts.
import { RETRO_PARAMS } from '../fx/effects/retro';

export interface RetroPreset {
  id: string;
  name: string;
  line: string;
  /** The folof preset that draws the look (modules/folof/presets.ts). */
  look: string;
  /** The look node's Intensity, 0..1. */
  intensity: number;
  /** yesey's values (any left out are its defaults). */
  filter: Readonly<Record<string, number>>;
  /** Loops played through the filter (their dry versions where they have one). */
  beds: readonly string[];
  /** One-shot played straight (it carries its own colour) when the preset is chosen. */
  stinger?: string;
  /** The pads shown first for this preset. */
  pads: readonly string[];
}

export const RETRO_PACK: readonly RetroPreset[] = [
  {
    id: 'newsreel-1938', name: 'Newsreel 1938',
    line: 'A title card on sepia film with an iris on the bar; keys through a 78 rpm horn over the projector; the headline fanfare.',
    look: 'retro-newsreel-1938', intensity: 0.85,
    filter: { mode: 1, amount: 0.85, tone: 0, noise: 1, wobble: 1, drive: 1 },
    beds: ['lofi-keys', 'projector'], stinger: 'fanfare-headline',
    pads: ['fanfare-headline', 'fanfare-signoff', 'teletype', 'projector'],
  },
  {
    id: 'crt-arcade', name: 'CRT Arcade',
    line: 'The spectrum waterfall on a curved tube; drums through a small cabinet speaker with the valves humming; a radio sweep to start.',
    look: 'retro-crt-arcade', intensity: 0.9,
    filter: { mode: 2, amount: 0.55, tone: 0.3, noise: 0.6, wobble: 0, drive: 1.2, hum: 1 },
    beds: ['lofi-drums', 'tube-hum'], stinger: 'radio-tune',
    pads: ['radio-tune', 'tube-hum', 'teletype', 'tape-start'],
  },
  {
    id: 'vhs-tape', name: 'VHS Tape',
    line: 'The nebula on a worn rental tape; keys and drums on a tired cassette deck that starts up as you pick it.',
    look: 'retro-vhs-tape', intensity: 0.85,
    filter: { mode: 3, amount: 0.8, tone: -0.2, noise: 1, wobble: 1.3, drive: 1 },
    beds: ['lofi-keys', 'lofi-drums'], stinger: 'tape-start',
    pads: ['tape-start', 'tape-stop', 'vinyl-runin', 'radio-tune'],
  },
  {
    id: 'lofi-late-night', name: 'Lofi Late Night',
    line: 'The prism beam dimmed under a violet lamp; dusty drums and soft keys through the Lofi knob just past halfway; a needle drop.',
    look: 'retro-lofi-late-night', intensity: 0.85,
    filter: { mode: 5, amount: 0.55, tone: -0.1, noise: 1, wobble: 1, drive: 1 },
    beds: ['lofi-keys', 'lofi-drums'], stinger: 'vinyl-runin',
    pads: ['vinyl-runin', 'tape-stop', 'tape-start', 'tube-hum'],
  },
];

export const DEFAULT_RETRO = 'lofi-late-night';
export const packById = (id: string): RetroPreset | undefined => RETRO_PACK.find((p) => p.id === id);

/** yesey's full value set for a preset (defaults filled in). */
export function filterValues(p: RetroPreset): Record<string, number> {
  return { ...Object.fromEntries(RETRO_PARAMS.map((q) => [q.id, q.default])), ...p.filter };
}
