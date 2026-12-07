// The stream's autopilot: when nobody has touched a steering control for a while (default 2 minutes), it steers the
// stream itself, smoothly, and any manual touch hands control straight back.
//   - It plays the genre blend (blend.ts) even when the blend is off, within the blend's own genres, moving at half
//     speed: the server hands the pages the blend with `on` set while the autopilot steers (`steeredBlend`).
//   - The pages ride folof's drift on the music's energy (longer holds when it is quiet, shorter when it is busy), and
//     let a pinned Holo look go so the looks meld on by themselves (src/pages/broadcast/engine.ts).
//   - Overlays stay as they are: they switch on and off at once, and the autopilot never cuts.
// Touches: folof's control channel (any line not from the autopilot: the starfield dashboard, a shell, a chat session's
// steer), the blend and card controls, a Streams page change or owner command, and the station's owner chat commands.
// Whose turn it is follows from the last touch and the settings alone (`steering`), so a restart starts the clock again.
// This file is pure (pages and the server both read it); the server's one autopilot and its routes are in pilot.ts.

export interface AutopilotSettings {
  /** The autopilot may take over at all. */
  on: boolean;
  /** Minutes without a touch before it takes over (0.5 to 60). */
  afterMin: number;
  /** It plays the genre blend while it steers. */
  blend: boolean;
  /** It rides folof's drift on the music's energy. */
  folof: boolean;
  /** It lets a pinned Holo look go, so the looks meld on by themselves. */
  scenes: boolean;
}
export const DEFAULT_AUTOPILOT: AutopilotSettings = { on: true, afterMin: 2, blend: true, folof: true, scenes: true };

/** A patch from the panels, checked; unknown keys and bad values are dropped. Pure (tested). */
export function cleanSettings(raw: unknown, base: AutopilotSettings = DEFAULT_AUTOPILOT): AutopilotSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, o = { ...base };
  for (const k of ['on', 'blend', 'folof', 'scenes'] as const) if (typeof r[k] === 'boolean') o[k] = r[k] as boolean;
  if (typeof r.afterMin === 'number' && Number.isFinite(r.afterMin)) o.afterMin = Math.min(60, Math.max(0.5, Math.round(r.afterMin * 2) / 2));
  return o;
}

export interface Steering {
  /** Who steers now. */
  who: 'you' | 'autopilot';
  /** ms: since when (the autopilot: when it took over; you: your last touch). */
  since: number;
  /** ms: when the autopilot takes over if nobody touches anything (null: it won't, it is off). */
  takesOverAt: number | null;
  /** What touched last ('folof dashboard', 'blend', 'streams', 'chat owner'…), or null since the start. */
  lastFrom: string | null;
}

/** Who steers, from the last touch, the settings and the time. Pure (tested). */
export function steering(s: AutopilotSettings, lastTouch: number, lastFrom: string | null, now: number): Steering {
  if (!s.on) return { who: 'you', since: lastTouch, takesOverAt: null, lastFrom };
  const at = lastTouch + s.afterMin * 60_000;
  return now >= at ? { who: 'autopilot', since: at, takesOverAt: null, lastFrom } : { who: 'you', since: lastTouch, takesOverAt: at, lastFrom };
}

/** The blend the pages play while the autopilot steers: on, and half as quick (holds ×1.5, capped). Pure (tested). */
export function steeredBlend<T extends { settings: { on: boolean; minBars: number; maxBars: number; engine?: string } }>(v: T, s: AutopilotSettings, who: Steering['who']): T {
  if (who !== 'autopilot' || !s.blend || v.settings.on) return v;
  // a blend that was off: the decks play Generate now, so the autopilot's blend does too (no engine crossfade)
  const min = Math.min(256, Math.round(v.settings.minBars * 1.5)), max = Math.min(512, Math.max(min, Math.round(v.settings.maxBars * 1.5)));
  return { ...v, settings: { ...v.settings, on: true, minBars: min, maxBars: max, ...(v.settings.engine ? { engine: 'generate' } : {}) } };
}

/** The page's ride: folof drift hold (seconds) from the music's energy (0..1, smoothed): 120 s when quiet, 45 s when
 *  busy. Pure (tested). */
export const rideHold = (energy: number): number => Math.round(120 - 75 * Math.min(1, Math.max(0, energy)));

/** What the pages hear with the blend (GET /api/broadcast/blend?play=1) while the autopilot steers; null: you steer. */
export interface PilotNow { folof: boolean; scenes: boolean }

interface Drift { on: boolean; looks: { id: string; weight: number }[]; follow: boolean; hold: number }
interface DriftAsk { on?: boolean; replace?: boolean; weights?: Record<string, number>; follow?: boolean; hold?: number }
/** The autopilot takes folof's drift: on, following the music's sections, over the running set (or `fallback`, the
 *  loved looks, when there is none). Pure (tested). */
export function rideStart(d: Drift, fallback: readonly string[]): DriftAsk {
  if (d.on) return { follow: true };
  const ids = d.looks.length ? null : fallback;
  return { on: true, follow: true, ...(ids ? { replace: true, weights: Object.fromEntries(ids.map((id) => [id, 1])) } : {}) };
}
/** Puts the drift back as it was before the autopilot took it. Pure (tested). */
export function rideBack(d: Drift): DriftAsk {
  return { on: d.on, follow: d.follow, hold: d.hold, replace: true, weights: Object.fromEntries(d.looks.map((l) => [l.id, l.weight])) };
}
