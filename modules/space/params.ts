// The Space module's params, as plain ParamSpecs so the generic controls, presets and the Playground read them like any
// engine's. Every engine mounts the same stage (stage.ts) with its own profile: the defaults below, noticeably wider
// than before but kept musical. Owner, 6 Dec 2026: "can we add more panning and spacial elements to all of the engines".
import type { ParamSpec } from '../synths/engine/types';

export const SPREAD_MODES = ['Alternate', 'Round-robin', 'Pitch', 'Centre'] as const;
export const PAN_RATES = ['1/2 bar', '1 bar', '2 bars', '4 bars', '8 bars'] as const;
/** Beats per auto-pan cycle, by PAN_RATES index (4/4). */
export const PAN_RATE_BEATS = [2, 4, 8, 16, 32] as const;
export const ROOM_TYPES = ['Room', 'Plate', 'Hall'] as const;
export const ECHO_TIMES = ['1/8', '1/8 dotted', '1/4', '1/4 dotted'] as const;
export const ECHO_BEATS = [0.5, 0.75, 1, 1.5] as const;
export const PATHS = ['Orbit', 'Figure-8', 'Tilted orbit', 'Trade places'] as const;
export const PATH_BARS = [2, 4, 8, 16] as const;
export const KIT_VIEWS = ['Off', 'Drummer', 'Audience'] as const;
export const TRACKER_PANS = ['Soft (modern)', 'Hard LRRL (Amiga)', 'Half LRRL', 'Centre'] as const;

export type SpaceValues = Record<string, number>;

