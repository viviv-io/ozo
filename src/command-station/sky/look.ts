// starfield sky: the look (everything the Look panel sets), the state library (iris state JSON, plus starfield's own
// shapes and an optional "sky" block), presets, and the mood nudges. Pure: no DOM beyond the mask image string.
import { blendLook, blendSignal, emotionById } from './iris/emotions';
import { DEFAULT_SHAPE, MASKS, maskImage, parseState, stateFilename, type IrisMask, type IrisShape, type IrisState } from './iris/states';
import type { EmotionLook, SignalProfile } from './iris/types';
import type { SkyMood } from './director';
import { CLASSIC_DEFAULT as C } from './classic/classic';

// ---------------------------------------------------------------- shapes
/** starfield's own masks, beside iris-lab's (eye, ellipse, torus ring, helix, segmented pillar). */
export const STAR_MASKS = ['wormhole', 'event-horizon', 'star-gate', 'galaxy-arm'] as const;
export type StarMask = (typeof STAR_MASKS)[number];
export type SkyMask = IrisMask | StarMask;
export const SKY_MASKS: readonly SkyMask[] = [...MASKS, ...STAR_MASKS];
export const MASK_LABEL: Record<SkyMask, string> = {
  none: 'Full sky', eye: 'Eye', ellipse: 'Ellipse', torus: 'Torus ring', helix: 'Helix', 'segmented-pillar': 'Segmented pillar',
  wormhole: 'Wormhole throat', 'event-horizon': 'Event-horizon ring', 'star-gate': 'Star-gate', 'galaxy-arm': 'Spiral galaxy arm',
};
export type SkyShape = Omit<IrisShape, 'mask'> & { mask: SkyMask };
export const isStarMask = (m: unknown): m is StarMask => STAR_MASKS.includes(m as StarMask);

/** The CSS mask image for a shape: iris-lab's for its masks, starfield's own geometry for the rest (same 100×50 box,
 *  same blur for softness, so size, position, arch and softness work the same way). */
