// lopol, the loop station, as a pop on ozo's dock (modules/dock): 4 to 8 loop tracks as rings, the selected track's
// colour-mapped controls, tapes, retro loop, trim and where it listens. Opened from the rail chip, ⌘K, the phone menu
// or Option+L (modules/lopol/keys.ts); everything else is in store.ts. Nothing makes sound until the first press.
import { useMemo, useSyncExternalStore } from 'react';
import { DOCK_ACCENTS, DockWindow } from 'maia-ui';
import { LopolPanel, LopolStrip, type LopolActions } from './LopolPanel';
import { lopol } from './store';
import './lopol.css';

export const LOPOL_DOCK_ID = 'lopol';

export function lopolActions(): LopolActions {
  const l = lopol;
  return {
    rec: (i) => l.rec(i), playStop: (i) => l.playStop(i), undo: (i) => l.undo(i), redo: (i) => l.redo(i), clear: (i) => l.clear(i),
    half: (i) => l.half(i), double: (i) => l.double(i), reverse: (i) => l.reverse(i), mute: (i) => l.mute(i),
    level: (v, i) => l.level(v, i), send: (db, i) => l.send(db, i), retro: (i) => void l.retro(i), saveLoop: (i) => void l.saveLoop(i),
    select: (i) => l.select(i), setCount: (n) => l.setCount(n), setSync: (s) => l.setSync(s), setQuant: (q) => l.setQuant(q), setBpm: (b) => l.setBpm(b),
    setRetro: (p) => l.setRetro(p), listen: (id) => l.listen(id), setSendTo: (id) => l.setSendTo(id),
    playAll: () => l.playAll(), stopAll: () => l.stopAll(), start: () => void l.start(),
    newTape: (f) => void l.newTape(f), loadTape: (id) => void l.loadTape(id), eject: () => void l.eject(), saveTape: () => void l.saveTape(),
    renameTape: (id, n) => l.renameTape(id, n), setFormat: (id, f) => l.setFormat(id, f), eraseTape: (id) => void l.eraseTape(id), restoreTape: (id) => l.restoreTape(id),
    trim: (i) => l.trim(i), applyTrim: (i, m) => void l.applyTrim(i, m), say: (t) => l.say(t),
  };
}

export function LopolDock() {
  const s = useSyncExternalStore(lopol.subscribe, lopol.get, lopol.get);
  const a = useMemo(lopolActions, []);
  const position = (i: number) => lopol.position(i);
  const progress = (i: number) => lopol.progress(i);
  return (
    <DockWindow id={LOPOL_DOCK_ID} title="lopol" className="lopol-dock" defaultSide="panel" accents={DOCK_ACCENTS}
      strip={<LopolStrip s={s} a={a} position={position} progress={progress} />}>
      <LopolPanel s={s} a={a} position={position} progress={progress} />
    </DockWindow>
  );
}
