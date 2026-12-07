// The Holo looks the logo's powers borrow (pure, so the tests read them without a page).
import type { HoloParams } from '../../modules/holo/params';

const wrap = (v: number) => v - Math.floor(v);

/** The wild look: faster, saturated, scattered, refracting, the spectrum spun round. Pure. */
export function wildLook(p: HoloParams): HoloParams {
  return {
    ...p, hue: wrap(p.hue + 0.33), spread: Math.min(3, p.spread * 1.8 + 0.4), saturation: 1.3, smear: Math.min(1, p.smear + 0.3),
    refraction: 1, shimmer: 2.6, grain: Math.min(1, p.grain + 0.3), order: 0, reaction: 2, drift: 1.9, veil: Math.max(0.35, p.veil * 0.8),
  };
}
/** Reduce Motion's overload: a colour bloom only (nothing moves faster). Pure. */
export function bloomLook(p: HoloParams): HoloParams { return { ...p, saturation: Math.min(1.4, p.saturation + 0.3), hue: wrap(p.hue + 0.05) }; }
/** Freeze: the field holds still. Pure. */
export function stillLook(p: HoloParams): HoloParams { return { ...p, drift: 0, shimmer: 0.05, reaction: 0.15 }; }
