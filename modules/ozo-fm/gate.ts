// The gate (the stream cockpit, 8 Dec 2026): a phrase as it sounds under a mix and the engine strips. A layer or an
// engine at 0 is off: no notes at all (pipip's channel rows become note-offs, other engines get no notes and never
// load), not just quiet. pipip's channels also take each layer's level on their cell volumes, since the chip bus has
// no per-layer trim. Pure: the composer's phrase is never changed (a kept moment and the shared station clock stay as
// written).
import type { Phrase } from './compose';
import type { PadEngine } from './genres';
import { voiceFor, type LeadEngine } from './leadPick';
import { MIX_LAYERS, type MixLayer } from './leadTune';

/** The fm engine's synth engines, one mixer strip each on the stream (modules/broadcast/sound.ts ENGINES). */
export const FM_ENGINES = ['pipip', 'wubuw', 'tumut', 'breaks', 'humuh', 'wawaw', 'tabat', 'ziriz', 'sasas', 'vovov', 'atmosphere'] as const;
export type FmEngine = (typeof FM_ENGINES)[number];
/** The strip a lead voice's engine sits on. */
export const LEAD_ENGINE_STRIP: Record<LeadEngine, FmEngine> = { fm: 'ziriz', 'three-osc': 'wawaw', wavetable: 'tabat', additive: 'humuh' };
/** The strip a pad engine sits on (pads are named by their strip already). */
export const PAD_ENGINE_STRIP: Record<PadEngine, FmEngine> = { humuh: 'humuh', wawaw: 'wawaw', tabat: 'tabat' };

/** What the gate reads: each layer's level (null: as written), each engine strip's gain (missing: 1), and an optional
 *  pad-engine force from the mixer’s Chords MIDI role (live reassign without rewriting the composer). */
export interface Gate {
  mix?: Record<MixLayer, number> | null;
  engines?: Partial<Record<FmEngine, number>> | null;
  /** When set and its strip is on, the phrase’s pad plays on this engine instead of the composed padEngine. */
  padEngine?: PadEngine | null;
}

/** pipip's four channels: 0 the lead tune, 1 the arps, 2 the triangle bass and 3 the noise drums (chip genres). */
export const CHIP_CHANNEL_LAYER: readonly MixLayer[] = ['lead', 'arps', 'bass', 'drums'];

/** Whether a mix changes nothing (every layer at 1): the phrase plays as written. */
export const neutralMix = (mix: Record<MixLayer, number> | null | undefined): boolean => !mix || MIX_LAYERS.every((l) => mix[l] === 1);
/** Whether an engine strip lets notes through (missing counts as on). */
export const stripOn = (g: Gate | null | undefined, e: FmEngine): boolean => { const v = g?.engines?.[e]; return v === undefined || v > 0; };
const layerOn = (g: Gate, l: MixLayer) => !g.mix || g.mix[l] > 0;

/** One pipip cell under a level: off gives a note-off (a held note lets go) keeping its tempo effect (row 0 of channel
 *  3 carries it); a level scales the cell's volume (at most 64). */
export function gateCell(c: string, level: number): string {
  if (level === 1) return c;
  const t = c.trim().split(/\s+/);
  if (!(level > 0)) {
    const fx = t.slice(3).filter((f) => /^F[0-9A-F]{2}$/i.test(f));
    return `=== . .. ${fx.length ? fx.join(' ') : '...'}`;
  }
  if (t.length < 3 || /^\.+$/.test(t[2]!)) return c;
  const v = parseInt(t[2]!, 16);
  if (!Number.isFinite(v)) return c;
  t[2] = Math.max(0, Math.min(64, Math.round(v * level))).toString(16).toUpperCase().padStart(2, '0');
  return t.join(' ');
}

/** vovov's boost for the stream's amount (0..1): 0.5 is the engine's own chance (1), 0 never, 1 twice as often. */
export const voxBoostOf = (amount: number): number => 2 * Math.max(0, Math.min(1, amount));

const cache = new WeakMap<Phrase, { key: string; out: Phrase }>();
const gateKey = (g: Gate) => `${g.mix ? MIX_LAYERS.map((l) => g.mix![l]).join(',') : '-'}|${FM_ENGINES.map((e) => (stripOn(g, e) ? 1 : 0)).join('')}|${g.padEngine ?? ''}`;

/** The pad engine the phrase uses under the gate (a Chords-role force wins; strip-off still empties the pad). */
export function gatedPadEngine(p: Phrase, gate: Gate | null | undefined): PadEngine {
  return gate?.padEngine ?? p.padEngine;
}

/** The phrase as it sounds under the gate (the same object when nothing changes; cached per phrase and gate). */
export function gatePhrase(p: Phrase, gate: Gate | null | undefined): Phrase {
  if (!gate) return p;
  const padEngine = gatedPadEngine(p, gate);
  const padForced = padEngine !== p.padEngine;
  const allStrips = FM_ENGINES.every((e) => stripOn(gate, e));
  if (neutralMix(gate.mix) && allStrips && !padForced) return p;
  const key = gateKey(gate);
  const hit = cache.get(p);
  if (hit && hit.key === key) return hit.out;
  const chip = stripOn(gate, 'pipip');
  const rows = neutralMix(gate.mix) && chip ? p.rows : p.rows.map((row) => row.split('|').map((c, i) => {
    const l = CHIP_CHANNEL_LAYER[i];
    return l ? gateCell(c, chip ? (gate.mix ? gate.mix[l] : 1) : 0) : c;
  }).join('|'));
  let lead = p.lead;
  if (lead) {
    const v = voiceFor(lead.voice);
    if (v && !stripOn(gate, LEAD_ENGINE_STRIP[v.engine])) lead = undefined;
    else if (!layerOn(gate, 'lead') || !layerOn(gate, 'arps')) {
      const notes = lead.notes.filter((n) => layerOn(gate, n.arp ? 'arps' : 'lead'));
      lead = notes.length ? { voice: lead.voice, notes } : undefined;
    }
  }
  const bassOff = !layerOn(gate, 'bass') || !stripOn(gate, 'wubuw');
  const drumsOff = !layerOn(gate, 'drums');
  const padOff = !layerOn(gate, 'pad') || !stripOn(gate, PAD_ENGINE_STRIP[padEngine]);
  const brkOff = drumsOff || !stripOn(gate, 'breaks');
  const out: Phrase = {
    ...p, rows, padEngine,
    acid: bassOff ? p.acid.map(() => ({ note: null, accent: false, slide: false, len: 1 })) : p.acid,
    drums: drumsOff || !stripOn(gate, 'tumut') ? p.drums.map(() => []) : p.drums,
    pad: padOff ? [] : p.pad,
    texture: stripOn(gate, 'sasas') ? p.texture : null,
    ...(p.fx && brkOff ? { fx: { ...p.fx, brk: null } } : {}),
    ...(p.vox && !stripOn(gate, 'vovov') ? { vox: null } : {}),
  };
  if (lead) out.lead = lead; else delete out.lead;
  cache.set(p, { key, out });
  return out;
}
