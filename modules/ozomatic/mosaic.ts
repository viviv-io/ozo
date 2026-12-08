// Beat mosaic choreography (pure): 2×2 cells flip on beat; one takes over fullscreen on the bar, then returns.
import { EFFECT_KINDS, effect, type EffectKind, type EffectSpec } from './effects';

export const MOSAIC_CELLS = 4 as const;
export type MosaicEffect = EffectSpec;

export interface MosaicCell {
  id: string;
  lookId: string;
  label: string;
  effect: MosaicEffect;
}

export type MosaicMode = 'grid' | 'hero';

export interface MosaicState {
  cells: MosaicCell[];
  /** Which cell is lit / flipping this beat (0..3). */
  focus: number;
  /** Hero cell when mode is hero; -1 in grid. */
  hero: number;
  mode: MosaicMode;
  /** 0..1 progress of the current hero takeover (in) or release (out). */
  heroT: number;
  /** Flip phase 0..1 for the focused cell's 3D flip. */
  flipT: number;
  /** Last features used for UI. */
  onset: number;
  level: number;
}

export function mosaicCells(looks: { id: string; name: string }[]): MosaicCell[] {
  const picks = looks.slice(0, MOSAIC_CELLS);
  while (picks.length < MOSAIC_CELLS && looks[0]) picks.push(looks[picks.length % looks.length]!);
  const fx: EffectKind[] = ['none', 'mirror', 'kaleido', 'tile'];
  return picks.map((l, i) => ({
    id: `m${i}`,
    lookId: l.id,
    label: l.name,
    effect: effect(fx[i] ?? 'none', fx[i] === 'kaleido' ? 6 : fx[i] === 'tile' ? 4 : fx[i] === 'mirror' ? 0 : 0),
  }));
}

export function emptyMosaic(cells: MosaicCell[]): MosaicState {
  return { cells, focus: 0, hero: -1, mode: 'grid', heroT: 0, flipT: 0, onset: 0, level: 0 };
}

export interface MosaicDrive {
  /** Onset 0..1 this frame. */
  onset: number;
  level: number;
  /** Beat count from audio clock when known; null = onset-only. */
  beat?: number | null;
  /** Bar phase 0..1 when known. */
  barPhase?: number | null;
  dt: number;
  reduceMotion?: boolean;
}

/** Advance mosaic: beat flips focus; bar / strong onset starts hero takeover; hero holds then returns. */
export function stepMosaic(s: MosaicState, d: MosaicDrive): MosaicState {
  const next = { ...s, cells: s.cells.map((c) => ({ ...c, effect: { ...c.effect } })), onset: d.onset, level: d.level };
  const slow = d.reduceMotion ? 0.35 : 1;

  // Flip animation eases out
  if (next.flipT > 0) next.flipT = Math.max(0, next.flipT - d.dt * 2.2 * slow);

  if (next.mode === 'hero') {
    // Hold then ease out
    if (next.heroT < 1) next.heroT = Math.min(1, next.heroT + d.dt * 1.6 * slow);
    else {
      // stay ~1.2s at full then release
      next.heroT = Math.min(2.4, next.heroT + d.dt * slow);
      if (next.heroT >= 2.2) {
        next.mode = 'grid';
        next.hero = -1;
        next.heroT = 0;
      }
    }
    return next;
  }

  // Enter hero on strong onset or near bar
  const barHit = d.barPhase != null && d.barPhase < 0.08 && d.onset > 0.25;
  const slam = d.onset > 0.72;
  if ((barHit || slam) && next.heroT === 0) {
    next.mode = 'hero';
    next.hero = next.focus;
    next.heroT = 0.01;
    next.flipT = 1;
    return next;
  }

  // Flip focus on medium onset
  if (d.onset > 0.35 && next.flipT < 0.15) {
    next.focus = (next.focus + 1) % Math.max(1, next.cells.length);
    next.flipT = 1;
  }

  return next;
}

export function setCellEffect(s: MosaicState, cellId: string, kind: EffectKind, amount?: number): MosaicState {
  return {
    ...s,
    cells: s.cells.map((c) => c.id === cellId
      ? { ...c, effect: effect(kind, amount ?? (kind === 'kaleido' ? 6 : kind === 'tile' ? 4 : 0)) }
      : c),
  };
}

export function setCellLook(s: MosaicState, cellId: string, lookId: string, label: string): MosaicState {
  return {
    ...s,
    cells: s.cells.map((c) => c.id === cellId ? { ...c, lookId, label } : c),
  };
}

export { EFFECT_KINDS };
