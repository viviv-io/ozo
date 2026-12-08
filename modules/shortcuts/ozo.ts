// ozo's commands: the ones the registry runs (HUD, cheat sheets, fetef on ⌘K) and the ones pages already handle in
// their own listeners (external: listed, checked, never run here). The page listeners stay as they are; this list only
// describes them, so fetef, the cheat sheets and conflict checks know every key in the app.
import type { CommandDef, Scope } from './registry';
import { FETEF_KEYS } from '../fetef/core';

export interface OzoActions {
  toggleHud(): void;
  collapseHud(): void;
  toggleSheet(): void;
  openSheet(id: string): void;
  /** Open or close fetef, the search for everything (⌘K and ⌘⇧Space; it took over the old ⌘K palette). */
  openPalette(): void;
  openShortcuts(): void;
  /** Floating panels (modules/dock): show or hide all, clean view, and the Capture tool. Optional so older callers
   *  still type-check. */
  toggleDocks?(): void;
  cleanView?(): void;
  toggleCapture?(): void;
  foldCapture?(): void;
  /** punup, the mess tool (modules/mess). */
  togglePunup?(): void;
  /** The global transport (modules/transport): the key toggles Stop all / Start, a quick second press is Panic. */
  pressTransport?(): void;
  panicTransport?(): void;
  stopTransport?(): void;
  muteTransport?(): void;
  locateSound?(): void;
}

/** Which scopes are live on a route: global, the page, plus engine or tracker where those keys apply. */
export function scopesFor(path: string): Scope[] {
  const s: Scope[] = [`page:${path}`];
  if (path === '/instruments' || path === '/keys') s.push('engine');
  if (path === '/pipip') s.push('tracker');
  if (path === '/playground') s.push('playground');
  return s;
}
/** Scopes whose bare keys play notes or edit a grid: global bare-key commands step aside there. */
export const KEYBOARD_SCOPES: readonly Scope[] = ['engine', 'tracker', 'page:/create', 'page:/holo'];

/** The HUD's default chord, and why: see modules/hud/README.md. */
export const HUD_KEYS = ['Mod+Shift+.'] as const;
export const SHEET_KEYS = ['Shift+/', 'Mod+/'] as const;
/** Preferences: ⌘, (the Mac convention; the ozo app's menu has it too) and ⌥⌘, for browsers that keep ⌘,. */
export const PREFS_KEYS = ['Mod+,', 'Mod+Alt+,'] as const;
/** Floating panels: H shows or hides every one, Shift+H is a clean view (no panels, no peek button). */
export const DOCK_KEYS = ['h'] as const;
export const CLEAN_KEYS = ['Shift+h'] as const;
/** The global transport: ⌘. (the Mac "stop" chord) toggles Stop all / Start; twice quickly is Panic. No Jam, engine or tracker key uses a Mod chord with a period. */
export const TRANSPORT_KEYS = ['Mod+.'] as const;

