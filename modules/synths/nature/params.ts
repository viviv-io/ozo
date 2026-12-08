// The nature bed's controls and scenes. Every scene is an original setting made for this engine.
// The pad: X is the time of day (0 dawn, 0.33 day, 0.66 dusk, 1 night), Y is closeness and density (0 distant and
// sparse, 1 close and busy), Z is the weather (0 calm, 1 storm). Warmth runs from cold to campfire.
import type { ParamSpec, Preset } from '../engine/types';

const lvl = (id: string, label: string, group: string, d = 0): ParamSpec => ({ id, label, group, min: 0, max: 1, step: 0.01, default: d });

export const LAYERS = ['water', 'birds', 'insects', 'fire', 'wind', 'thunder'] as const;
export type LayerId = (typeof LAYERS)[number];

export const PARAMS: readonly ParamSpec[] = [
  lvl('scene.time', 'Time of day', 'Scene', 0.1),
  lvl('scene.near', 'Closeness', 'Scene', 0.55),
  lvl('scene.weather', 'Weather', 'Scene', 0.1),
  lvl('scene.warmth', 'Warmth', 'Scene', 0.5),

  lvl('water.level', 'Water', 'Layers', 0.6),
  lvl('birds.level', 'Birds', 'Layers', 0.6),
  lvl('insects.level', 'Insects', 'Layers', 0.5),
  lvl('fire.level', 'Fire', 'Layers', 0),
  lvl('wind.level', 'Wind', 'Layers', 0.3),
  lvl('thunder.level', 'Thunder', 'Layers', 0.5),

  { id: 'water.shore', label: 'Shore', group: 'Water', min: 0, max: 1, step: 0.01, default: 0 },
  lvl('space.room', 'Air', 'Space', 0.35),
  lvl('out.width', 'Width', 'Space', 0.85),
  { id: 'seed', label: 'Seed', group: 'Variation', min: 1, max: 9999, step: 1, default: 4127 },
  { id: 'quality', label: 'Quality', group: 'Variation', min: 0, max: 1, step: 1, default: 0, options: ['Full', 'Light'] },
  lvl('out.level', 'Level', 'Out', 0.8),
];

/** Scenes. The first four are the cards on the page. */
export const PRESETS: readonly Preset[] = [
  { name: 'Campfire', tags: ['fire', 'night'], values: { 'scene.time': 0.86, 'scene.near': 0.72, 'scene.weather': 0.1, 'scene.warmth': 0.95, 'water.level': 0.15, 'birds.level': 0.25, 'insects.level': 0.6, 'fire.level': 0.9, 'wind.level': 0.25, 'thunder.level': 0, 'water.shore': 0.5 } },
  { name: 'Creek at dawn', tags: ['water', 'birds'], values: { 'scene.time': 0.06, 'scene.near': 0.62, 'scene.weather': 0.12, 'scene.warmth': 0.35, 'water.level': 0.8, 'birds.level': 0.85, 'insects.level': 0.1, 'fire.level': 0, 'wind.level': 0.2, 'thunder.level': 0, 'water.shore': 0 } },
  { name: 'Summer night', tags: ['insects', 'night'], values: { 'scene.time': 0.94, 'scene.near': 0.5, 'scene.weather': 0.05, 'scene.warmth': 0.8, 'water.level': 0.3, 'birds.level': 0.2, 'insects.level': 0.95, 'fire.level': 0, 'wind.level': 0.15, 'thunder.level': 0, 'water.shore': 0.5 } },
  { name: 'Rainy forest', tags: ['rain', 'storm'], values: { 'scene.time': 0.45, 'scene.near': 0.4, 'scene.weather': 0.8, 'scene.warmth': 0.3, 'water.level': 0.85, 'birds.level': 0.3, 'insects.level': 0.1, 'fire.level': 0, 'wind.level': 0.55, 'thunder.level': 0.6, 'water.shore': 0.3 } },
  { name: 'Lake at dusk', tags: ['water', 'dusk'], values: { 'scene.time': 0.66, 'scene.near': 0.45, 'scene.weather': 0.2, 'scene.warmth': 0.6, 'water.level': 0.7, 'birds.level': 0.5, 'insects.level': 0.6, 'fire.level': 0, 'wind.level': 0.25, 'thunder.level': 0, 'water.shore': 0.55 } },
  { name: 'Storm rolls in', tags: ['storm'], values: { 'scene.time': 0.55, 'scene.near': 0.5, 'scene.weather': 0.95, 'scene.warmth': 0.3, 'water.level': 0.7, 'birds.level': 0.1, 'insects.level': 0, 'fire.level': 0, 'wind.level': 0.8, 'thunder.level': 0.9, 'water.shore': 0.9 } },
];

/** Keys that fire one event (Play mode). Other keys from C4 up call a bird, species by pitch. Velocity is closeness. */
export const EVENT_KEYS: readonly { note: number; kind: EventKind; label: string }[] = [
  { note: 60, kind: 'bird', label: 'Wren' },
  { note: 62, kind: 'bird', label: 'Thrush' },
  { note: 64, kind: 'owl', label: 'Owl' },
  { note: 72, kind: 'cricket', label: 'Cricket' },
  { note: 74, kind: 'frog', label: 'Frog' },
  { note: 76, kind: 'pop', label: 'Log pop' },
  { note: 77, kind: 'gust', label: 'Gust' },
  { note: 79, kind: 'wave', label: 'Wave' },
  { note: 81, kind: 'drip', label: 'Drip' },
  { note: 83, kind: 'thunder', label: 'Thunder' },
];
export type EventKind = 'bird' | 'owl' | 'cricket' | 'frog' | 'pop' | 'gust' | 'wave' | 'drip' | 'thunder' | 'bubble';

export const TIMES = ['Dawn', 'Day', 'Dusk', 'Night'] as const;
export const WEATHER = ['Calm', 'Breezy', 'Rain', 'Storm'] as const;
export const timeOf = (x: number): (typeof TIMES)[number] => TIMES[Math.min(3, Math.floor(x * 4))]!;
export const weatherOf = (z: number): (typeof WEATHER)[number] => WEATHER[Math.min(3, Math.floor(z * 4))]!;
export const nearOf = (y: number): string => (y < 0.33 ? 'distant' : y < 0.66 ? 'near' : 'close');

const bump = (x: number, at: number, w: number) => Math.max(0, 1 - Math.abs(x - at) / w);
export interface SceneXY { time: number; near: number; weather: number; warmth: number }

/** How busy each layer is at this pad position (0..1), before its fader. The schedulers and the page read the same shape. */
export function activity(id: LayerId, s: SceneXY): number {
  const dens = 0.35 + 0.65 * s.near;
  switch (id) {
    case 'birds': return dens * Math.max(bump(s.time, 0.08, 0.35), bump(s.time, 0.4, 0.3) * 0.5, bump(s.time, 0.62, 0.2) * 0.6, bump(s.time, 1, 0.25) * 0.25) * (1 - 0.6 * s.weather);
    case 'insects': return dens * Math.max(bump(s.time, 0.4, 0.25) * 0.5, bump(s.time, 0.85, 0.35)) * (0.5 + 0.5 * s.warmth) * (1 - 0.7 * s.weather);
    case 'water': return 0.45 + 0.3 * dens + 0.25 * s.weather;
    case 'fire': return s.warmth * (0.5 + 0.5 * bump(s.time, 0.9, 0.5)) * (1 - 0.5 * s.weather);
    case 'wind': return 0.15 + 0.85 * s.weather;
    case 'thunder': return s.weather > 0.6 ? (s.weather - 0.6) / 0.4 : 0;
  }
}
