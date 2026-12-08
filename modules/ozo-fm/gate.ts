// The layer gate (the stream cockpit, 8 Dec 2026): a phrase as it sounds under a mix. A layer at 0 is off: no notes
// at all on any engine (pipip's channel rows become note-offs, other engines get no notes and never load), not just
// quiet. pipip's channels also take each layer's level on their cell volumes, since the chip bus has no per-layer
// trim. Pure: the composer's phrase is never changed (a kept moment and the shared station clock stay as written).
import type { Phrase } from './compose';
import { MIX_LAYERS, type MixLayer } from './leadTune';

/** pipip's four channels: 0 the lead tune, 1 the arps, 2 the triangle bass and 3 the noise drums (chip genres). */
export const CHIP_CHANNEL_LAYER: readonly MixLayer[] = ['lead', 'arps', 'bass', 'drums'];

/** Whether a mix changes nothing (every layer at 1): the phrase plays as written. */
export const neutralMix = (mix: Record<MixLayer, number> | null | undefined): boolean => !mix || MIX_LAYERS.every((l) => mix[l] === 1);
const off = (mix: Record<MixLayer, number>, l: MixLayer) => !(mix[l] > 0);

/** One pipip cell under a layer's level: off gives a note-off (a held note lets go) keeping its effects (row 0 of
 *  channel 3 carries the tempo); a level scales the cell's volume (at most 64). */
export function gateCell(c: string, level: number): string {
  if (level === 1) return c;
  const t = c.trim().split(/\s+/);
  if (!(level > 0)) {
    const fx = t.slice(3).filter((f) => !/^\.+$/.test(f) && /^F/i.test(f));
    return `=== . .. ${fx.length ? fx.join(' ') : '...'}`;
  }
  if (t.length < 3 || /^\.+$/.test(t[2]!)) return c;
  const v = parseInt(t[2]!, 16);
  if (!Number.isFinite(v)) return c;
  t[2] = Math.max(0, Math.min(64, Math.round(v * level))).toString(16).toUpperCase().padStart(2, '0');
  return t.join(' ');
}

const cache = new WeakMap<Phrase, { key: string; out: Phrase }>();

/** The phrase as it sounds under `mix` (the same object when nothing changes; cached per phrase and mix). */
export function gatePhrase(p: Phrase, mix: Record<MixLayer, number> | null | undefined): Phrase {
  if (!mix || neutralMix(mix)) return p;
  const key = MIX_LAYERS.map((l) => mix[l]).join(',');
  const hit = cache.get(p);
  if (hit && hit.key === key) return hit.out;
  const rows = p.rows.map((row) => row.split('|').map((c, i) => { const l = CHIP_CHANNEL_LAYER[i]; return l ? gateCell(c, mix[l]) : c; }).join('|'));
  let lead = p.lead;
  if (lead && (off(mix, 'lead') || off(mix, 'arps'))) {
    const notes = lead.notes.filter((n) => !off(mix, n.arp ? 'arps' : 'lead'));
    lead = notes.length ? { voice: lead.voice, notes } : undefined;
  }
  const out: Phrase = {
    ...p, rows,
    acid: off(mix, 'bass') ? p.acid.map(() => ({ note: null, accent: false, slide: false, len: 1 })) : p.acid,
    drums: off(mix, 'drums') ? p.drums.map(() => []) : p.drums,
    pad: off(mix, 'pad') ? [] : p.pad,
    ...(p.fx && off(mix, 'drums') ? { fx: { ...p.fx, brk: null } } : {}),
  };
  if (lead) out.lead = lead; else delete out.lead;
  cache.set(p, { key, out });
  return out;
}
