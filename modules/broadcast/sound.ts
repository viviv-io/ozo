// The stream's sound (the stream cockpit, 8 Dec 2026): which instruments may play on the stream, how loud each layer
// is, and murum's nature bed under the music. One settings file for every stream page, like the blend: the Streams
// page writes it (POST /api/broadcast/sound), each stream page reads it and applies it at once. Pure data, tested.
import { defaultTune, MIX_LAYERS, type MixLayer, type StationTune } from '../ozo-fm/leadTune';
import { LAYERS as MURUM_LAYERS, PRESETS as MURUM_PRESETS, type LayerId as MurumLayer } from '../synths/nature/params';

export { MIX_LAYERS, MURUM_LAYERS };
export type { MixLayer, MurumLayer };

/** Short pitched parts of the Generate engine that can be switched off on their own. */
export const GENERATE_PARTS = ['pluck', 'rim', 'chime', 'stab'] as const;
export type GeneratePart = (typeof GENERATE_PARTS)[number];

export interface LayerSound {
  /** False: the layer never plays on the stream. */
  on: boolean;
  /** 0..2, 1 is as mixed. */
  level: number;
}

export interface MurumSound {
  on: boolean;
  /** 0..1, its fader under the music. */
  level: number;
  /** A scene name from murum's presets, or null for the values below. */
  scene: string | null;
  /** 0..1 each: murum's pad (time of day, closeness, weather) and warmth. */
  time: number; near: number; weather: number; warmth: number;
  /** 0..1 each. */
  layers: Record<MurumLayer, number>;
}

export interface StreamSound {
  /** Each fm layer (lead, arps, bass, pad, drums): whether it plays and how loud. */
  layers: Record<MixLayer, LayerSound>;
  /** A lead voice id to force (leadPick's), 'pipip' for the chip, null to let the genre pick. */
  lead: string | null;
  /** Lead voice ids that may never be picked on the stream. */
  leadBlocked: string[];
  /** The Generate engine's short pitched parts. */
  generate: Record<GeneratePart, boolean>;
  murum: MurumSound;
}

export const defaultMurum = (): MurumSound => ({
  on: false, level: 0.35, scene: null, time: 0.1, near: 0.55, weather: 0.1, warmth: 0.5,
  layers: { water: 0.6, birds: 0.6, insects: 0.5, fire: 0, wind: 0.3, thunder: 0.5 },
});

/** Fewer instruments by default: the arps (the steady blip on nearly every station) are off and the lead sits lower. */
export const defaultSound = (): StreamSound => ({
  layers: {
    lead: { on: true, level: 0.8 },
    arps: { on: false, level: 0.6 },
    bass: { on: true, level: 1 },
    pad: { on: true, level: 1 },
    drums: { on: true, level: 1 },
  },
  lead: null,
  leadBlocked: [],
  generate: { pluck: true, rim: false, chime: true, stab: true },
  murum: defaultMurum(),
});

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Sound read defensively from saved JSON or a POST body (missing or bad fields take the default). */
export function readSound(raw: unknown): StreamSound {
  const d = defaultSound();
  const r = obj(raw);
  const layers = { ...d.layers };
  for (const l of MIX_LAYERS) {
    const x = obj(obj(r.layers)[l]);
    layers[l] = { on: bool(x.on, d.layers[l].on), level: num(x.level, 0, 2, d.layers[l].level) };
  }
  const generate = { ...d.generate };
  for (const p of GENERATE_PARTS) generate[p] = bool(obj(r.generate)[p], d.generate[p]);
  const m = obj(r.murum);
  const ml = obj(m.layers);
  const murum: MurumSound = {
    on: bool(m.on, d.murum.on),
    level: num(m.level, 0, 1, d.murum.level),
    scene: typeof m.scene === 'string' && m.scene ? m.scene : null,
    time: num(m.time, 0, 1, d.murum.time), near: num(m.near, 0, 1, d.murum.near),
    weather: num(m.weather, 0, 1, d.murum.weather), warmth: num(m.warmth, 0, 1, d.murum.warmth),
    layers: Object.fromEntries(MURUM_LAYERS.map((l) => [l, num(ml[l], 0, 1, d.murum.layers[l])])) as Record<MurumLayer, number>,
  };
  return {
    layers,
    lead: typeof r.lead === 'string' && r.lead ? r.lead : null,
    leadBlocked: Array.isArray(r.leadBlocked) ? [...new Set(r.leadBlocked.filter((x): x is string => typeof x === 'string' && !!x))] : [],
    generate,
    murum,
  };
}

/** A partial change merged onto the current sound (the cockpit sends only what moved). */
export function mergeSound(cur: StreamSound, patch: unknown): StreamSound {
  const p = obj(patch);
  const pl = obj(p.layers);
  const pm = obj(p.murum);
  return readSound({
    ...cur, ...p,
    layers: Object.fromEntries(MIX_LAYERS.map((l) => [l, { ...cur.layers[l], ...obj(pl[l]) }])),
    generate: { ...cur.generate, ...obj(p.generate) },
    murum: { ...cur.murum, ...pm, layers: { ...cur.murum.layers, ...obj(pm.layers) } },
  });
}

/** The fm engine's per-layer mix for this sound: an off layer is 0. */
export function fmMix(s: StreamSound): Record<MixLayer, number> {
  return Object.fromEntries(MIX_LAYERS.map((l) => [l, s.layers[l].on ? s.layers[l].level : 0])) as Record<MixLayer, number>;
}

/** The fm engine's tune for this sound (FmRadio.setTune): the mix (an off layer is 0, which the engine gates to no
 *  notes at all), the forced lead unless it is blocked, and every blocked voice dropped from the genre pools
 *  ('pipip' blocked: chip genres pick from their pool too). */
export function stationTune(s: StreamSound): StationTune {
  const blocked = new Set(s.leadBlocked);
  return {
    ...defaultTune(),
    lead: s.lead && !blocked.has(s.lead) ? s.lead : null,
    mix: fmMix(s),
    voices: Object.fromEntries([...blocked].map((id) => [id, { note: '', verdict: 'drop' as const }])),
  };
}

/** The scene names murum knows (its presets), for the cockpit's list. */
export const MURUM_SCENES: readonly string[] = MURUM_PRESETS.map((p) => p.name);

/** murum's params for this sound: a named scene sets its preset's values, else the pad and layer levels here; its
 *  fader is out.level. */
export function murumParams(m: MurumSound): Record<string, number> {
  const preset = m.scene ? MURUM_PRESETS.find((p) => p.name === m.scene) : undefined;
  if (preset) return { ...preset.values, 'out.level': m.level };
  return {
    'scene.time': m.time, 'scene.near': m.near, 'scene.weather': m.weather, 'scene.warmth': m.warmth,
    ...Object.fromEntries(MURUM_LAYERS.map((l) => [`${l}.level`, m.layers[l]])),
    'out.level': m.level,
  };
}

/** Whether two sounds are the same (the stream page applies a sound only when it changed). */
export const sameSound = (a: StreamSound | null, b: StreamSound | null): boolean => JSON.stringify(a) === JSON.stringify(b);
