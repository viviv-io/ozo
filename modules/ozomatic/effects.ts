// Image effects for Ozomatic layers: mirror, kaleidoscope, and repeating / tiling.
// folof already has kaleido (and gains mirror + tile nodes); these ids stay portable for the mixer core.

export const EFFECT_KINDS = ['none', 'mirror', 'kaleido', 'tile'] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

export interface EffectSpec {
  kind: EffectKind;
  /** Kaleido wedges (2..16), tile repeats (1..12), or mirror mode (0 = x, 1 = y, 2 = both). */
  amount: number;
}

export function effect(kind: EffectKind = 'none', amount = 0): EffectSpec {
  const k = EFFECT_KINDS.includes(kind) ? kind : 'none';
  if (k === 'none') return { kind: 'none', amount: 0 };
  if (k === 'kaleido') return { kind: k, amount: Math.max(2, Math.min(16, Math.round(amount || 6))) };
  if (k === 'tile') return { kind: k, amount: Math.max(1, Math.min(12, Math.round(amount || 3))) };
  return { kind: 'mirror', amount: Math.max(0, Math.min(2, Math.round(amount || 0))) };
}

export const MIRROR_AXES = ['X', 'Y', 'Both'] as const;

/** Sample a unit UV after an effect. uv in 0..1; returns a UV still in 0..1 (tile wraps; mirror folds). */
export function mapUv(uv: { x: number; y: number }, spec: EffectSpec): { x: number; y: number } {
  let { x, y } = uv;
  if (spec.kind === 'none') return { x, y };
  if (spec.kind === 'mirror') {
    const mode = Math.round(spec.amount);
    if (mode === 0 || mode === 2) x = x < 0.5 ? x * 2 : 2 - x * 2;
    if (mode === 1 || mode === 2) y = y < 0.5 ? y * 2 : 2 - y * 2;
    return { x: clamp01(x), y: clamp01(y) };
  }
  if (spec.kind === 'tile') {
    const n = Math.max(1, spec.amount);
    return { x: fract(x * n), y: fract(y * n) };
  }
  // kaleido: fold angle into n wedges around centre (same idea as folof's kaleido helper)
  const n = Math.max(2, spec.amount);
  const cx = x * 2 - 1, cy = y * 2 - 1;
  const r = Math.hypot(cx, cy);
  let a = Math.atan2(cy, cx);
  const w = (Math.PI * 2) / n;
  a = Math.abs(((a % w) + w) % w - w * 0.5);
  return { x: clamp01(Math.cos(a) * r * 0.5 + 0.5), y: clamp01(Math.sin(a) * r * 0.5 + 0.5) };
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const fract = (n: number) => n - Math.floor(n);

export const EFFECT_LINES: Record<EffectKind, string> = {
  none: 'No fold — the picture as it is.',
  mirror: 'Mirror across X, Y, or both — Photomatic-style flips.',
  kaleido: 'Fold into mirrored wedges — mandalas from any still.',
  tile: 'Repeat the picture over and over across the frame.',
};
