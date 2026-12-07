// senes's keymap: every senes key in one place, for ozo's shortcut registry (modules/shortcuts). Live-familiar where
// that helps (Space, Tab, ⌘D, ⌘E, ⌘J, 0, ⌘L, ⌘R, F9, B, ⌘U); clear of ozo's global keys (⌘K fetef, ⌘⇧. HUD, ⌥L lopol,
// H pops, ? cheat sheet). Rebinding goes through the registry ("Keyboard shortcuts" in fetef, or the cheat sheet), saved
// per browser. The registry runs these only on the senes route (scope page:/daw); the page supplies the actions.
//
// Some Live chords are ones a browser also uses (⌘D bookmark, ⌘L address bar, ⌘R reload). The page takes them first
// where the browser lets it; each of those has a second chord that always works (⇧⌘D, ⇧⌘L, F2).
import type { CommandDef } from '../shortcuts/registry';

export const DAW_SCOPE = 'page:/daw';

export interface SenesKey {
  id: string;
  label: string;
  description: string;
  group: 'Transport' | 'View' | 'Edit' | 'Session';
  keys: readonly string[];
  /** Keys a control owns (the grid's arrows): listed, not rebound. */
  fixed?: boolean;
  /** Bare keys that only act when no control has focus (so Tab and Space still move and press controls). */
  bare?: boolean;
}

export const SENES_KEYS: readonly SenesKey[] = [
  { id: 'daw.play', label: 'Play or stop', description: 'Play the song (the arrangement from the playhead, or the session) or stop it', group: 'Transport', keys: ['Space'], bare: true },
  { id: 'daw.record', label: 'Record into the arrangement', description: 'Session launches are written into the arrangement while it is on', group: 'Transport', keys: ['F9'] },
  { id: 'daw.view', label: 'Session or Arrangement', description: 'Switch between the two views (in a split, move focus to the other pane)', group: 'View', keys: ['Tab'], bare: true },
  { id: 'daw.split', label: 'Split view', description: 'Session and Arrangement together, or back to one', group: 'View', keys: ['\\'] },
  { id: 'daw.swap', label: 'Swap the panes', description: 'Arrangement first or Session first', group: 'View', keys: ['Shift+\\'] },
  { id: 'daw.turn', label: 'Side by side or stacked', description: 'Turn the split', group: 'View', keys: ['Alt+\\'] },
  { id: 'daw.focus', label: 'Next pane', description: 'Move keyboard focus to the other pane of a split', group: 'View', keys: ['F6'] },
  { id: 'daw.detail', label: 'Detail area', description: 'Show or hide the selected track\'s device and clip', group: 'View', keys: ['Alt+d'] },
  { id: 'daw.zoomIn', label: 'Zoom in', description: 'The arrangement, closer', group: 'View', keys: ['w'] },
  { id: 'daw.zoomOut', label: 'Zoom out', description: 'The arrangement, further out', group: 'View', keys: ['q'] },
  { id: 'daw.draw', label: 'Draw mode', description: 'In the clip view, click to add notes and drag to draw them; off, click selects', group: 'Edit', keys: ['b'] },
  { id: 'daw.duplicate', label: 'Duplicate', description: 'The selected arrangement clip after itself, or the selected session clip into the next empty slot', group: 'Edit', keys: ['Mod+d', 'Mod+Shift+d'] },
  { id: 'daw.splitClip', label: 'Split at the playhead', description: 'Cut the selected arrangement clip in two where the playhead is', group: 'Edit', keys: ['Mod+e'] },
  { id: 'daw.consolidate', label: 'Consolidate', description: 'The selected arrangement clip and the clips touching it become one new clip', group: 'Edit', keys: ['Mod+j'] },
  { id: 'daw.deactivate', label: 'Deactivate or stop', description: 'Arrangement: turn the selected clip off or on. Session: stop the selected track', group: 'Edit', keys: ['0'] },
  { id: 'daw.loop', label: 'Loop the selection', description: 'Set the loop brace round the selected arrangement clip and turn the loop on', group: 'Edit', keys: ['Mod+l', 'Mod+Shift+l'] },
  { id: 'daw.rename', label: 'Rename', description: 'Rename the selected clip', group: 'Edit', keys: ['Mod+r', 'F2'] },
  { id: 'daw.quantise', label: 'Quantise', description: 'Snap the selected clip\'s notes to sixteenths', group: 'Edit', keys: ['Mod+u'] },
  { id: 'daw.leave', label: 'Leave senes', description: 'Leave focused mode (a second window closes; the song plays on in the other)', group: 'View', keys: ['Escape'] },
  { id: 'daw.walk', label: 'Walk the grid', description: 'Move the selected slot', group: 'Session', keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], fixed: true },
  { id: 'daw.launch', label: 'Launch', description: 'Launch the selected clip; Shift+Enter its scene', group: 'Session', keys: ['Enter', 'Shift+Enter'], fixed: true },
  { id: 'daw.stopTrack', label: 'Stop the track', description: 'Stop the selected slot\'s track', group: 'Session', keys: ['Backspace'], fixed: true },
];

export type SenesActionId = Exclude<(typeof SENES_KEYS)[number]['id'], 'daw.walk' | 'daw.launch' | 'daw.stopTrack'>;

/** The commands for the registry. `free()` says no control has focus (for the bare keys); `on()` says senes is open
 *  and no dialog of its own is up. The grid's own keys are listed as external (the grid handles them). */
export function senesCommands(run: Partial<Record<string, () => void>>, o: { on: () => boolean; free: () => boolean }): CommandDef[] {
  return SENES_KEYS.map((k) => {
    const base = { id: k.id, label: `senes: ${k.label}`, description: k.description, scope: DAW_SCOPE, page: '/daw', group: `senes ${k.group}`, keys: k.keys, keywords: ['senes', 'daw', k.group.toLowerCase()] };
    if (k.fixed || !run[k.id]) return { ...base, external: true, fixed: k.fixed };
    return { ...base, run: run[k.id], enabled: () => o.on() && (!k.bare || o.free()) };
  });
}
