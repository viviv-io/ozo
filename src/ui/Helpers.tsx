// The shell's helpers in one place, so shell.tsx only mounts them: the shortcut registry (ozo's commands, the one key
// listener, scopes per route), the performance HUD and the cheat-sheet dock, plus their rail chips (how a phone opens
// them), and fetef (the power-user search overlay). Components only (shell.tsx's hot-update rule).
import { transport } from '../../modules/transport/browser';
import { Fragment, useEffect, useSyncExternalStore } from 'react';
import { Dropdown, PillButton, chordParts } from 'maia-ui';
import { get } from '../api';
import { useRoute } from '../router';
import { shortcuts, useShortcuts } from '../../modules/shortcuts';
import { ozoCommands, scopesFor } from '../../modules/shortcuts/ozo';
import { Hud, hud, type Machine } from '../../modules/hud/Hud';
import { ozoBus } from '../../modules/hud/ozo';
import { hudActions } from '../../modules/hud/slots';
import { CheatDock } from '../../modules/cheatsheets/CheatDock';
import { sheets } from '../../modules/cheatsheets/store';
import { Glyph } from './glyphs';
import { FetefMount } from '../../modules/fetef/Fetef';
import { fetef, openFetef } from '../../modules/fetef/store';
import { CaptureDock, CAPTURE_DOCK_ID } from '../../modules/capture/CaptureDock';
import { PopsMount, pops } from '../../modules/pops';
import { PopsPanel, popsPanel } from '../../modules/pops/PopsPanel';
import { ozoDock } from '../../modules/dock/ozo';
import { PUNUP_ID, PunupPop } from '../../modules/mess/Panel';
import { LopolDock, LOPOL_DOCK_ID } from '../../modules/lopol/LopolDock';
import { lopolCommands } from '../../modules/lopol/keys';
import { lopol } from '../../modules/lopol/store';
import '../../modules/hud/hud.css';
import '../../modules/cheatsheets/cheatsheets.css';

// The pops with their own DockWindow, listed in the pops panel beside the registry's (7 Dec 2026: their rail chips moved
// into the panel, each with a glyph and its key).
pops.listing({ id: CAPTURE_DOCK_ID, title: 'Capture', line: "The look-back buffer: its waveform, meter and Capture button", glyph: 'capture', command: 'capture.dock', keywords: ['record', 'look-back', 'buffer'] });
pops.listing({ id: PUNUP_ID, title: 'punup', line: 'Hold a pad to punch an effect into whatever is playing', glyph: 'punup', command: 'mess.toggle', keywords: ['mess', 'stutter', 'punch-in', 'nobon'] });
pops.listing({ id: LOPOL_DOCK_ID, title: 'lopol', line: 'The loop station: 4 to 8 loop tracks as rings', glyph: 'loop', command: 'lopol.dock', keywords: ['loop', 'looper', 'station'] });

const machine = __OZO_DEV__ ? () => get<Machine>('/api/hud/machine').catch(() => null) : undefined;

