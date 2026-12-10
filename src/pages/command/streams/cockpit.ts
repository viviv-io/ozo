// The stream cockpit's pure parts (#/command/streams, 8 Dec 2026): its sections and their element ids (the nav bar and
// the Streams loupe jump to them), the one-line summaries each folded section shows, the genre filter, which section
// the reader is in, the Alt+1..9 jump keys and the Picture tab's preview line. No React, no DOM: tested in Bun.
import type { StreamSound } from '../../../../modules/broadcast/sound';
import { MIX_LAYERS } from '../../../../modules/broadcast/sound';
import { filterWords } from './filterQuery';

/** The cockpit's sections in page order. `cockpit-<id>` is each one's element id. */
export const SECTIONS = [
  { id: 'stream', label: 'Stream' },
  { id: 'session', label: 'Session' },
  { id: 'pops', label: 'Pops' },
  { id: 'jam', label: 'Jam' },
  { id: 'visuals', label: 'Visuals' },
  { id: 'autopilot', label: 'Autopilot' },
  { id: 'genre-blend', label: 'Genre blend' },
  { id: 'sound', label: 'Sound' },
  { id: 'mixer', label: 'Mixer' },
  { id: 'eq', label: 'EQ' },
  { id: 'automation', label: 'Automation' },
  { id: 'murum', label: 'Murum' },
  { id: 'stations', label: 'Stations' },
  { id: 'viewer-commands', label: 'Viewer commands' },
  { id: 'add-stream', label: 'Add stream' },
] as const;
export type SectionId = (typeof SECTIONS)[number]['id'];
export const sectionElementId = (id: string): string => `cockpit-${id}`;
/** The remembered open/closed key of a section (maia-ui Collapsible storageKey). */
export const sectionStorageKey = (id: string): string => `ozo.streams.cockpit.${id}`;

/** The section to highlight: the first one, in page order, whose top band is in view; else the last one above it. */
export function currentSection(order: readonly string[], visible: ReadonlySet<string>, above: ReadonlySet<string> = new Set()): string {
  const v = order.find((id) => visible.has(id));
  if (v) return v;
  const passed = order.filter((id) => above.has(id));
  return passed[passed.length - 1] ?? order[0] ?? '';
}

/** Alt+Shift+1..9, Alt+Shift+0 for the tenth (by the key's place, since Option changes the character on a Mac): the
 *  section index, or null. Bare digits are punup's, Alt+digits lopol's, Mod+Alt+digits the tracker's. */
export function jumpIndex(e: { altKey: boolean; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; code: string }): number | null {
  if (!e.altKey || !e.shiftKey || e.metaKey || e.ctrlKey) return null;
  const m = /^Digit([0-9])$/.exec(e.code);
  return m ? (Number(m[1]) + 9) % 10 : null;
}
/** The key that jumps to the section at index i ("⌥⇧1" … "⌥⇧0"), or '' past the tenth. */
export const jumpKey = (i: number): string => (i < 9 ? `⌥⇧${i + 1}` : i === 9 ? '⌥⇧0' : '');

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Genre blend: "evolving · 53 genres", or "off · 53 genres". */
export const blendSummary = (on: boolean, inBlend: number): string => `${on ? 'evolving' : 'off'} · ${plural(inBlend, 'genre')}`;

/** Stations: "16 stations · Night Bus on air · auto blend", "16 stations · its own mix". */
export const stationsSummary = (count: number, tuned: string | null, auto: boolean): string =>
  `${plural(count, 'station')} · ${tuned ? `${tuned} on air` : 'its own mix'}${auto ? ' · auto blend' : ''}`;

/** Sound: "4 of 5 layers · lead auto · arps off". */
export function soundSummary(s: StreamSound, voiceName: (id: string) => string = (id) => id): string {
  const on = MIX_LAYERS.filter((l) => s.layers[l].on);
  const off = MIX_LAYERS.filter((l) => !s.layers[l].on);
  const lead = s.lead ? `lead ${voiceName(s.lead)}` : 'lead auto';
  return [`${on.length} of ${MIX_LAYERS.length} layers`, lead, ...(off.length ? [`${off.join(', ')} off`] : []), ...(s.leadBlocked.length ? [`${s.leadBlocked.length} blocked`] : [])].join(' · ');
}

