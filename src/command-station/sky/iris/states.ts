import { emotionById } from './emotions';
import type { EmotionLook, SignalProfile } from './types';

export const MASKS = ['none', 'eye', 'ellipse', 'torus', 'helix', 'segmented-pillar'] as const;
export type IrisMask = typeof MASKS[number];

export function isIrisMask(value: unknown): value is IrisMask {
  return MASKS.some(mask => mask === value);
}

export interface IrisShape {
  mask: IrisMask;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  softness: number;
  arch: number;
  opacity: number;
  ringHole: number;
  helixTurns: number;
  helixThickness: number;
  segments: number;
  segmentGap: number;
}

export interface IrisState {
  version: 1;
  name: string;
  emotionId: string;
  blendSeconds: number;
  shape: IrisShape;
  look: EmotionLook;
  signal: SignalProfile;
}

export const DEFAULT_SHAPE: IrisShape = {
  mask: 'none', width: 96, height: 56, centerX: 50, centerY: 67,
  softness: 2.2, arch: 31, opacity: 1,
  ringHole: 0.5, helixTurns: 3, helixThickness: 3, segments: 5, segmentGap: 0.2,
};

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function number(value: unknown, label: string, min = -10, max = 10): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} must be between ${min} and ${max}`);
  }
  return value;
}

function integer(value: unknown, label: string, min: number, max: number): number {
  const result = number(value, label, min, max);
  if (!Number.isInteger(result)) throw new Error(`${label} must be a whole number`);
  return result;
}

/** Validate project files before passing their values to CSS and WebGL. */
export function parseState(value: unknown): IrisState {
  const state = object(value, 'State');
  if (state.version !== 1) throw new Error('Unsupported state version');
  if (typeof state.name !== 'string' || !state.name.trim() || state.name.length > 100) throw new Error('State needs a name (up to 100 characters)');
  if (typeof state.emotionId !== 'string' || !emotionById(state.emotionId)) throw new Error('Unknown emotion');
  const shape = object(state.shape, 'Shape');
  if (!isIrisMask(shape.mask)) throw new Error('Unknown mask');
  const look = object(state.look, 'Look');
  if (!Array.isArray(look.palette) || look.palette.length !== 3 ||
      !look.palette.every(c => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c))) {
    throw new Error('Palette must contain three six-digit hex colours');
  }
  const signal = object(state.signal, 'Signal');
  const bands = object(signal.bands, 'Signal bands');
  return {
    version: 1, name: state.name.trim(), emotionId: state.emotionId,
    blendSeconds: number(state.blendSeconds, 'Blend', 0.1, 10),
    shape: {
      mask: shape.mask, width: number(shape.width, 'Width', 10, 100),
      height: number(shape.height, 'Height', 10, 100),
      centerX: number(shape.centerX, 'Horizontal position', 0, 100),
      centerY: number(shape.centerY, 'Vertical position', 0, 100),
      softness: number(shape.softness, 'Softness', 0, 8),
      arch: number(shape.arch, 'Arch', 1, 50),
      opacity: number(shape.opacity, 'Opacity', 0, 1),
      ringHole: number(shape.ringHole === undefined ? DEFAULT_SHAPE.ringHole : shape.ringHole, 'Ring opening', 0.1, 0.8),
      helixTurns: integer(shape.helixTurns === undefined ? DEFAULT_SHAPE.helixTurns : shape.helixTurns, 'Helix turns', 1, 6),
      helixThickness: number(shape.helixThickness === undefined ? DEFAULT_SHAPE.helixThickness : shape.helixThickness, 'Strand thickness', 0.5, 7),
      segments: integer(shape.segments === undefined ? DEFAULT_SHAPE.segments : shape.segments, 'Segments', 2, 12),
      segmentGap: number(shape.segmentGap === undefined ? DEFAULT_SHAPE.segmentGap : shape.segmentGap, 'Segment gap', 0, 0.75),
    },
    look: {
      palette: [look.palette[0], look.palette[1], look.palette[2]],
      zoom: number(look.zoom, 'Zoom'), rotation: number(look.rotation, 'Rotation'),
      swirl: number(look.swirl, 'Swirl'), decay: number(look.decay, 'Decay'),
      waveAmp: number(look.waveAmp, 'Wave amplitude'), glow: number(look.glow, 'Glow'),
      speed: number(look.speed, 'Speed'), saturation: number(look.saturation, 'Saturation'),
      contrast: number(look.contrast, 'Contrast'), vignette: number(look.vignette, 'Vignette'),
      mirror: number(look.mirror, 'Mirror'), tunnel: number(look.tunnel, 'Tunnel'),
      scope: number(look.scope, 'Scope'), torus: number(look.torus, 'Torus'),
    },
    signal: {
      energy: number(signal.energy, 'Energy', 0, 1),
      pulseRate: number(signal.pulseRate, 'Pulse rate', 0.05, 4),
      pulseIrregularity: number(signal.pulseIrregularity, 'Irregularity', 0, 1),
      pulseStrength: number(signal.pulseStrength, 'Pulse strength', 0, 1),
      pulseDecay: number(signal.pulseDecay, 'Pulse decay', 0, 10),
      bands: {
        bass: number(bands.bass, 'Bass', 0, 1), low: number(bands.low, 'Low', 0, 1),
        mid: number(bands.mid, 'Mid', 0, 1), high: number(bands.high, 'High', 0, 1),
      },
      shimmer: number(signal.shimmer, 'Shimmer', 0, 1),
      flicker: number(signal.flicker, 'Flicker', 0, 1),
    },
  };
}

export function maskImage(shape: IrisShape): string {
  if (shape.mask === 'none') return 'none';
  let geometry: string;
  if (shape.mask === 'eye') {
    geometry = `<path d="M6 25Q50 ${25 - shape.arch} 94 25Q50 ${25 + shape.arch} 6 25Z"/>`;
  } else if (shape.mask === 'ellipse') {
    geometry = '<ellipse cx="50" cy="25" rx="44" ry="19"/>';
  } else if (shape.mask === 'torus') {
    const rx = 44 * shape.ringHole, ry = 19 * shape.ringHole;
    geometry = `<path fill-rule="evenodd" d="M6 25a44 19 0 1 0 88 0a44 19 0 1 0 -88 0 M${50 - rx} 25a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z"/>`;
  } else if (shape.mask === 'helix') {
    const steps = shape.helixTurns * 24;
    const strand = (sign: number) => Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      const x = 6 + 88 * t;
      const y = 25 + sign * 17 * Math.sin(t * shape.helixTurns * Math.PI * 2);
      return `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`;
    }).join('');
    const rungs = Array.from({ length: shape.helixTurns * 2 }, (_, i) => {
      const t = (i + 0.5) / (shape.helixTurns * 2);
      const x = (6 + 88 * t).toFixed(2);
      const y = 17 * Math.sin(t * shape.helixTurns * Math.PI * 2);
      return `<path d="M${x} ${(25 - y).toFixed(2)}L${x} ${(25 + y).toFixed(2)}"/>`;
    }).join('');
    geometry = `<g fill="none" stroke="black" stroke-width="${shape.helixThickness}" stroke-linecap="round"><path d="${strand(1)}"/><path d="${strand(-1)}"/>${rungs}</g>`;
  } else {
    const slot = 42 / shape.segments;
    const gap = slot * shape.segmentGap;
    geometry = Array.from({ length: shape.segments }, (_, i) =>
      `<rect x="15" y="${(4 + i * slot + gap / 2).toFixed(3)}" width="70" height="${(slot - gap).toFixed(3)}" rx="2"/>`,
    ).join('');
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" preserveAspectRatio="none"><filter id="b" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="${shape.softness}"/></filter><g filter="url(#b)">${geometry}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

export function stateFilename(name: string): string {
  return `${name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'iris-state'}.json`;
}