export function ozoCommands(a: OzoActions): CommandDef[] {
  const ext = (d: Omit<CommandDef, 'external'>): CommandDef => ({ ...d, external: true });
  const fixed = (d: Omit<CommandDef, 'external' | 'fixed'>): CommandDef => ({ ...d, external: true, fixed: true });
  return [
    // Run by the registry.
    { id: 'hud.toggle', label: 'Performance HUD', description: 'Show or hide the mini performance overlay: audio load, dropouts, frame rate, memory, voices, loudness', scope: 'global', group: 'View', keys: HUD_KEYS, keywords: ['cpu', 'performance', 'fps', 'xruns', 'dropouts', 'meter', 'stats', 'overlay'], run: a.toggleHud },
    { id: 'hud.collapse', label: 'Performance HUD: strip or panel', description: 'Fold the HUD to one line, or open it again', scope: 'global', group: 'View', keywords: ['hud', 'compact'], run: a.collapseHud },
    ...(a.pressTransport ? [{ id: 'transport.toggle', label: 'Pause all / Play', description: 'Fade out and pause every sound in ozo, each holding its place; press again to play exactly that. Twice quickly is Panic. Local only: the Nova stream output is separate', scope: 'global' as Scope, group: 'Audio', keys: TRANSPORT_KEYS, keywords: ['stop', 'start', 'play', 'pause', 'mute', 'silence', 'master', 'everything', 'all', 'transport', 'resume'], run: a.pressTransport }] : []),
    ...(a.stopTransport ? [{ id: 'transport.stop', label: 'Stop all', description: 'End every sound in ozo and reset it to the start (the radio turns off); nothing is remembered', scope: 'global' as Scope, group: 'Audio', keywords: ['stop', 'end', 'reset', 'silence', 'everything', 'all', 'transport'], run: a.stopTransport }] : []),
    ...(a.muteTransport ? [{ id: 'transport.mute', label: 'Mute or unmute everything', description: 'The master mute: silences every sound without pausing it', scope: 'global' as Scope, group: 'Audio', keywords: ['mute', 'unmute', 'master', 'volume', 'silence', 'quiet'], run: a.muteTransport }] : []),
    ...(a.locateSound ? [{ id: 'transport.locate', label: 'Locate sound', description: 'What is making that noise? Lists everything sounding with its kind, where it lives and a live level; go to it, solo, mute or stop it', scope: 'global' as Scope, group: 'Audio', keywords: ['locate', 'find', 'noise', 'what is playing', 'source', 'solo', 'who', 'where'], run: a.locateSound }] : []),
    ...(a.panicTransport ? [{ id: 'transport.panic', label: 'Panic: hard stop', description: 'Cut every sound at once, release every voice, stop the radio; nothing is remembered', scope: 'global' as Scope, group: 'Audio', keywords: ['panic', 'all notes off', 'kill', 'stuck', 'hung', 'silence', 'reset voices', 'stop everything'], run: a.panicTransport }] : []),
    ...(a.toggleDocks ? [{ id: 'dock.all', label: 'Hide or show all pops', description: 'Hide or show every pop at once (capture, lopol, shaders, punup…); where they sit is kept', scope: 'global' as Scope, group: 'View', keys: DOCK_KEYS, keywords: ['pops', 'panels', 'dock', 'hide', 'show', 'floating', 'tools'], run: a.toggleDocks }] : []),
    ...(a.cleanView ? [{ id: 'dock.clean', label: 'Clean view', description: 'Hide every pop and the Pops button; press again to bring them back', scope: 'global' as Scope, group: 'View', keys: CLEAN_KEYS, keywords: ['clean', 'focus', 'hide', 'panels', 'zen'], run: a.cleanView }] : []),
    ...(a.toggleCapture ? [{ id: 'capture.dock', label: 'Open the capture pop', description: 'Open or close the capture pop: the look-back buffer, its waveform and meter, MIDI and the Capture button, on any page', scope: 'global' as Scope, group: 'Capture', keywords: ['capture', 'look-back', 'buffer', 'record', 'waveform', 'float', 'dock'], run: a.toggleCapture }] : []),
    ...(a.foldCapture ? [{ id: 'capture.fold', label: 'Capture pop: strip or panel', description: 'Fold the capture pop to one line (Capture, buffer level, time held), or open it again', scope: 'global' as Scope, group: 'Capture', keywords: ['capture', 'compact', 'strip'], run: a.foldCapture }] : []),
    ...(a.togglePunup ? [{ id: 'mess.toggle', label: 'Open the punup pop', description: 'Open or close punup, the mess tool: hold-to-engage punch-ins (stutter, sweeps, throws, tape stop, scrub) and nobon\'s transitions on whatever is playing', scope: 'global' as Scope, group: 'Perform', keywords: ['punup', 'mess', 'fx', 'stutter', 'beat repeat', 'punch in', 'dj', 'transition', 'tape stop', 'filter sweep'], run: a.togglePunup }] : []),
    // Preferences (src/preferences): ⌘, in the ozo app (WebKit hands it to the page first) and in browsers that let the
    // page have it; ⌥⌘, everywhere, since most browsers keep ⌘, for their own settings.
    { id: 'prefs.open', label: 'Preferences', description: 'Look and feel (panel opacity, corners, theme, comfort), Audio and MIDI and the rest', scope: 'global', group: 'Global', keys: PREFS_KEYS, keywords: ['settings', 'look and feel', 'opacity', 'transparency', 'corners', 'radius', 'theme'], run: () => { location.hash = '/preferences'; } },
    { id: 'sheet.toggle', label: 'Cheat sheet', description: 'Open or close the cheat sheet for this page or engine: what each knob does, sweet spots, recipes, keys', scope: 'global', group: 'Help', keys: SHEET_KEYS, keywords: ['help', 'learn', 'explain', 'keys', 'knobs'], run: a.toggleSheet },
    { id: 'sheet.shortcuts', label: 'Keyboard shortcuts', description: 'Every shortcut in ozo, by where it works; rebind them here', scope: 'global', group: 'Help', keywords: ['keys', 'rebind', 'hotkeys', 'bindings'], run: a.openShortcuts },
    { id: 'sheet.generate', label: 'Cheat sheet: Generate', description: 'How Generate picks, keys and credits what it plays', scope: 'global', group: 'Help', run: () => a.openSheet('page:/generate') },
    { id: 'sheet.tracker', label: 'Cheat sheet: pipip tracker', description: 'The FT2-style keys, effects and views', scope: 'global', group: 'Help', run: () => a.openSheet('page:/pipip') },
    { id: 'fetef.open', label: 'Search everything (fetef)', description: 'Every command, page, engine, sound, capture, fm moment and playlist, love, design pass, doc and server; act on it from the keyboard', scope: 'global', group: 'Global', keys: FETEF_KEYS, keywords: ['palette', 'commands', 'search', 'find', 'fetef', 'command center', 'macro', 'pin'], run: a.openPalette },

    // Already handled by their own listeners (shell, update chip, capture).
    ext({ id: 'meld.smear', label: 'Smear what is playing', description: 'Opens Smear and meld on the playing sound', scope: 'global', group: 'Audio', keys: ['Mod+Shift+s'] }),
    ext({ id: 'update.reload', label: 'Reload to update', description: 'When the update chip shows, R reloads into the new build', scope: 'global', group: 'Global', keys: ['r'] }),
    ext({ id: 'capture.keep', label: 'Capture what you just played', description: 'Keeps the last MIDI (and audio, when buffered) as a take', scope: 'engine', group: 'Capture', keys: ['Shift+r'] }),

    // Instruments and Keys: the computer keyboard as a piano.
    fixed({ id: 'engine.notes', label: 'Play notes', description: 'A W S E D F T G Y H U J K O L P ; \' play an octave and a half from the base C', scope: 'engine', group: 'Play', keys: ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p', ';', "'"] }),
    fixed({ id: 'engine.octaveDown', label: 'Octave down', scope: 'engine', group: 'Play', keys: ['z'] }),
    fixed({ id: 'engine.octaveUp', label: 'Octave up', scope: 'engine', group: 'Play', keys: ['x'] }),

    // Create.
    ext({ id: 'create.play', label: 'Play or stop the song', scope: 'page:/create', page: '/create', group: 'Transport', keys: ['Space'] }),
    ext({ id: 'create.keys', label: 'Create: keys panel', scope: 'page:/create', page: '/create', group: 'Help', keys: ['Shift+/'] }),
    ext({ id: 'create.undo', label: 'Undo', scope: 'page:/create', page: '/create', group: 'Edit', keys: ['Mod+z'] }),
    ext({ id: 'create.redo', label: 'Redo', scope: 'page:/create', page: '/create', group: 'Edit', keys: ['Mod+Shift+z', 'Mod+y'] }),

    // Holo player.
    ext({ id: 'holo.hide', label: 'Hide the player controls', scope: 'page:/holo', page: '/holo', group: 'View', keys: ['h'] }),
    ext({ id: 'holo.next', label: 'Next look', scope: 'page:/holo', page: '/holo', group: 'Transport', keys: ['ArrowRight'] }),
    ext({ id: 'holo.prev', label: 'Previous look', scope: 'page:/holo', page: '/holo', group: 'Transport', keys: ['ArrowLeft'] }),

    // pipip tracker (FT2 keys; modules/pipip/keys.ts is the map).
    fixed({ id: 'tracker.notes', label: 'Enter notes', description: 'Z S X D C V … the base octave, Q 2 W 3 E … an octave up (by key position)', scope: 'tracker', page: '/pipip', group: 'Notes', keys: ['z', 's', 'x', 'd', 'c', 'v', 'g', 'b', 'h', 'n', 'j', 'm', ',', 'l', '.', ';', '/', 'q', '2', 'w', '3', 'e', 'r', '5', 't', '6', 'y', '7', 'u', 'i', '9', 'o', '0', 'p'] }),
    fixed({ id: 'tracker.keyOff', label: 'Key off', scope: 'tracker', page: '/pipip', group: 'Notes', keys: ['a'] }),
    fixed({ id: 'tracker.octave', label: 'Base octave down / up', description: 'F1 to F8 jump to an octave', scope: 'tracker', page: '/pipip', group: 'Notes', keys: ['[', ']', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8'] }),
    fixed({ id: 'tracker.step', label: 'Step down / up', description: 'Rows the cursor moves after each entry', scope: 'tracker', page: '/pipip', group: 'Notes', keys: ['Alt+[', 'Alt+]'] }),
    fixed({ id: 'tracker.edit', label: 'Edit mode on / off', description: 'Stops instead while playing', scope: 'tracker', page: '/pipip', group: 'Transport', keys: ['Space'] }),
    fixed({ id: 'tracker.playSong', label: 'Play song', scope: 'tracker', page: '/pipip', group: 'Transport', keys: ['Enter'] }),
    fixed({ id: 'tracker.playPattern', label: 'Play pattern looped', scope: 'tracker', page: '/pipip', group: 'Transport', keys: ['Shift+Enter'] }),
    fixed({ id: 'tracker.playCursor', label: 'Play from the cursor', scope: 'tracker', page: '/pipip', group: 'Transport', keys: ['Alt+Enter'] }),
    fixed({ id: 'tracker.playSel', label: 'Play the selection looped', scope: 'tracker', page: '/pipip', group: 'Transport', keys: ['Alt+Shift+Enter'] }),
    fixed({ id: 'tracker.clear', label: 'Clear the field', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Backspace', 'Delete'] }),
    fixed({ id: 'tracker.insertRow', label: 'Insert a row', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Shift+Backspace'] }),
    fixed({ id: 'tracker.deleteRow', label: 'Delete the row', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+Backspace'] }),
    fixed({ id: 'tracker.copy', label: 'Copy', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+c'] }),
    fixed({ id: 'tracker.cut', label: 'Cut', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+x'] }),
    fixed({ id: 'tracker.paste', label: 'Paste', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+v'] }),
    fixed({ id: 'tracker.mixPaste', label: 'Mix-paste', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+Alt+v'] }),
    fixed({ id: 'tracker.selectAll', label: 'Select the channel, then the frame', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+a'] }),
    fixed({ id: 'tracker.interpolate', label: 'Interpolate the selection', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+i'] }),
    fixed({ id: 'tracker.transpose', label: 'Transpose up / down', description: 'With Shift, an octave', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+ArrowUp', 'Mod+ArrowDown', 'Mod+Shift+ArrowUp', 'Mod+Shift+ArrowDown'] }),
    fixed({ id: 'tracker.undo', label: 'Undo', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+z'] }),
    fixed({ id: 'tracker.redo', label: 'Redo', scope: 'tracker', page: '/pipip', group: 'Edit', keys: ['Mod+Shift+z'] }),
    fixed({ id: 'tracker.move', label: 'Move the cursor', description: 'Shift selects; Tab jumps a channel', scope: 'tracker', page: '/pipip', group: 'Move', keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Shift+Tab'] }),
    fixed({ id: 'tracker.page', label: '16 rows up / down, top / bottom', scope: 'tracker', page: '/pipip', group: 'Move', keys: ['PageUp', 'PageDown', 'Home', 'End'] }),
    fixed({ id: 'tracker.frame', label: 'Previous / next frame', scope: 'tracker', page: '/pipip', group: 'Move', keys: ['Alt+ArrowUp', 'Alt+ArrowDown'] }),
    fixed({ id: 'tracker.inst', label: 'Previous / next instrument', scope: 'tracker', page: '/pipip', group: 'Move', keys: ['Alt+ArrowLeft', 'Alt+ArrowRight'] }),
    fixed({ id: 'tracker.views', label: 'Grid, map, arrangement view', scope: 'tracker', page: '/pipip', group: 'View', keys: ['Mod+Alt+1', 'Mod+Alt+2', 'Mod+Alt+3'] }),
    // the Streams cockpit's section bar (src/pages/command/streams/Section.tsx): bare digits are punup's, Alt+digits lopol's, so Alt+Shift
    fixed({ id: 'streams.jump', label: 'Jump to a cockpit section', description: 'Stream, Pops, Autopilot, Genre blend, Sound, Mixer, Automation, Murum, Stations, Viewer commands (it opens a folded one)', scope: 'page:/command', group: 'Streams', keys: ['Alt+Shift+1', 'Alt+Shift+2', 'Alt+Shift+3', 'Alt+Shift+4', 'Alt+Shift+5', 'Alt+Shift+6', 'Alt+Shift+7', 'Alt+Shift+8', 'Alt+Shift+9', 'Alt+Shift+0'] }),
  ];
}