export function Helpers() {
  const { path, sub } = useRoute();
  const reg = useShortcuts();
  useEffect(() => reg.register(ozoCommands({
    toggleHud: () => hud.toggle(),
    collapseHud: () => hud.fold(),
    toggleSheet: () => sheets.toggle(),
    openSheet: (id) => sheets.open(id),
    openPalette: () => fetef.toggle(),
    openShortcuts: () => sheets.open('shortcuts'),
    toggleDocks: () => ozoDock().toggleAll(),
    cleanView: () => ozoDock().toggleClean(),
    toggleCapture: () => ozoDock().toggle(CAPTURE_DOCK_ID),
    foldCapture: () => ozoDock().fold(CAPTURE_DOCK_ID),
    togglePunup: () => ozoDock().toggle(PUNUP_ID),
    pressTransport: () => { void transport().press(); },
    panicTransport: () => { void transport().panic(); },
    stopTransport: () => { void transport().endAll(); },
    muteTransport: () => { const t = transport(); t.setMuted(!t.get().muted); },
    locateSound: () => { document.querySelector<HTMLButtonElement>('.sound-locate-button')?.click(); },
  })), [reg]);
  // lopol, the loop station pop: Option+L opens it; its own Option keys work while it is open (modules/lopol/keys.ts)
  useEffect(() => reg.register(lopolCommands({
    toggle: () => ozoDock().toggle(LOPOL_DOCK_ID), fold: () => ozoDock().fold(LOPOL_DOCK_ID),
    open: () => { const d = ozoDock(); const s = d.get(); return d.item(LOPOL_DOCK_ID).open && !s.hidden && !s.clean; },
    rec: () => lopol.rec(), playStop: () => lopol.playStop(), undo: () => lopol.undo(), redo: () => lopol.redo(), clear: () => lopol.clear(),
    mute: () => lopol.mute(), reverse: () => lopol.reverse(), half: () => lopol.half(), double: () => lopol.double(),
    retro: () => void lopol.retro(), save: () => void lopol.saveLoop(), select: (i) => lopol.select(i), playAll: () => lopol.playAll(), stopAll: () => lopol.stopAll(),
  })), [reg]);
  useEffect(() => { reg.setScopes(scopesFor(path)); }, [reg, path]);
  // One listener for every registry command; page listeners keep their own keys (the registry steps aside for them).
  useEffect(() => {
    const k = (e: KeyboardEvent) => { reg.handle(e); };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [reg]);
  return (
    <>
      <Hud bus={ozoBus} machine={machine} chord={reg.keysOf('hud.toggle')[0]} actions={<HudActions />} />
      <CheatDock reg={reg} path={path} sub={sub} />
      <CaptureDock />
      <PopsMount />
      <PopsPanel openSheet={() => sheets.toggle()} sheetChord={shortcuts.keysOf('sheet.toggle')[0]} />
      <PunupPop path={path} />
      <LopolDock />
      <FetefMount />
      <PhoneHelpers />
    </>
  );
}

/** The rail's chips: Performance. The pops live in the strip and panel at the right edge (their rail chips moved
 *  there on 7 Dec 2026; the Pops chip went once the panel worked). */
export function HelperChips() {
  const reg = useShortcuts();
  const k = (id: string) => { const c = shortcuts.keysOf(id)[0]; return c ? <kbd>{chordParts(c).join('')}</kbd> : null; };
  void reg;
  return (
    <>
      <PillButton size="sm" className="rail-chip" onClick={() => hud.toggle()} title="Performance HUD: audio load, dropouts, frame rate, memory, voices, loudness"><Glyph name="bolt" size={12} /> Performance {k('hud.toggle')}</PillButton>
    </>
  );
}

/** Whatever other modules added to the HUD's header (modules/hud/slots.ts), e.g. the Performance mode toggle. */
function HudActions() {
  useSyncExternalStore(hudActions.subscribe, hudActions.version);
  return <>{hudActions.all().map(([id, render]) => <Fragment key={id}>{render()}</Fragment>)}</>;
}

/** Under 700 px the rail is hidden, so a small menu in the corner opens the HUD, the cheat sheet and the palette. */
function PhoneHelpers() {
  return (
    <div className="phone-helpers">
      <Dropdown label="Helpers" trigger={<Glyph name="bolt" size={14} />} className="outline-pill phone-helpers-btn" items={[
        { id: 'home', label: 'Home', onSelect: () => { location.hash = '#/'; } }, // a phone has no rail, so this is the way back
        { id: 'hud', label: 'Performance HUD', onSelect: () => hud.toggle() },
        { id: 'pops', label: 'Pops panel', onSelect: () => popsPanel().toggle() },
        { id: 'sheet', label: 'Cheat sheet', onSelect: () => sheets.toggle() },
        { id: 'capture', label: 'Open the capture pop', onSelect: () => ozoDock().toggle(CAPTURE_DOCK_ID) },
        { id: 'punup', label: 'Open the punup pop', onSelect: () => ozoDock().toggle(PUNUP_ID) },
        { id: 'panels', label: 'Hide or show all pops', onSelect: () => ozoDock().toggleAll() },
        { id: 'lopol', label: 'Open lopol (loop station)', onSelect: () => ozoDock().toggle(LOPOL_DOCK_ID) },
        { id: 'keys', label: 'Keyboard shortcuts', onSelect: () => sheets.open('shortcuts') },
        { id: 'fetef', label: 'Search everything (fetef)', onSelect: () => openFetef() },
      ]} />
    </div>
  );
}
