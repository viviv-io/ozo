// ozo Preferences (7 Dec 2026): the sections of the Preferences page (#/preferences/<id>, ⌘, in the ozo Mac app,
// ⌥⌘, or ⌘, in the browser where it lets the page have it). Look and feel comes first; later sections slot in here.
//
// Adding a section: give it an id, a title, a one-line summary, an order and a lazy page, either by editing the
// SECTIONS list below or from a module with registerPreferencesSection(...) at import time. A section without a page
// shows its `soon` note (Audio and MIDI is reserved this way for the agent building it in modules/keys and
// modules/instruments: give the 'audio-midi' entry a page and it appears, nothing else to wire).
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface PreferencesSection {
  id: string;
  title: string;
  /** One line under the title. */
  line: string;
  /** Lower comes first. Look and feel is 10, Audio and MIDI 20. */
  order: number;
  /** The section's page. None: the `soon` note shows instead. */
  page?: LazyExoticComponent<ComponentType>;
  /** Shown when there is no page yet. */
  soon?: string;
}

const SECTIONS: PreferencesSection[] = [
  { id: 'look', title: 'Look and feel', order: 10, line: 'Panel opacity, corner roundness, theme, motion, contrast and the rest of comfort.', page: lazy(() => import('./LookAndFeel')) },
  { id: 'audio-midi', title: 'Audio and MIDI', order: 20, line: 'MIDI on or off for every synth, inputs, channel and transpose.', page: lazy(() => import('../../modules/keys/MidiPreferences')) },
];

const extra = new Map<string, PreferencesSection>();
const subs = new Set<() => void>();

/** Add a section, or fill one that is reserved (same id: the new one wins). Returns a remover. */
export function registerPreferencesSection(s: PreferencesSection): () => void {
  extra.set(s.id, s);
  subs.forEach((f) => f());
  return () => { if (extra.get(s.id) === s) { extra.delete(s.id); subs.forEach((f) => f()); } };
}

/** Every section, in order. */
export function preferencesSections(): PreferencesSection[] {
  const byId = new Map(SECTIONS.map((s) => [s.id, s]));
  for (const [id, s] of extra) byId.set(id, s);
  return [...byId.values()].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}

export const DEFAULT_SECTION = 'look';

/** Follow sections added later (a module registering after the page opened). */
export function subscribePreferences(f: () => void): () => void { subs.add(f); return () => { subs.delete(f); }; }
