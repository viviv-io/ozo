// Streams mixer Pops rail (owner): same glyphs as the Pops sidebar (popIcon / fx-*), for putting effect pops onto
// instruments — drag onto a strip, or click then pick which strip (or Master). Built from PopsPanel patterns; not a
// second library UI.
import { useMemo, useState, useSyncExternalStore } from 'react';
import { ContextMenu, Tooltip, type ContextMenuSection } from 'maia-ui';
import { Glyph } from '../../../ui/glyphs';
import { ENGINES, FX_MAX_SLOTS, FX_STRIPS, type EngineId, type StreamSound } from '../../../../modules/broadcast/sound';
import { fxPopId } from '../../../../modules/fxpops/catalog';
import { popIcon, popIconById } from '../../../../modules/pops/icons';
import { popRows } from '../../../../modules/pops/library';
import { pops, type PopListing } from '../../../../modules/pops/registry';
import { openDevices } from './DeviceView';
import type { SoundPatch } from './useSound';

export const FX_DRAG_TYPE = 'application/x-ozo-fx-type';
const isFx = (p: PopListing) => (p.keywords ?? []).includes('effect');

/** Effect type from a pop id (`fx-delay` → `delay`); aliases resolve first. */
export function effectTypeOfPop(id: string): string | null {
  const want = pops.resolve(id);
  return want.startsWith('fx-') ? want.slice(3) : null;
}

export function addEffectTo(s: StreamSound, change: (p: SoundPatch) => void, target: EngineId | 'master', type: string) {
  const cur = (target === 'master' ? s.fx.master : s.fx[target])?.slots ?? [];
  if (cur.length >= FX_MAX_SLOTS) return;
  const n = Math.max(0, ...cur.map((x) => Number(x.id.replace(/\D/g, '')) || 0)) + 1;
  const slots = [...cur, { id: `s${n}`, type, on: true, mix: 1, params: {} }];
  change({ fx: { [target]: { version: 1, slots } } } as SoundPatch);
  openDevices(target);
}

/** Glyph name for a kerek effect type — same source as the Pops sidebar. */
export function effectGlyph(type: string): string {
  return popIconById(fxPopId(type)) ?? 'wave';
}

export function PopsRail({ s, change }: { s: StreamSound; change: (p: SoundPatch) => void }) {
  useSyncExternalStore(pops.subscribe, pops.version, pops.version);
  const [pick, setPick] = useState<{ type: string; title: string; at: { x: number; y: number } } | null>(null);
  const version = pops.version();
  const fxPops = useMemo(() => popRows(pops.library().filter(isFx), []).slice(0, 48), [version]);

  const assignSections = (type: string): ContextMenuSection[] => [{
    title: 'Put on',
    items: [
      { id: 'master', label: 'Master', sub: 'Whole stream bus, after master EQ', run: () => addEffectTo(s, change, 'master', type) },
      ...FX_STRIPS.map((id) => {
        const e = ENGINES.find((x) => x.id === id)!;
        const n = (s.fx[id]?.slots.length ?? 0);
        return { id, label: e.name, sub: n ? `${n} effect${n === 1 ? '' : 's'}` : e.what, run: () => addEffectTo(s, change, id, type), disabled: n >= FX_MAX_SLOTS };
      }),
    ],
  }];

  return (
    <div className="ck-pops-rail" aria-label="Effects rail">
      <div className="ck-pops-rail-row" role="list" aria-label="Effects from Pops">
        {fxPops.map((p) => {
          const type = effectTypeOfPop(p.id);
          if (!type) return null;
          return (
            <Tooltip key={p.id} content={`${p.title} — drag onto a strip, or click to choose`} side="top">
              <button
                type="button"
                role="listitem"
                className="ck-pops-rail-btn"
                draggable
                aria-label={`Add ${p.title}`}
                onDragStart={(ev) => {
                  ev.dataTransfer.setData(FX_DRAG_TYPE, type);
                  ev.dataTransfer.setData('text/plain', type);
                  ev.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setPick({ type, title: p.title, at: { x: r.left, y: r.bottom + 4 } });
                }}
              >
                <Glyph name={popIcon(p)} size={14} />
                <span className="ck-pops-rail-label">{p.title}</span>
              </button>
            </Tooltip>
          );
        })}
      </div>
      <p className="dim ck-pops-rail-hint">Drag onto a strip, or click then pick where it goes.</p>
      {pick && <ContextMenu at={pick.at} title={pick.title} sections={assignSections(pick.type)} onClose={() => setPick(null)} />}
    </div>
  );
}
