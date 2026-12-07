// LED colours for Push 2 in senes. senes draws tracks in CSS colours; Push 2 lights LEDs by palette index (0..127).
// The plan programs palette entries (documented SysEx 0x03, RAM only, gone on power-off) for each colour it needs,
// leaving the manual's fixed entries alone (0 black, 122 white, 123 light grey, 124 dark grey, 125 blue, 126 green,
// 127 red). Without SysEx permission it falls back to those fixed entries.
import { paletteEntrySysex, reapplyPaletteSysex } from '@quasar/push-mapper';

export type Rgb = readonly [number, number, number];
export type Level = 'bright' | 'dim';

export const FIXED = { black: 0, white: 122, lightGrey: 123, darkGrey: 124, blue: 125, green: 126, red: 127 } as const;
/** Palette slots this plan may program. */
const FIRST = 1, LAST = 121;
/** Dim LEDs at this fraction (a stopped clip, an in-key pad). */
export const DIM = 0.18;

export const WHITE: Rgb = [255, 255, 255];
export const GREEN: Rgb = [40, 255, 80];
export const RED: Rgb = [255, 30, 20];
export const AMBER: Rgb = [255, 150, 0];

/** "rgb(1, 2, 3)", "rgba(...)", "#abc" or "#aabbcc" to RGB; null for anything else. */
export function parseCssColor(css: string): Rgb | null {
  const s = css.trim();
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
  if (m) return [clamp255(+m[1]!), clamp255(+m[2]!), clamp255(+m[3]!)];
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (!h) return null;
  const x = h[1]!.length === 3 ? h[1]!.split('').map((c) => c + c).join('') : h[1]!;
  return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)];
}
const clamp255 = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

/** The LED's RGB for a level: LEDs look brighter than screens, so colours are saturated and dims are low. */
export function ledRgb(rgb: Rgb, level: Level): Rgb {
  const max = Math.max(...rgb, 1);
  const k = (level === 'dim' ? DIM : 1) * (255 / max);
  return [clamp255(rgb[0] * k), clamp255(rgb[1] * k), clamp255(rgb[2] * k)];
}

/** Nearest fixed entry, for when the palette can't be programmed. */
export function fixedIndex(rgb: Rgb, level: Level): number {
  const [r, g, b] = rgb;
  if (level === 'dim') return FIXED.darkGrey;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max - min < 40) return FIXED.white;
  if (r === max && g < r * 0.75) return FIXED.red;
  if (g === max) return FIXED.green;
  return b === max ? FIXED.blue : FIXED.white;
}

/** Hands out palette indexes for colours and queues the SysEx that programs them. */
export class PalettePlan {
  private slots = new Map<string, number>();
  private next = FIRST;
  private pending: Uint8Array[] = [];

  /** `programmable`: SysEx is allowed, so entries can be set. */
  constructor(public programmable: boolean) {}

  index(rgb: Rgb, level: Level): number {
    if (!this.programmable) return fixedIndex(rgb, level);
    const led = ledRgb(rgb, level);
    const key = led.join(',');
    const have = this.slots.get(key);
    if (have !== undefined) return have;
    if (this.next > LAST) return fixedIndex(rgb, level);
    const i = this.next++;
    this.slots.set(key, i);
    this.pending.push(paletteEntrySysex(i, led, level === 'dim' ? 0 : Math.round((led[0] + led[1] + led[2]) / 3)));
    return i;
  }

  /** The SysEx to send before the LED messages that use new entries (entries, then one reapply), and clears it. */
  take(): Uint8Array[] {
    if (!this.pending.length) return [];
    const out = [...this.pending, reapplyPaletteSysex()];
    this.pending = [];
    return out;
  }

  /** After a reconnect the device has its own palette again: program every entry anew. */
  reset(programmable = this.programmable): void {
    this.programmable = programmable;
    this.slots.clear();
    this.next = FIRST;
    this.pending = [];
  }
}