/** One spec per Space control. Ids all start with `space.`, so they never clash with an engine's own. */
export const SPACE_PARAMS: readonly ParamSpec[] = [
  { id: 'space.width', label: 'Width', group: 'Space', min: 0, max: 2, step: 0.01, default: 1.3 },
  { id: 'space.spread', label: 'Voice spread', group: 'Space', min: 0, max: 1, step: 0.01, default: 0.45 },
  { id: 'space.spreadMode', label: 'Spread by', group: 'Space', min: 0, max: SPREAD_MODES.length - 1, step: 1, default: 0, options: SPREAD_MODES },
  { id: 'space.haas', label: 'Micro-delay width', group: 'Space', min: 0, max: 1, step: 0.01, default: 0.15 },
  { id: 'space.haasMs', label: 'Micro-delay', group: 'Space', min: 2, max: 30, step: 0.1, default: 11, unit: 'ms' },
  { id: 'space.chorus', label: 'Ensemble', group: 'Space', min: 0, max: 1, step: 0.01, default: 0.15 },
  { id: 'space.double', label: 'Double-track', group: 'Space', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'space.panDepth', label: 'Auto-pan depth', group: 'Space', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'space.panRate', label: 'Auto-pan rate', group: 'Space', min: 0, max: PAN_RATES.length - 1, step: 1, default: 2, options: PAN_RATES },
  { id: 'space.er', label: 'Early reflections', group: 'Space', min: 0, max: 1, step: 0.01, default: 0.2 },
  { id: 'space.room', label: 'Room send', group: 'Space', min: 0, max: 1, step: 0.01, default: 0.18 },
  { id: 'space.roomType', label: 'Room', group: 'Space', min: 0, max: ROOM_TYPES.length - 1, step: 1, default: 0, options: ROOM_TYPES },
  { id: 'space.echo', label: 'Ping-pong', group: 'Space', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'space.echoTime', label: 'Ping-pong time', group: 'Space', min: 0, max: ECHO_TIMES.length - 1, step: 1, default: 1, options: ECHO_TIMES },
  { id: 'space.monoBass', label: 'Mono below', group: 'Space', min: 40, max: 300, step: 1, default: 120, unit: 'Hz', curve: 'log' },
  { id: 'space.3d', label: '3D', group: 'Space', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
  { id: 'space.x', label: 'Left / right', group: 'Space', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'space.z', label: 'Front / back', group: 'Space', min: -1, max: 1, step: 0.01, default: -0.6 },
  { id: 'space.y', label: 'Height', group: 'Space', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'space.4d', label: '4D depth', group: 'Space', min: 0, max: 1, step: 0.01, default: 0.7 },
  { id: 'space.path', label: '4D path', group: 'Space', min: 0, max: PATHS.length - 1, step: 1, default: 0, options: PATHS },
  { id: 'space.pathBars', label: '4D cycle', group: 'Space', min: 0, max: PATH_BARS.length - 1, step: 1, default: 2, options: PATH_BARS.map((b) => `${b} bars`) },
  { id: 'space.kit', label: 'Kit view', group: 'Space', min: 0, max: KIT_VIEWS.length - 1, step: 1, default: 0, options: KIT_VIEWS },
  { id: 'space.tracker', label: 'Channel pan', group: 'Space', min: 0, max: TRACKER_PANS.length - 1, step: 1, default: 0, options: TRACKER_PANS },
];

export const spaceSpec = (id: string): ParamSpec | undefined => SPACE_PARAMS.find((p) => p.id === id);

/** Each engine's starting Space, by registry id: only what differs from the defaults above. Bass engines keep 4D off
 *  (the low end stays centred and still); drums keep the kick centre through the kit map and the mono band. */
export const PROFILES: Readonly<Record<string, SpaceValues>> = {
  'three-osc': { 'space.width': 1.35, 'space.spread': 0.5, 'space.chorus': 0.25, 'space.haas': 0.2, 'space.4d': 0.7 },
  wavetable: { 'space.width': 1.4, 'space.spread': 0.6, 'space.spreadMode': 1, 'space.chorus': 0.3, 'space.room': 0.22, 'space.path': 1, 'space.4d': 0.75 },
  vox: { 'space.double': 0.6, 'space.width': 1.3, 'space.spread': 0.3, 'space.room': 0.25, 'space.er': 0.25, 'space.path': 2, 'space.4d': 0.6 },
  pipip: { 'space.tracker': 2, 'space.width': 1.2, 'space.echo': 0.15, 'space.room': 0.12, 'space.4d': 0.6 },
  fm: { 'space.spread': 0.55, 'space.spreadMode': 2, 'space.chorus': 0.15, 'space.room': 0.22, 'space.echo': 0.1, 'space.4d': 0.7 },
  additive: { 'space.spread': 0.6, 'space.spreadMode': 2, 'space.chorus': 0.3, 'space.room': 0.25, 'space.path': 2, 'space.4d': 0.7 },
  drums: { 'space.kit': 1, 'space.width': 1.2, 'space.er': 0.35, 'space.room': 0.15, 'space.haas': 0, 'space.chorus': 0, 'space.spread': 0, 'space.4d': 0.35, 'space.pathBars': 3 },
  physical: { 'space.spread': 0.5, 'space.spreadMode': 2, 'space.room': 0.28, 'space.er': 0.3, 'space.4d': 0.6 },
  sampler: { 'space.spread': 0.4, 'space.width': 1.25, 'space.room': 0.18, 'space.4d': 0.55 },
  vocoder: { 'space.width': 1.4, 'space.chorus': 0.35, 'space.room': 0.2, 'space.4d': 0.65 },
  texture: { 'space.width': 1.6, 'space.panDepth': 0.3, 'space.panRate': 4, 'space.room': 0.2, 'space.path': 2, 'space.4d': 0.8, 'space.pathBars': 3 },
  sub37: { 'space.width': 1.1, 'space.chorus': 0.1, 'space.haas': 0.05, 'space.room': 0.08, 'space.er': 0.1, 'space.monoBass': 150, 'space.4d': 0 },
  // nemen: a caught sound played like a sampler, a little wider, a small room, slow 4D (the lofi wear stays centred).
  catcher: { 'space.width': 1.3, 'space.spread': 0.3, 'space.room': 0.2, 'space.4d': 0.4 },
  granular: { 'space.width': 1.5, 'space.spread': 0.6, 'space.spreadMode': 1, 'space.room': 0.3, 'space.echo': 0.15, 'space.path': 1, 'space.4d': 0.8 },
  'macro-osc': { 'space.width': 1.35, 'space.chorus': 0.2, 'space.room': 0.2, 'space.4d': 0.65 },
  resonator: { 'space.width': 1.35, 'space.er': 0.25, 'space.room': 0.3, 'space.path': 3, 'space.4d': 0.7 },
  // nature bed: an outdoor field, wide; it brings its own air, so a small room; slow, shallow 4D.
  nature: { 'space.width': 1.5, 'space.spread': 0.4, 'space.room': 0.1, 'space.4d': 0.35, 'space.pathBars': 3 },
};

/** The full starting values for an engine (defaults plus its profile). Unknown engines get the defaults. */
export function profileFor(engineId: string): SpaceValues {
  const out: SpaceValues = Object.fromEntries(SPACE_PARAMS.map((p) => [p.id, p.default]));
  return { ...out, ...(PROFILES[engineId] ?? {}) };
}

/** Each layer of a stack starts its 4D path at its own phase, so layered parts circle and trade places. */
export function layerPhase(engineId: string): number {
  let h = 0;
  for (const c of engineId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ((h % 360) / 360) * Math.PI * 2;
}
