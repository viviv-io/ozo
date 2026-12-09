// Effects on one mixer strip (8 Dec 2026, the owner: "give me a plus here so I can attach multiple effects directly to
// an instrument"): the strip's kerek chain (sound.fx[engine], run after its EQ on the stream page) as small chips under
// its EQ button, top to bottom in the order the sound goes through them, and a + that opens kerek's effects in a
// right-click style menu with a find field. A chip: click opens the device view (DeviceView.tsx) on it; right-click (or Shift+F10 / the menu
// key) opens its menu: on or off, how much of it (mix), move up or down, remove. Menus, not panels, to keep the strip
// small (the owner: "right click contexts for many features that will save a lot of realestate").
import { useState, type MouseEvent as RMouseEvent, type KeyboardEvent as RKeyboardEvent } from 'react';
import { ContextMenu, Tooltip, type ContextMenuItem, type ContextMenuSection } from 'maia-ui';
import { Glyph } from '../../../ui/glyphs';
import { EFFECTS, FAMILIES, effectByType } from '../../../../modules/fx/effects/index';
import { FX_MAX_SLOTS, type EngineId, type StreamSound } from '../../../../modules/broadcast/sound';
import type { SlotState } from '../../../../modules/fx/rack';
import type { SoundPatch } from './useSound';
import { openDevices } from './DeviceView';
import { effectGlyph } from './PopsRail';

type Menu = { at: { x: number; y: number }; slot: string | null } | null;
const MIXES = [0.25, 0.5, 0.75, 1];

export function StripFx({ engine, name, s, change }: { engine: EngineId; name: string; s: StreamSound; change: (p: SoundPatch) => void }) {
  const [menu, setMenu] = useState<Menu>(null);
  const slots = s.fx[engine]?.slots ?? [];
  const put = (next: SlotState[]) => change({ fx: { [engine]: next.length ? { version: 1, slots: next } : null } } as SoundPatch);
  const add = (type: string) => {
    if (slots.length >= FX_MAX_SLOTS) return;
    const n = Math.max(0, ...slots.map((x) => Number(x.id.replace(/\D/g, '')) || 0)) + 1;
    put([...slots, { id: `s${n}`, type, on: true, mix: 1, params: {} }]);
  };
  const edit = (id: string, f: (x: SlotState) => SlotState | null) => put(slots.flatMap((x) => { if (x.id !== id) return [x]; const y = f(x); return y ? [y] : []; }));
  const move = (id: string, step: number) => { const i = slots.findIndex((x) => x.id === id), j = i + step; if (i < 0 || j < 0 || j >= slots.length) return; const next = [...slots]; [next[i], next[j]] = [next[j]!, next[i]!]; put(next); };
  const open = (slot: string | null) => (e: RMouseEvent<HTMLElement>) => { e.preventDefault(); e.stopPropagation(); setMenu({ at: { x: e.clientX, y: e.clientY }, slot }); };
  const openKey = (slot: string | null) => (e: RKeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ at: { x: r.left, y: r.bottom }, slot });
  };

  const addItems = (q = ''): ContextMenuItem[] => {
    const t = q.trim().toLowerCase();
    return EFFECTS.filter((d) => !t || `${d.name} ${d.type} ${d.line}`.toLowerCase().includes(t)).map((d) => ({ id: d.type, label: d.name, sub: d.line, run: () => add(d.type), disabled: slots.length >= FX_MAX_SLOTS }));
  };
  const addSections: ContextMenuSection[] = FAMILIES.map((f) => ({ title: f.label, items: f.types.map((t) => effectByType(t)).filter((d): d is NonNullable<typeof d> => !!d).map((d) => ({ id: d.type, label: d.name, sub: d.line, run: () => add(d.type), disabled: slots.length >= FX_MAX_SLOTS })) }));
  const slot = menu?.slot ? slots.find((x) => x.id === menu.slot) ?? null : null;
  const slotSections = (x: SlotState): ContextMenuSection[] => {
    const i = slots.indexOf(x);
    return [
      { items: [{ id: 'on', label: x.on ? 'Turn off' : 'Turn on', checked: x.on, run: () => edit(x.id, (y) => ({ ...y, on: !y.on })) }] },
      { title: 'How much', items: MIXES.map((m) => ({ id: `mix${m}`, label: m === 1 ? 'All of it (100%)' : `${Math.round(m * 100)}%`, checked: Math.abs(x.mix - m) < 0.01, run: () => edit(x.id, (y) => ({ ...y, mix: m })) })) },
      { items: [
        { id: 'up', label: 'Move up (earlier)', disabled: i <= 0, run: () => move(x.id, -1) },
        { id: 'down', label: 'Move down (later)', disabled: i >= slots.length - 1, run: () => move(x.id, 1) },
        { id: 'remove', label: `Remove ${effectByType(x.type)?.name ?? x.type}`, danger: true, run: () => edit(x.id, () => null) },
      ] },
    ];
  };

  return (
    <div className="ck-fx" role="group" aria-label={`${name}'s effects`}>
      {slots.map((x) => {
        const d = effectByType(x.type);
        return (
          <Tooltip key={x.id} content={`${d?.name ?? x.type}${x.on ? '' : ' (off)'} · ${Math.round(x.mix * 100)}% · click: open in the device view · right-click: more`} side="top">
            <button type="button" className="ck-fx-chip" data-on={x.on || undefined} aria-pressed={x.on}
              onClick={(e) => { e.stopPropagation(); openDevices(engine); }} onContextMenu={open(x.id)} onKeyDown={openKey(x.id)}>
              <Glyph name={effectGlyph(x.type)} size={11} />
              <span>{d?.name ?? x.type}</span>
            </button>
          </Tooltip>
        );
      })}
      {slots.length < FX_MAX_SLOTS && (
        <Tooltip content={`Add an effect to ${name} (after its EQ)`} side="top">
          <button type="button" className="ck-fx-add" aria-label={`Add an effect to ${name}`}
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              // Keep the add menu up until the owner picks — do not openDevices here (re-render/focus was
              // dismissing ContextMenu before FX apply). Device view opens when they click a chip later.
              setMenu({ at: { x: r.left, y: r.bottom + 4 }, slot: null });
            }}
            onContextMenu={open(null)}>+</button>
        </Tooltip>
      )}
      {menu && (slot
        ? <ContextMenu at={menu.at} title={`${name} · ${effectByType(slot.type)?.name ?? slot.type}`} sections={slotSections(slot)} onClose={() => setMenu(null)} />
        : !menu.slot && <ContextMenu at={menu.at} title={`Add to ${name}`} sections={addSections} find={addItems} findPlaceholder="Find an effect" onClose={() => setMenu(null)} />)}
    </div>
  );
}
