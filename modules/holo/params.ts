// Holo's look in one small set of numbers, so it can be steered quickly from reference pictures.
// Every preset is just these numbers; the engine eases between them.

export interface HoloParams {
  /** Rotates the whole spectrum, 0..1 (0 = cyan-violet-amber foil). */
  hue: number;
  /** How far the spectrum spreads across the field, 0.2..3 (low = a few colours, high = full rainbow bands). */
  spread: number;
  /** Colour strength on the dark ground, 0..1.4. Hits and touches push it up for a moment. */
  saturation: number;
  /** The dark ground, a hex colour. */
  ground: string;
  /** Silky diagonal foil streaks (reference 6), 0..1. */
  smear: number;
  /** Direction of the foil streaks and light beams, degrees. */
  angle: number;
  /** How many dichroic shards, 0..4000. */
  shards: number;
  /** Shard size, 0.2..3. */
  shardSize: number;
  /** Light beams thrown by shards, crossing each other (reference 7), and colour split on edges, 0..1. */
  refraction: number;
  /** Thin-film shimmer speed, 0..3. */
  shimmer: number;
  /** Fuzzy static grain, the house texture, 0..1. Hits add zappy static on top. */
  grain: number;
  /** The fine data grid (reference 9), 0..1. */
  grid: number;
  /** Order: 0 = a scattered cloud, 1 = a radial rosette (reference 8). Calm pulls toward it, hits break it. */
  order: number;
  /** How hard the music and his touches move it, 0..2. */
  reaction: number;
  /** Overall speed of drift, 0..2. */
  drift: number;
  /** How much the field fades behind the UI so text stays readable, 0..1 (1 = darkest). */
  veil: number;
}

export const HOLO_KEYS: { key: keyof HoloParams; label: string; min: number; max: number; step: number }[] = [
  { key: 'hue', label: 'Hue', min: 0, max: 1, step: 0.005 },
  { key: 'spread', label: 'Spectrum spread', min: 0.2, max: 3, step: 0.01 },
  { key: 'saturation', label: 'Colour', min: 0, max: 1.4, step: 0.01 },
  { key: 'smear', label: 'Foil smear', min: 0, max: 1, step: 0.01 },
  { key: 'angle', label: 'Light angle', min: -90, max: 90, step: 1 },
  { key: 'shards', label: 'Shards', min: 0, max: 4000, step: 10 },
  { key: 'shardSize', label: 'Shard size', min: 0.2, max: 3, step: 0.01 },
  { key: 'refraction', label: 'Refraction', min: 0, max: 1, step: 0.01 },
  { key: 'shimmer', label: 'Shimmer speed', min: 0, max: 3, step: 0.01 },
  { key: 'grain', label: 'Static', min: 0, max: 1, step: 0.01 },
  { key: 'grid', label: 'Data grid', min: 0, max: 1, step: 0.01 },
  { key: 'order', label: 'Rosette order', min: 0, max: 1, step: 0.01 },
  { key: 'reaction', label: 'Reaction', min: 0, max: 2, step: 0.01 },
  { key: 'drift', label: 'Drift', min: 0, max: 2, step: 0.01 },
  { key: 'veil', label: 'Veil (readability)', min: 0, max: 1, step: 0.01 },
];

export interface HoloPreset { id: string; name: string; note: string; params: HoloParams }

const base: HoloParams = {
  hue: 0.02, spread: 1.1, saturation: 0.62, ground: '#07070a', smear: 0.55, angle: -32, shards: 900, shardSize: 1,
  refraction: 0.45, shimmer: 0.7, grain: 0.5, grid: 0.18, order: 0.15, reaction: 1, drift: 0.6, veil: 0.35,
};

export const HOLO_PRESETS: HoloPreset[] = [
  { id: 'void', name: 'Void', note: 'The blend: dark ground, foil drifting through, a sparse shard cloud, static, a faint grid.', params: base },
  { id: 'foil', name: 'Foil smear', note: 'Reference 6: silky diagonal spectral streaks sliding over warm grey. No hard edges.',
    params: { ...base, ground: '#1a1716', smear: 1, shards: 0, refraction: 0.2, grain: 0.25, grid: 0, saturation: 0.85, spread: 1.4, shimmer: 0.9, angle: -55, drift: 0.8, veil: 0.2 } },
  { id: 'dichroic', name: 'Dichroic shards', note: 'Reference 7: a cloud of small tilted glass shards, thin dark edges, crossing coloured beams.',
    params: { ...base, ground: '#121214', smear: 0.25, shards: 1800, shardSize: 0.9, refraction: 0.85, saturation: 0.8, grain: 0.2, grid: 0, order: 0.05, angle: -38 } },
  { id: 'rosette', name: 'Rosette', note: 'Reference 8: pastel panes in a radial spiral round an empty centre. Shatters on hits, settles back.',
    params: { ...base, ground: '#0d0d12', smear: 0.2, shards: 1400, shardSize: 1.1, refraction: 0.35, saturation: 0.7, spread: 0.8, grain: 0.15, grid: 0.05, order: 1, hue: 0.62 } },
  { id: 'glass', name: 'Glass block', note: 'Reference 9: near-black, a fine data grid, a spectral beam refracting, points of light.',
    params: { ...base, ground: '#03040a', smear: 0.3, shards: 500, shardSize: 0.6, refraction: 1, saturation: 0.9, grain: 0.35, grid: 0.8, order: 0.3, hue: 0.55, angle: -50 } },
];

export const DEFAULT_PARAMS = base;

export function lerpParams(a: HoloParams, b: HoloParams, k: number): HoloParams {
  const out = { ...b };
  for (const { key } of HOLO_KEYS) (out as unknown as Record<string, number>)[key] = (a[key] as number) + ((b[key] as number) - (a[key] as number)) * k;
  out.ground = mixHex(a.ground, b.ground, k);
  return out;
}

export function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x07070a;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function mixHex(a: string, b: string, k: number) {
  const x = hexRgb(a), y = hexRgb(b);
  return '#' + x.map((v, i) => Math.round((v + (y[i] - v) * k) * 255).toString(16).padStart(2, '0')).join('');
}

/** Reads a pasted JSON look, keeping only known keys in range. */
export function parseParams(text: string): HoloParams {
  const j = JSON.parse(text) as Partial<HoloParams> & { params?: Partial<HoloParams> };
  const src = j.params ?? j;
  const out = { ...base };
  for (const { key, min, max } of HOLO_KEYS) {
    const v = Number((src as Record<string, unknown>)[key]);
    if (Number.isFinite(v)) (out as unknown as Record<string, number>)[key] = Math.min(max, Math.max(min, v));
  }
  if (typeof src.ground === 'string' && /^#?[0-9a-f]{6}$/i.test(src.ground)) out.ground = src.ground.startsWith('#') ? src.ground : '#' + src.ground;
  return out;
}
