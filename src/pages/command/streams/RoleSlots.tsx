// Fixed MIDI role slots under the mixer strips (8 Dec 2026): Lead / Chords / Drums / Texture / … as channels; drag a
// strip onto a slot (or click to reassign) to choose which instrument plays that role. Flat rail — no nested cards.
import { useState } from 'react';
import { ContextMenu, Tooltip, type ContextMenuSection } from 'maia-ui';
import {
  ENGINES,
  MIDI_ROLES,
  ROLE_ENGINES,
  assignRolePatch,
  type EngineId,
  type MidiRole,
  type StreamSound,
} from '../../../../modules/broadcast/sound';
import { engineStyle } from './engineColor';
import { openDevices } from './DeviceView';
import type { SoundPatch } from './useSound';

export const ENGINE_DRAG_TYPE = 'application/x-ozo-engine-id';

/** Session for strip→role drops (same pattern as FX_DRAG_TYPE — custom MIME is flaky during dragover). */
let engineDragId: EngineId | null = null;
export function beginEngineDrag(id: EngineId, dt: DataTransfer) {
  engineDragId = id;
  dt.setData(ENGINE_DRAG_TYPE, id);
  dt.setData('text/plain', id);
  dt.effectAllowed = 'move';
}
export function endEngineDrag() { engineDragId = null; }
export function isEngineDrag(dt: DataTransfer): boolean {
  if (engineDragId) return true;
  const types = Array.from(dt.types as ArrayLike<string>);
  return types.includes(ENGINE_DRAG_TYPE) || types.includes(ENGINE_DRAG_TYPE.toLowerCase());
}
export function readEngineDrag(dt?: DataTransfer | null): EngineId | null {
  if (engineDragId) return engineDragId;
  if (!dt) return null;
  const id = (dt.getData(ENGINE_DRAG_TYPE) || dt.getData('text/plain')) as EngineId;
  return ENGINES.some((e) => e.id === id) ? id : null;
}

const nameOf = (id: EngineId) => ENGINES.find((e) => e.id === id)?.name ?? id;

export function RoleSlots({
  s,
  change,
  selected,
}: {
  s: StreamSound;
  change: (p: SoundPatch) => void;
  selected: string;
}) {
  const [menu, setMenu] = useState<{ role: MidiRole; at: { x: number; y: number } } | null>(null);

  const assign = (role: MidiRole, engine: EngineId) => {
    // Apply before openDevices — device reveal must not race the patch off the wire.
    change(assignRolePatch(role, engine) as SoundPatch);
    openDevices(engine);
  };

  const sections = (role: MidiRole): ContextMenuSection[] => {
    const preferred = ROLE_ENGINES[role];
    const rest = ENGINES.map((e) => e.id).filter((id) => !preferred.includes(id));
    return [
      {
        title: 'Instruments that fit',
        items: preferred.map((id) => ({
          id,
          label: nameOf(id),
          sub: ENGINES.find((e) => e.id === id)?.what,
          checked: s.roles[role] === id,
          run: () => assign(role, id),
        })),
      },
      ...(rest.length
        ? [{
            title: 'Other strips',
            items: rest.map((id) => ({
              id,
              label: nameOf(id),
              sub: ENGINES.find((e) => e.id === id)?.what,
              checked: s.roles[role] === id,
              run: () => assign(role, id),
            })),
          }]
        : []),
    ];
  };

  return (
    <div className="ck-roles" role="list" aria-label="MIDI role slots">
      <p className="ck-roles-hint dim">MIDI channels · drag a strip here, or click a slot to reassign live</p>
      <div className="ck-roles-rail">
        {MIDI_ROLES.map((r) => {
          const engine = s.roles[r.id];
          const on = selected === engine;
          const fit = ROLE_ENGINES[r.id].includes(engine);
          return (
            <Tooltip key={r.id} content={`${r.label} (MIDI ${r.midi}) · ${nameOf(engine)} — ${r.line}. Drop a strip or click to pick.`} side="top">
              <button
                type="button"
                role="listitem"
                className="ck-role"
                data-on={on || undefined}
                data-fit={fit ? '' : undefined}
                style={engineStyle(engine)}
                aria-label={`${r.label}: ${nameOf(engine)}`}
                aria-pressed={on}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setMenu({ role: r.id, at: { x: rect.left, y: rect.bottom + 4 } });
                }}
                onDragOver={(e) => {
                  if (!isEngineDrag(e.dataTransfer)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                }}
                onDrop={(e) => {
                  const id = readEngineDrag(e.dataTransfer);
                  if (!id) return;
                  e.preventDefault();
                  assign(r.id, id);
                }}
              >
                <span className="ck-role-label">{r.label}</span>
                <span className="ck-role-engine">{nameOf(engine)}</span>
              </button>
            </Tooltip>
          );
        })}
      </div>
      {menu && (
        <ContextMenu
          at={menu.at}
          title={`${MIDI_ROLES.find((x) => x.id === menu.role)?.label ?? menu.role} · pick an instrument`}
          sections={sections(menu.role)}
          find={(q) => {
            const role = menu.role;
            const t = q.trim().toLowerCase();
            const preferred = new Set(ROLE_ENGINES[role]);
            const rank = (id: EngineId) => (preferred.has(id) ? 0 : 1);
            return ENGINES
              .filter((e) => !t || `${e.name} ${e.what} ${e.id}`.toLowerCase().includes(t))
              .slice()
              .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))
              .map((e) => ({
                id: e.id,
                label: e.name,
                sub: preferred.has(e.id) ? e.what : `${e.what} · other strip`,
                checked: s.roles[role] === e.id,
                run: () => assign(role, e.id),
              }));
          }}
          findPlaceholder="Find an instrument"
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
