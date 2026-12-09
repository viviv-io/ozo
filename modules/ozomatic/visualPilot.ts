// Compact Streams visual pilot: cycle / stutter on-air looks and the autopilot "change often" patch.
// Pure — the panel posts; this only decides what to do next.

export interface VisualLook { id: string; name: string }

export type VisualCutMode = 'rotate' | 'cut' | 'stutter';

export interface VisualPilotState {
  on: boolean;
  mode: VisualCutMode;
  /** Seconds between ordinary cut/rotate steps. */
  everySec: number;
  /** Looks in the cut pool (on-air). */
  pool: string[];
  /** Current look id, or null for station rotation. */
  current: string | null;
  /** Remaining stutter flips. */
  stutterLeft: number;
  /** Seconds since last change. */
  since: number;
}

export function emptyVisualPilot(pool: string[] = [], current: string | null = null): VisualPilotState {
  return { on: false, mode: 'cut', everySec: 8, pool: [...pool], current, stutterLeft: 0, since: 0 };
}

/** Autopilot settings patch: everything on, takes over soon, moves often. */
export const CHANGE_OFTEN_AUTOPILOT = {
  on: true,
  afterMin: 0.5,
  blend: true,
  folof: true,
  scenes: true,
  stations: true,
  every: 2,
  everyStops: 2,
  hold: false,
} as const;

export function nextInPool(pool: string[], cur: string | null): string | null {
  if (!pool.length) return null;
  const i = cur ? pool.indexOf(cur) : -1;
  return pool[(i + 1) % pool.length]!;
}

export interface VisualDrive {
  dt: number;
  /** 0..1 inject for tests; omit for Math.random. */
  roll?: number;
  reduceMotion?: boolean;
}

/** Advance the pilot. When `look` is set, the panel should POST that look (null = rotation). */
export function stepVisualPilot(s: VisualPilotState, d: VisualDrive): { state: VisualPilotState; look?: string | null; changed: boolean } {
  if (!s.on || !s.pool.length) return { state: s, changed: false };
  const every = Math.max(1.5, s.everySec * (d.reduceMotion ? 1.6 : 1));
  let next: VisualPilotState = { ...s, since: s.since + d.dt, pool: [...s.pool] };
  const roll = d.roll ?? Math.random();

  if (next.mode === 'stutter' || next.stutterLeft > 0) {
    const gap = d.reduceMotion ? 0.45 : 0.18;
    if (next.since >= gap) {
      const look = nextInPool(next.pool, next.current);
      next = {
        ...next,
        current: look,
        since: 0,
        stutterLeft: Math.max(0, next.stutterLeft - 1),
        mode: next.stutterLeft - 1 <= 0 ? 'cut' : 'stutter',
      };
      return { state: next, look, changed: true };
    }
    return { state: next, changed: false };
  }

  if (next.since < every) return { state: next, changed: false };

  // Occasional stutter burst
  if (next.mode !== 'rotate' && roll < 0.22 && !d.reduceMotion) {
    const look = nextInPool(next.pool, next.current);
    next = {
      ...next,
      mode: 'stutter',
      stutterLeft: 3 + Math.floor(roll * 4),
      current: look,
      since: 0,
    };
    return { state: next, look, changed: true };
  }

  if (next.mode === 'rotate') {
    next = { ...next, current: null, since: 0 };
    return { state: next, look: null, changed: true };
  }

  const look = nextInPool(next.pool, next.current);
  next = { ...next, current: look, since: 0 };
  return { state: next, look, changed: true };
}

/** How long a look holds, in words: "8s", "1 min", "2 min". */
export function holdWords(sec: number): string {
  if (sec >= 60 && sec % 60 === 0) return sec === 60 ? '1 min' : `${sec / 60} min`;
  if (sec >= 60) return `${Math.round(sec / 6) / 10} min`;
  return `${sec}s`;
}

export function visualSummary(s: VisualPilotState): string {
  if (!s.on) return 'manual';
  if (s.mode === 'stutter' || s.stutterLeft > 0) return `stutter · ${s.stutterLeft} left`;
  const every = holdWords(s.everySec);
  if (s.mode === 'rotate') return `rotate · every ${every}`;
  return `auto cut · every ${every}`;
}
