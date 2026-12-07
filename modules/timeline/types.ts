// The feature timeline's shapes (dev build only), shared by the server module and the #/command/timeline page.
// Type-only: no Node imports, so the page can import it.

export const AREAS = ['ozo', 'station', 'library', 'docs', 'music', 'brand', 'privacy'] as const;
export type Area = (typeof AREAS)[number];
export const STATUSES = ['landed', 'in progress', 'waiting on you', 'not checked in Live'] as const;
export type Status = (typeof STATUSES)[number];

/** One feature. Only these fields ever leave the server: no paths beyond a repo's short name, no authors, no emails. */
export interface Feature {
  id: string;
  /** Local date and time, YYYY-MM-DD and HH:MM. */
  date: string;
  time: string;
  /** Epoch ms, for sorting and the time axis. */
  ts: number;
  area: Area;
  title: string;
  line: string;
  /** The Parcel in viviv-docs (http://127.0.0.1:1112/docs/parcels/<slug>), or '' when there is none. */
  slug: string;
  /** The repo's short name only (its folder name), never a path. */
  repo: string;
  /** Short commit hash, or ''. */
  commit: string;
  status: Status;
  /** Lines changed (insertions + deletions), 0 when unknown. */
  lines: number;
  /** Where the row came from: the How we got here timeline.csv, or a git merge (or commit) that fills a gap. */
  source: 'csv' | 'git';
}

export interface Timeline {
  features: Feature[];
  /** Short repo names read from git, and whether timeline.csv was there. */
  repos: string[];
  csv: boolean;
  /** Server time when this was read (epoch ms). */
  read: number;
}
