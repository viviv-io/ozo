// lopol's keys, for ozo's shortcut registry (modules/shortcuts): its own set on Option (Alt), so they never meet the
// note keys, the tracker or the pages' own bare keys. Option+L opens the pop from anywhere; the rest work while the
// pop is open and nothing is being typed. Letters come from the key's place (event.code), so Option's special
// characters don't matter; Option+E, U, I, N and ` are left alone (dead keys on a Mac).
import type { CommandDef } from '../shortcuts/registry';

export interface LopolActions {
  toggle(): void;
  fold(): void;
  /** The pop is open (its keys only work then). */
  open(): boolean;
  rec(): void;
  playStop(): void;
  undo(): void;
  redo(): void;
  clear(): void;
  mute(): void;
  reverse(): void;
  half(): void;
  double(): void;
  retro(): void;
  save(): void;
  select(i: number): void;
  playAll(): void;
  stopAll(): void;
}

export const LOPOL_TOGGLE_KEYS = ['Alt+l'] as const;

/** Not while typing in a field: Option chords run in fields by default. */
const typing = (): boolean => {
  const el = typeof document === 'undefined' ? null : document.activeElement;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el as HTMLElement).isContentEditable);
};

export function lopolCommands(a: LopolActions): CommandDef[] {
  const live = () => a.open() && !typing();
  const c = (id: string, label: string, keys: string[], run: () => void, description?: string): CommandDef => ({ id: `lopol.${id}`, label: `lopol: ${label}`, description, scope: 'global', group: 'lopol', keys, run, enabled: live, keywords: ['lopol', 'loop', 'looper'] });
  return [
    { id: 'lopol.dock', label: 'Open the lopol pop', description: 'Open or close lopol, the loop station: 4 to 8 loop tracks, tapes, retro loop', scope: 'global', group: 'lopol', keys: LOPOL_TOGGLE_KEYS, run: a.toggle, keywords: ['lopol', 'looper', 'loop station', 'pop', 'record', 'overdub'] },
    { id: 'lopol.fold', label: 'lopol pop: strip or panel', description: 'Fold lopol to one line (the rings and the record button), or open it again', scope: 'global', group: 'lopol', run: a.fold, keywords: ['lopol', 'compact', 'strip'] },
    c('rec', 'Record / overdub / play', ['Alt+r'], a.rec, 'The selected track: record (on the bar when quantised), press again to play, again to overdub'),
    c('play', 'Play / stop', ['Alt+s'], a.playStop, 'Play or stop the selected track (on the bar when quantised)'),
    c('undo', 'Undo', ['Alt+z'], a.undo, 'Undo the last pass on the selected track (a recording, an overdub, clear, half, double)'),
    c('redo', 'Redo', ['Alt+Shift+z'], a.redo),
    c('clear', 'Clear the track', ['Alt+x'], a.clear, 'Empties the selected track (undo brings it back)'),
    c('mute', 'Mute', ['Alt+k'], a.mute),
    c('reverse', 'Reverse', ['Alt+v'], a.reverse),
    c('half', 'Half length', ['Alt+-'], a.half),
    c('double', 'Double length', ['Alt+='], a.double),
    c('retro', 'Loop what I just played', ['Alt+b'], a.retro, 'Takes the last bars you played (the look-back) onto the selected track, in time'),
    c('save', 'Save the loop to Staging', ['Alt+Shift+s'], a.save, 'Saves the selected track as a capture: Staging on the dev server, nothing reaches the Pool without a yes'),
    c('all', 'Play every stopped track', ['Alt+a'], a.playAll, 'Plays every stopped track (on the next bar when quantised)'),
    c('stopall', 'Stop every track', ['Alt+Shift+a'], a.stopAll),
    ...Array.from({ length: 8 }, (_, i) => c(`track${i + 1}`, `Select track ${i + 1}`, [`Alt+${i + 1}`], () => a.select(i))),
  ];
}
