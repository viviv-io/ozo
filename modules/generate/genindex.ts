// The Generate index (Staging/generate-index.json, written by Staging/gen_index.py) and the one rule on what may play.
// Rights come from Staging/credits.py: yours, licensed for use (inside new music only, never exported raw), shareable, unknown.

export type Rights = 'yours' | 'licensed for use' | 'shareable' | 'unknown';
export type Role = 'kick' | 'snare' | 'clap' | 'hat' | 'perc';

export interface Credit { library: string; pack: string; maker: string; original: string; rights: string; line: string }

export interface IndexRow {
  id: string;
  /** Project-relative path; audio is read through ozo's /api/audio?p=. */
  path: string;
  role: Role;
  kit: string;
  dirty?: boolean;
  credit: Credit;
  rights: Rights | string;
  /** May a capture write this file raw? Only for yours and shareable. */
  export: boolean;
  seconds?: number;
  peak_db?: number;
  rms_db?: number;
  centroid_hz?: number;
  /** Share of the spectrum above 8 kHz (0..1): the harsh-highs guard. */
  high?: number;
  tags?: string[];
  /** False for drums and noise (exempt from key fitting). */
  tonal?: boolean;
  /** Measured key (chroma against key profiles) and its confidence; low confidence is marked in key_note. */
  key?: { tonic: number; mode: string; name: string; r: number } | null;
  key_confidence?: number;
  key_note?: string;
  /** Set when the row must never play (unknown rights or source, missing, unreadable, too long). */
  exclude?: string;
}

export interface GenIndex {
  version: number;
  made: string;
  counts: { rows: number; playable: number; by_role: Record<string, number>; excluded: Record<string, number> };
  rows: IndexRow[];
}

export const PLAYABLE_RIGHTS: readonly string[] = ['yours', 'licensed for use', 'shareable'];

/** The only gate: a row plays when nothing excludes it, it has a credit line, and its rights allow it. */
export function canPlay(row: IndexRow): boolean {
  return !row.exclude && PLAYABLE_RIGHTS.includes(row.rights) && PLAYABLE_RIGHTS.includes(row.credit?.rights) && Boolean(row.credit?.line);
}

export function playable(rows: readonly IndexRow[]): IndexRow[] {
  return rows.filter(canPlay);
}