export function skyMaskImage(shape: SkyShape): string {
  if (!isStarMask(shape.mask)) return maskImage(shape as IrisShape);
  let geo = '';
  const hole = shape.ringHole, arch = shape.arch;
  if (shape.mask === 'wormhole') {
    // A throat: nested ellipses squeezing toward a bright centre, as a funnel seen at an angle.
    geo = Array.from({ length: 7 }, (_, i) => {
      const k = 1 - i / 7; const rx = 44 * k, ry = 19 * k * (0.5 + 0.5 * k);
      return `<ellipse cx="50" cy="${(25 - (1 - k) * arch * 0.18).toFixed(2)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" fill="none" stroke="black" stroke-width="${(1.2 + 2.4 * k).toFixed(2)}"/>`;
    }).join('') + '<circle cx="50" cy="25" r="3.5"/>';
  } else if (shape.mask === 'event-horizon') {
    // A thin bright ring with a dark centre, flattened like a disk seen edge-on, and its lensed far side arching over.
    const rx = 30 + 12 * hole, ry = 6 + 6 * hole;
    geo = `<ellipse cx="50" cy="25" rx="${rx}" ry="${ry}" fill="none" stroke="black" stroke-width="${shape.helixThickness}"/>` +
      `<path d="M${50 - rx * 0.62} 25A${rx * 0.62} ${12 + arch * 0.25} 0 0 1 ${50 + rx * 0.62} 25" fill="none" stroke="black" stroke-width="${(shape.helixThickness * 0.7).toFixed(2)}"/>`;
  } else if (shape.mask === 'star-gate') {
    // A ring of segments (chevrons) round an open middle.
    const n = shape.segments + 4, R = 21, r = 21 * hole;
    geo = Array.from({ length: n }, (_, i) => {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1 - shape.segmentGap) / n) * Math.PI * 2;
      const p = (a: number, rr: number) => `${(50 + Math.cos(a) * rr * 2).toFixed(2)} ${(25 + Math.sin(a) * rr).toFixed(2)}`;
      return `<path d="M${p(a0, R)}L${p(a1, R)}L${p(a1, r)}L${p(a0, r)}Z"/>`;
    }).join('');
  } else {
    // A spiral arm: a log spiral swept from the core, thinning as it leaves.
    const turns = shape.helixTurns * 0.5, steps = 80;
    const pts = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps, a = t * turns * Math.PI * 2, r = 2 + 20 * t ** 1.2;
      return `${i ? 'L' : 'M'}${(50 + Math.cos(a) * r * 2).toFixed(2)} ${(25 + Math.sin(a) * r).toFixed(2)}`;
    }).join('');
    geo = `<path d="${pts}" fill="none" stroke="black" stroke-width="${shape.helixThickness * 1.6}" stroke-linecap="round"/><circle cx="50" cy="25" r="5"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" preserveAspectRatio="none"><filter id="b" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="${shape.softness}"/></filter><g filter="url(#b)">${geo}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

// ---------------------------------------------------------------- the look
export type Overlay = 'gravity' | 'calm' | 'none';
export type MoodChoice = 'auto' | 'idle' | 'thinking' | 'listening' | 'waiting' | 'done' | 'error';
/** Everything the Look panel sets that is not the iris state itself. Names follow the native Look (Look.swift). */
export interface SkyLook {
  overlay: Overlay;       // the starfield on top of iris: gravity bodies, calm drift, or iris alone
  mood: MoodChoice;       // auto: the attention moods drive iris
  speed: number;          // 0..2
  intensity: number;      // 0..1, the stars and bodies
  iris: number;           // 0..1, how strongly iris shows under the stars
  hue: number;            // 0..1
  ripple: number; comets: number; haze: number;      // 0..1
  bodies: number;         // 1..3
  gravity: number;        // 0.2..2
  mergeRate: number;      // 0..2
  emission: number; quasars: number;                  // 0..1
  tint: number;           // 0.35..0.95, the glass
  blur: number;           // px
  performance: boolean;   // sky off, still marker
  // The wormhole options (6 Dec 2026, "make these spiral rippl meld, kaleidoscope"): all off by default, so the
  // states saved before them (Nebula Glass among them) look exactly as they did.
  spiral: number;         // 0..1, ripples run out along log-spiral arms, phase-locked to iris's breathing
  meld: number;           // 0..1, the two wormholes merge and separate on a long cycle, arms blending into purple
  kaleido: number;        // 0 off, 6..12 mirror segments, turning slowly
}
export const DEFAULT_LOOK: SkyLook = {
  overlay: 'gravity', mood: 'auto', speed: 0.5, intensity: 0.9, iris: 0.7, hue: 0.2, ripple: 0.7, comets: 0.5, haze: 0.7,
  bodies: 2, gravity: 1, mergeRate: 1, emission: 0.6, quasars: 0.4, tint: 0.65, blur: 14, performance: false,
  spiral: 0, meld: 0, kaleido: 0,
};
const RANGE: Partial<Record<keyof SkyLook, [number, number]>> = {
  speed: [0, 2], intensity: [0, 1], iris: [0, 1], hue: [0, 1], ripple: [0, 1], comets: [0, 1], haze: [0, 1], bodies: [1, 3],
  gravity: [0.2, 2], mergeRate: [0, 2], emission: [0, 1], quasars: [0, 1], tint: [0.35, 0.95], blur: [0, 40],
  spiral: [0, 1], meld: [0, 1], kaleido: [0, 12],
};
/** Read a look from anything (saved JSON, native setLook): unknown fields dropped, numbers clamped, glass ≥ 0.35. */
export function readLook(raw: unknown, base: SkyLook = DEFAULT_LOOK): SkyLook {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: SkyLook = { ...base };
  for (const [k, [lo, hi]] of Object.entries(RANGE) as [keyof SkyLook, [number, number]][]) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) (out as unknown as Record<string, number>)[k] = Math.min(hi, Math.max(lo, v));
  }
  if (o.overlay === 'gravity' || o.overlay === 'calm' || o.overlay === 'none') out.overlay = o.overlay;
  if (typeof o.mood === 'string' && (o.mood === 'auto' || emotionById(o.mood))) out.mood = o.mood as MoodChoice;
  if (typeof o.performance === 'boolean') out.performance = o.performance;
  return out;
}

// ---------------------------------------------------------------- state files
/** An iris state (iris-lab's version-1 JSON), with starfield's masks allowed and an optional sky look. */
export interface SkyState extends Omit<IrisState, 'shape'> {
  shape: SkyShape;
  sky?: Partial<SkyLook>;
  /** What was on screen with the mood nudge applied (for a page without attention moods, e.g. an ozo background). */
  live?: { look: EmotionLook; signal: SignalProfile; mood: SkyMood };
  /** The glass the state was seen through, as a record (CSS values: strings and numbers only). */
  glass?: Record<string, unknown>;
  /** Where else it could be used ("ozo background"). */
  candidate?: string[];
  notes?: string;
}
/** A plain JSON record: nested objects of strings, numbers and booleans, nothing else. */
function plain(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return v.slice(0, 400);
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (v && typeof v === 'object' && !Array.isArray(v) && depth < 4) return Object.fromEntries(Object.entries(v).slice(0, 40).map(([k, x]) => [k, plain(x, depth + 1)]).filter(([, x]) => x !== undefined));
  return undefined;
}

/** Validate a state file. iris-lab's parser checks everything; starfield masks are checked as 'none' then restored. */
export function parseSkyState(value: unknown): SkyState {
  const o = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const shape = (o.shape && typeof o.shape === 'object' ? o.shape : {}) as Record<string, unknown>;
  const star = isStarMask(shape.mask) ? shape.mask : null;
  const base = parseState(star ? { ...o, shape: { ...shape, mask: 'none' } } : o);
  const out: SkyState = { ...base, shape: { ...base.shape, mask: star ?? base.shape.mask } };
  if (o.sky && typeof o.sky === 'object') {
    const full = readLook(o.sky);
    out.sky = Object.fromEntries(Object.keys(o.sky as object).filter((k) => k in full).map((k) => [k, full[k as keyof SkyLook]])) as Partial<SkyLook>;
  }
  const live = o.live as Record<string, unknown> | undefined;
  if (live && typeof live === 'object') {
    const v = parseState({ ...base, shape: { ...base.shape, mask: 'none' }, look: live.look, signal: live.signal });
    const mood = (['idle', 'waiting', 'listening', 'done'] as const).find((m) => m === live.mood) ?? 'idle';
    out.live = { look: v.look, signal: v.signal, mood };
  }
  const glass = plain(o.glass); if (glass && typeof glass === 'object') out.glass = glass as Record<string, unknown>;
  if (Array.isArray(o.candidate)) out.candidate = o.candidate.filter((c): c is string => typeof c === 'string').slice(0, 10);
  if (typeof o.notes === 'string') out.notes = o.notes.slice(0, 2000);
  return out;
}
export const stateJson = (s: SkyState) => `${JSON.stringify(s, null, 2)}\n`;
export const stateFile = (name: string) => stateFilename(name);

/** The state the sky starts from when none was chosen: iris's Idle with the full-sky shape. */
export function emotionState(id = 'idle'): SkyState {
  const e = emotionById(id) ?? emotionById('idle')!;
  return { version: 1, name: e.name, emotionId: e.id, blendSeconds: e.blendSeconds, shape: { ...DEFAULT_SHAPE, centerY: 50 }, look: e.look, signal: e.signal };
}

// ---------------------------------------------------------------- presets
export interface Preset { id: string; name: string; state: SkyState | null; look: Partial<SkyLook> }
/** Calm (the drift the owner loved) and Gravity (the native default), beside the three purple states. */
export const BUILTIN_PRESETS: Preset[] = [
  // starfield classic (classic/): the native shell's gravity background, frozen; iris off, the stars and bodies alone.
  { id: 'classic', name: 'starfield classic', state: null, look: { overlay: C.mode, iris: 0, speed: C.speed, intensity: C.intensity, hue: C.hue, ripple: C.ripple, comets: C.comets, haze: C.haze, bodies: C.bodies, gravity: C.gravity, mergeRate: C.mergeRate, emission: C.emission, quasars: C.quasars, tint: 0.65, blur: 14 } },
  { id: 'gravity', name: 'Gravity', state: null, look: { overlay: 'gravity', speed: 0.5, intensity: 0.9, hue: 0.2, iris: 0.6, tint: 0.65, blur: 14, bodies: 2, gravity: 1, mergeRate: 1, emission: 0.6, quasars: 0.4 } },
  { id: 'calm', name: 'Calm', state: null, look: { overlay: 'calm', speed: 0.3, intensity: 0.9, hue: 0.2, iris: 0.35, tint: 0.65, blur: 14, comets: 0.3 } },
];
export const stateToPreset = (s: SkyState): Preset => ({ id: stateFile(s.name).replace(/\.json$/, ''), name: s.name, state: s, look: s.sky ?? {} });

// ---------------------------------------------------------------- moods
/** How each attention mood nudges the chosen look: how far toward that emotion (0 none), and its signal. Waiting
 *  warms the colour; listening goes bright and attentive; done melds toward the Done look, then lets go. */
export const MOOD_PULL: Record<SkyMood, number> = { idle: 0, waiting: 0.38, listening: 0.32, done: 0.6 };
export function moodLook(base: EmotionLook, mood: SkyMood): EmotionLook {
  const pull = MOOD_PULL[mood];
  if (!pull) return base;
  const to = emotionById(mood)!.look;
  // Waiting warms toward the spectrum's own pink and amber (iris's amber would grey a violet palette on the way).
  return blendLook(base, mood === 'waiting' ? { ...to, palette: WARM } : to, pull);
}
const WARM: [string, string, string] = ['#ff8fd6', '#ffd59a', '#ff8fd6'];
export function moodSignal(base: SignalProfile, mood: SkyMood): SignalProfile {
  const pull = MOOD_PULL[mood];
  if (!pull) return base;
  return blendSignal(base, emotionById(mood)!.signal, Math.min(1, pull * 1.6));
}

/** The wormhole options (6 Dec 2026, "make these spiral rippl meld, kaleidoscope"): each changes only the wormholes,
 *  over the gravity look. Spiral Ripple is the default option; the meld ones also bring in the Orchid Meld iris. */
export const WORMHOLE_DEFAULT = 'spiral-ripple';
export function wormholePresets(states: readonly SkyState[]): Preset[] {
  const orchid = states.find((s) => s.name === 'Orchid Meld') ?? null;
  const W: Partial<SkyLook> = { overlay: 'gravity', bodies: 2 };
  return [
    { id: 'spiral-ripple', name: 'Spiral Ripple', state: null, look: { ...W, spiral: 1, ripple: 0.85, meld: 0, kaleido: 0 } },
    { id: 'meld', name: 'Meld', state: orchid, look: { ...W, spiral: 0.35, ripple: 0.7, meld: 1, kaleido: 0, quasars: 0.2 } },
    { id: 'kaleidoscope', name: 'Kaleidoscope', state: null, look: { ...W, spiral: 0.5, ripple: 0.75, meld: 0, kaleido: 8 } },
    { id: 'wormhole-dream', name: 'Wormhole Dream (all three)', state: orchid, look: { ...W, spiral: 1, ripple: 0.8, meld: 1, kaleido: 6, quasars: 0.2 } },
  ];
}
