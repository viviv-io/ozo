// Motion hosts (motors): named drivers that spin, scroll, orbit or pulse a layer over time.
// Inspired by live visual "Motion" hosts that map controls onto CG scenery — here they only move picture layers.

export const MOTOR_KINDS = ['spin', 'scroll', 'orbit', 'pulse'] as const;
export type MotorKind = (typeof MOTOR_KINDS)[number];

export interface Motor {
  id: string;
  name: string;
  kind: MotorKind;
  /** Cycles per second (kept gentle: 0..2). */
  rate: number;
  /** How far the motion goes, 0..1. */
  amount: number;
  /** Phase offset in turns, 0..1. */
  phase: number;
  /** Scroll / orbit axis preference. */
  axis?: 'x' | 'y' | 'both';
}

/** Where a layer sits after a motor runs at time t (seconds). */
export interface LayerTransform {
  rotate: number;
  tx: number;
  ty: number;
  scale: number;
  opacityMul: number;
}

export const IDENTITY: LayerTransform = { rotate: 0, tx: 0, ty: 0, scale: 1, opacityMul: 1 };

const TAU = Math.PI * 2;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const num = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

/** Build a motor with safe defaults. */
export function motor(partial: Partial<Motor> & Pick<Motor, 'id' | 'kind'>): Motor {
  const kind = MOTOR_KINDS.includes(partial.kind as MotorKind) ? partial.kind : 'spin';
  return {
    id: String(partial.id).slice(0, 48),
    name: (partial.name ?? kind).slice(0, 48),
    kind,
    rate: num(partial.rate ?? 0.12, 0, 2),
    amount: clamp01(partial.amount ?? 0.55),
    phase: clamp01(partial.phase ?? 0),
    axis: partial.axis === 'x' || partial.axis === 'y' || partial.axis === 'both' ? partial.axis : 'both',
  };
}

/** The stock motion hosts Ozomatic ships with. */
export const DEFAULT_MOTORS: readonly Motor[] = [
  motor({ id: 'spin-host', name: 'Spin host', kind: 'spin', rate: 0.08, amount: 0.7 }),
  motor({ id: 'scroll-host', name: 'Scroll host', kind: 'scroll', rate: 0.15, amount: 0.45, axis: 'x' }),
  motor({ id: 'orbit-host', name: 'Orbit host', kind: 'orbit', rate: 0.1, amount: 0.5, axis: 'both' }),
  motor({ id: 'pulse-host', name: 'Pulse host', kind: 'pulse', rate: 0.5, amount: 0.35 }),
];

/** Evaluate one motor at time t (seconds). Reduce Motion callers pass amount 0 or freeze t. */
export function motorAt(m: Motor, t: number): LayerTransform {
  const a = clamp01(m.amount);
  if (a <= 0 || m.rate <= 0) return IDENTITY;
  const turns = t * m.rate + m.phase;
  const ang = turns * TAU;
  switch (m.kind) {
    case 'spin':
      return { ...IDENTITY, rotate: ang * a };
    case 'scroll': {
      const u = ((turns % 1) + 1) % 1;
      const travel = (u * 2 - 1) * a;
      const ax = m.axis ?? 'x';
      return {
        ...IDENTITY,
        tx: ax === 'y' ? 0 : travel,
        ty: ax === 'x' ? 0 : travel * (ax === 'both' ? 0.6 : 1),
      };
    }
    case 'orbit': {
      const r = a * 0.35;
      const ax = m.axis ?? 'both';
      return {
        ...IDENTITY,
        tx: ax === 'y' ? 0 : Math.cos(ang) * r,
        ty: ax === 'x' ? 0 : Math.sin(ang) * r,
        rotate: ang * 0.25 * a,
      };
    }
    case 'pulse': {
      const w = 0.5 + 0.5 * Math.sin(ang);
      return { ...IDENTITY, scale: 1 + (w - 0.5) * a * 0.4, opacityMul: 0.65 + 0.35 * w };
    }
    default:
      return IDENTITY;
  }
}

/** Compose two transforms (motor over a base). */
export function composeTransform(base: LayerTransform, over: LayerTransform): LayerTransform {
  return {
    rotate: base.rotate + over.rotate,
    tx: base.tx + over.tx,
    ty: base.ty + over.ty,
    scale: base.scale * over.scale,
    opacityMul: base.opacityMul * over.opacityMul,
  };
}
