// The pad section of the universal keyboard: a PadDock (above, below or right of the keyboard, draggable, foldable)
// with a NotePads grid inside, its base note and its computer-key switch. Shared by the Instruments player and Keys:
// both pass the same three things (what is held, how to play a note, how to release it), so the pads take the same
// path as the keys. Everything is maia-ui's. Remembered per machine through the instruments prefs.
import type { ReactNode } from 'react';
import { NotePads, PAD_KEYS_4X4, PadDock, Select, Toggle } from 'maia-ui';
import { padNoteName } from 'maia-ui';
import type { PadPrefs } from '../instruments/prefs';

/** Every note a pad grid may start on (C-1 is not offered: too low to hear). */
export const BASE_NOTES = Array.from({ length: 85 }, (_, i) => 12 + i);

export interface PadSectionProps {
  pads: PadPrefs;
  onPads: (f: (p: PadPrefs) => PadPrefs) => void;
  held: ReadonlySet<number>;
  onDown: (note: number, velocity: number) => void;
  onUp: (note: number) => void;
  /** A name for a pad (the drums engine's voices). */
  names?: (note: number) => string | undefined;
  /** The keyboard (the dock's main thing). */
  children: ReactNode;
}

export function PadSection({ pads, onPads, held, onDown, onUp, names, children }: PadSectionProps) {
  return (
    <PadDock position={pads.position} onPosition={(position) => onPads((p) => ({ ...p, position }))}
      collapsed={pads.collapsed} onCollapsed={(collapsed) => onPads((p) => ({ ...p, collapsed }))}
      tools={(
        <>
          <Select label="Base note" layout="stack" value={String(pads.base)} onChange={(v) => onPads((p) => ({ ...p, base: Number(v) }))}
            options={BASE_NOTES.map((n) => ({ value: String(n), label: `${padNoteName(n)} (${n})` }))} />
          <Toggle label="Computer keys" description="1-4, Q-R, A-F, Z-V play the pads" checked={pads.keys} onChange={(keys) => onPads((p) => ({ ...p, keys }))} />
        </>
      )}
      pads={<NotePads label="Pads" base={pads.base} held={held} names={names} keys={pads.keys ? PAD_KEYS_4X4 : undefined} onDown={onDown} onUp={onUp} />}>
      {children}
    </PadDock>
  );
}
