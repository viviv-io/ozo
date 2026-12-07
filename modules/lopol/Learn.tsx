// MIDI learn for every lopol control, on ozo's shared learn (modules/controls/learn.ts): right-click a control, pick
// MIDI learn, move a CC (a foot switch, a knob). Buttons press on the rising edge (CC 64 and up after under 64), so a
// momentary foot switch works; sliders follow the CC across their range. Mapped while the control is on screen.
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { contextProps } from '../../src/ui/contextMenu';
import { arm, knobs, mount } from '../controls/learn';
import type { KnobSpec } from '../controls/knob';

const BUTTON = (id: string, label: string): KnobSpec => ({ id, label, min: 0, max: 1, step: 1, default: 0 });
const key = (id: string) => `lopol:${id}`;

export function learnSections(id: string, label: string, note?: (text: string) => void) {
  const k = key(id), cc = knobs.prefs.ccFor(k);
  return [{ title: `lopol: ${label}`, items: [
    { id: 'lopol.learn', label: cc === undefined ? 'MIDI learn' : `MIDI learn (now CC ${cc})`, keywords: ['controller', 'cc', 'foot switch', 'map'], run: async () => {
      knobs.onLearn = (_k, n) => note?.(`${label} follows CC ${n}`);
      note?.((await arm(k)) ? `Press the switch or move the CC for ${label}` : 'This browser has no MIDI access');
    } },
    ...(cc !== undefined ? [{ id: 'lopol.forget', label: `Forget CC ${cc}`, run: () => knobs.prefs.forget(k) }] : []),
  ] }];
}

/** A button's learn: its right-click menu, and a learned CC presses it. Adds no box of its own. */
export function LearnButton({ id, label, onPress, note, children }: { id: string; label: string; onPress: () => void; note?: (t: string) => void; children: ReactNode }) {
  useSyncExternalStore(knobs.prefs.subscribe, knobs.prefs.get);
  const last = useRef(0);
  const press = useRef(onPress); press.current = onPress;
  useEffect(() => mount(key(id), BUTTON(id, label), (v) => { if (v >= 0.5 && last.current < 0.5) press.current(); last.current = v; }), [id, label]);
  return <div style={{ display: 'contents' }} {...contextProps(() => learnSections(id, label, note), `lopol: ${label}`)}>{children}</div>;
}

/** A slider's learn: a CC moves it across `spec`'s range. */
export function LearnRange({ id, spec, onValue, note, children }: { id: string; spec: Omit<KnobSpec, 'id'>; onValue: (v: number) => void; note?: (t: string) => void; children: ReactNode }) {
  useSyncExternalStore(knobs.prefs.subscribe, knobs.prefs.get);
  const set = useRef(onValue); set.current = onValue;
  useEffect(() => mount(key(id), { ...spec, id }, (v) => set.current(v)), [id, spec.min, spec.max, spec.step]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div style={{ display: 'contents' }} {...contextProps(() => learnSections(id, spec.label, note), `lopol: ${spec.label}`)}>{children}</div>;
}