/** Murum: "off", or "on · Campfire · 35%". */
export function murumSummary(m: StreamSound['murum']): string {
  if (!m.on) return 'off';
  return ['on', m.scene ?? 'own scene', `${Math.round(m.level * 100)}%`].join(' · ');
}

export interface GenreFamily { name: string; ids: readonly string[] }
/** The genre grid narrowed by what was typed: every word must be in the genre's name or id, or its family's name (a
 *  family match keeps the whole family). Families left empty drop out. An empty query keeps everything. */
export function filterGenres(families: readonly GenreFamily[], q: string, nameOf: (id: string) => string): GenreFamily[] {
  const w = filterWords(q);
  if (!w.length) return families.map((f) => ({ name: f.name, ids: [...f.ids] }));
  const hit = (hay: string) => w.every((x) => hay.includes(x));
  return families.flatMap((f) => {
    if (hit(f.name.toLowerCase())) return [{ name: f.name, ids: [...f.ids] }];
    const ids = f.ids.filter((id) => hit(`${nameOf(id)} ${id} ${f.name}`.toLowerCase()));
    return ids.length ? [{ name: f.name, ids }] : [];
  });
}
export const genreCount = (families: readonly GenreFamily[]): number => families.reduce((a, f) => a + f.ids.length, 0);

/** The Picture tab's draft (what is previewed locally, not yet on the stream). */
export type PictureKey = 'theme' | 'lockup' | 'look' | 'genre' | 'mood' | 'folof';
export type PictureDraft = Partial<Record<PictureKey, string>>;
export const PICTURE_LABEL: Record<PictureKey, string> = { theme: 'Theme', lockup: 'Lockup', look: 'Look', genre: 'Genre', mood: 'Mood', folof: 'folof' };

/** The draft without the picks that equal what the stream already has. */
export function pendingPicks(draft: PictureDraft, current: Partial<Record<PictureKey, string | null | undefined>>): PictureDraft {
  const out: PictureDraft = {};
  for (const k of Object.keys(draft) as PictureKey[]) if ((draft[k] ?? '') !== (current[k] ?? '')) out[k] = draft[k];
  return out;
}

/** "Previewing Theme E · Broadcast TV, Look Prism drift": what the Apply button would send. Empty when nothing waits. */
export function previewLine(pending: PictureDraft, nameOf: (k: PictureKey, v: string) => string): string {
  const ks = Object.keys(pending) as PictureKey[];
  if (!ks.length) return '';
  return `Previewing ${ks.map((k) => `${PICTURE_LABEL[k]} ${nameOf(k, pending[k] ?? '')}`).join(', ')}`;
}

/** The breakout window's address: the same page and build, the cockpit route. */
export const cockpitUrl = (loc: { pathname: string; search: string }): string => `${loc.pathname}${loc.search}#/command/streams/cockpit`;
/** Owner monitors from the Streams cockpit: live performance, or platforms/viewers. */
export type MonitorKind = 'live' | 'platforms';
/** The stream monitor's address (#/command/streams/monitor[/live|platforms]), for its own small window. */
export const monitorUrl = (loc: { pathname: string; search: string }, kind?: MonitorKind): string =>
  `${loc.pathname}${loc.search}#/command/streams/monitor${kind ? `/${kind}` : ''}`;
/** Kind from a Command-center subpath (`/streams/monitor/live` → live). Bare `/streams/monitor` is the chooser. */
export function monitorKind(sub: string): MonitorKind | null {
  const m = sub.match(/^\/streams\/monitor(?:\/(live|platforms))?\/?$/);
  if (!m) return null;
  return m[1] === 'live' || m[1] === 'platforms' ? m[1] : null;
}
