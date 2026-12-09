// ozo's right-click menus for controls and engine cards, on the app's context-menu model (src/ui/contextMenu): a
// wrapper adds its section and the event keeps bubbling, so a page can add its own sections around it.
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { contextProps, type ContextSection } from '../../src/ui/contextMenu';
import { toast } from '../../src/api';
import { navigate } from '../../src/router';
import { sheetIdFor } from '../cheatsheets/ozo';
import { sheets } from '../cheatsheets/store';
import { copyText, deviceShort, parsePaste, randomIn, type KnobSpec } from './knob';
import { arm, knobs, mount } from './learn';

export function knobSections(engine: string, spec: KnobSpec, value: number, set: (v: number) => void): ContextSection[] {
  const key = `${engine}:${spec.id}`;
  const p = knobs.prefs;
  const locked = p.isLocked(key);
  const bound = p.bindingFor(key);
  const cc = bound?.cc;
  const who = bound?.device ? `${deviceShort(bound.device)} ` : '';
  return [
    { title: spec.label, items: [
      { id: 'knob.reset', label: 'Reset to default', hint: 'double-click', disabled: value === spec.default, run: () => set(spec.default) },
      { id: 'knob.copy', label: 'Copy value', run: () => { void navigator.clipboard?.writeText(copyText(value)).then(() => toast(`${spec.label}: copied ${copyText(value)}`)); } },
      { id: 'knob.paste', label: 'Paste value', run: async () => {
        const t = await navigator.clipboard?.readText?.().catch(() => '') ?? '';
        const v = parsePaste(spec, t);
        if (v == null) toast(`Nothing to paste into ${spec.label}`, 'warn'); else set(v);
      } },
      { id: 'knob.random', label: 'Randomise within range', disabled: locked, sub: locked ? 'locked' : undefined, run: () => set(randomIn(spec)) },
      { id: 'knob.lock', label: 'Lock', checked: locked, keywords: ['freeze', 'protect'], run: () => p.toggleLock(key) },
    ] },
    { items: [
      { id: 'knob.learn', label: cc === undefined ? 'MIDI learn' : `MIDI learn (now ${who}CC ${cc})`, keywords: ['controller', 'cc', 'map'], run: async () => {
        knobs.onLearn = (k, n) => {
          const b = knobs.prefs.bindingFor(k);
          const name = b?.device ? deviceShort(b.device) : 'controller';
          toast(`${spec.label} follows ${name} CC ${n}${b?.mode === 'rel' ? ', one step per click' : ''}`);
        };
        if (!(await arm(key))) toast('This browser has no MIDI access', 'warn'); else toast(`Turn a knob on the MiniLab or MicroFreak for ${spec.label}`);
      } },
      ...(cc !== undefined ? [{ id: 'knob.forget', label: `Forget ${who}CC ${cc}`, run: () => p.forget(key) }] : []),
      { id: 'knob.explain', label: 'Explain this knob', hint: '?', keywords: ['help', 'what does'], run: () => sheets.open(sheetIdFor(engine), spec.id) },
    ] },
  ];
}

/** Wraps one control: its right-click menu, and its learned CC while it is on screen. Adds no box of its own. */
export function KnobMenu({ engine, spec, value, onChange, children }: { engine: string; spec: KnobSpec; value: number; onChange: (v: number) => void; children: ReactNode }) {
  useSyncExternalStore(knobs.prefs.subscribe, knobs.prefs.get);
  const held = useRef(value);
  held.current = value;
  useEffect(() => mount(`${engine}:${spec.id}`, spec, onChange, () => held.current), [engine, spec, onChange]);
  return <div style={{ display: 'contents' }} {...contextProps(() => knobSections(engine, spec, value, onChange), spec.label)}>{children}</div>;
}

/** An engine card's menu: preview, open, its cheat sheet. */
export function engineCardProps(def: { id: string; name: string }, preview: () => void) {
  return contextProps(() => [{ title: def.name, items: [
    { id: 'eng.preview', label: 'Play the preview', run: preview },
    { id: 'eng.open', label: `Play ${def.name}`, run: () => navigate(`/instruments/${def.id}`) },
    { id: 'eng.sheet', label: 'Cheat sheet', hint: '?', keywords: ['help', 'learn', 'explain'], run: () => sheets.open(`engine:${def.id}`) },
  ] }], def.name);
}
