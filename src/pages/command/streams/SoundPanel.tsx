// The cockpit's "tune the sound" area (8 Dec 2026): which instruments may play on the stream and how loud.
// SoundPanel: per fm layer (lead, arps, bass, pad, drums) on/off and a level 0..2; the lead voice (Auto, the genre picks,
// or one forced) and voices that may never play on stream; the Generate engine's short parts. MixerPanel: one maia-ui
// ChannelStrip per synth engine (ENGINES in modules/broadcast/sound.ts), a fader 0..2 with unity marked, its meter when
// the server reports levels; vovov's amount and style; "Sounds good", which keeps this mix with what was playing, and
// the liked mixes. Everything applies live through useStreamSound (a partial POST the server merges).
import { Suspense, lazy, useMemo, useState } from 'react';
import { Badge, ChannelStrip, Checkbox, Collapsible, Combobox, ConfirmDialog, ContextMenu, PillButton, PrimaryButton, Select, Slider, StarIcon, TextField, Toggle, Tooltip, type Option } from 'maia-ui';
import { StripFx } from './StripFx';
import { beginEngineDrag, endEngineDrag, isEngineDrag, readEngineDrag } from './RoleSlots';
import { addEffectTo, isFxDrag, readFxDrag } from './PopsRail';
import { ENGINES as GLYPHS } from '../../../brand/engine-icons/engines';
import { MonoGlyph } from '../../../brand/engine-icons/MonoGlyph';
import {
  AUTO_MOVES, ENGINES, FX_STRIPS, GENERATE_PARTS, MIDI_ROLES, MIX_LAYERS, assignRolePatch, handoffRolesPatch,
  type EngineId, type MixLayer, type SoundLike, type StreamSound,
} from '../../../../modules/broadcast/sound';
import { STYLES } from '../../../../modules/vox/data.gen';
import { useReducedMotion } from 'maia-ui';
import type { LeadOption, Meters, SoundPatch } from './useSound';
import { engineColor, engineStyle, LAYER_ENGINE } from './engineColor';
import { EqThumb } from './EqThumb';
import { EMPTY_STATE, type BelebState } from '../../../../modules/eq/design';

const EqEditor = lazy(() => import('./EqEditor'));
const FLAT: BelebState = { ...EMPTY_STATE, bands: [] };

type Change = (p: SoundPatch) => void;
const LAYER_INFO: Record<MixLayer, { name: string; line: string }> = {
  lead: { name: 'Lead', line: 'the melody on top' },
  arps: { name: 'Arps', line: 'the steady blip under every station' },
  bass: { name: 'Bass', line: 'the low line' },
  pad: { name: 'Pad', line: 'chords and air' },
  drums: { name: 'Drums', line: 'kit and breaks' },
};
const PART_INFO: Record<(typeof GENERATE_PARTS)[number], string> = { pluck: 'Pluck', rim: 'Rim', chime: 'Chime', stab: 'Stab' };
const times = (x: number) => `×${x.toFixed(2)}`;
const AUTO = '';

export function NotConnected({ connected }: { connected: boolean | null }) {
  if (connected !== false) return null;
  return <p className="ck-offline" role="status">Not connected: the stream's sound settings aren't answering yet. Showing the defaults; moves are kept here and sent once it answers.</p>;
}

export function SoundPanel({ s, change, voices, connected }: { s: StreamSound; change: Change; voices: LeadOption[]; connected: boolean | null }) {
  const leadOpts: Option<string>[] = [{ value: AUTO, label: 'Auto (the genre picks)' }, ...voices.map((v) => ({ value: v.id, label: v.name }))];
  if (s.lead && !voices.some((v) => v.id === s.lead)) leadOpts.push({ value: s.lead, label: s.lead });
  const blocked = new Set(s.leadBlocked);
  return (
    <div className="ck-sound">
      <NotConnected connected={connected} />
      <div className="ck-layers" role="group" aria-label="Layers on the stream">
        {MIX_LAYERS.map((l) => {
          const x = s.layers[l], info = LAYER_INFO[l];
          return (
            <div key={l} className="ck-layer" data-off={x.on ? undefined : ''} data-engine={LAYER_ENGINE[l]} style={engineStyle(LAYER_ENGINE[l])}>
              <Toggle label={info.name} description={info.line} checked={x.on} onChange={(on) => change({ layers: { [l]: { on } } })} />
              <Slider label={`${info.name} level`} hideLabel value={x.level} min={0} max={2} step={0.05} defaultValue={1} display={x.on ? times(x.level) : 'off'} disabled={!x.on} effects={false} onChange={(level) => change({ layers: { [l]: { level } } })} />
            </div>
          );
        })}
      </div>
      <Combobox
        label="Lead voice"
        value={s.lead ?? AUTO}
        options={leadOpts.map((o) => ({ value: o.value, label: o.label }))}
        onChange={(v) => change({ lead: v || null })}
        placeholder="Find a lead voice"
        emptyText="No voice matches"
        limit={40}
      />
      <Collapsible title="Never on stream" meta={blocked.size ? `${blocked.size} voice${blocked.size === 1 ? '' : 's'} blocked` : 'none blocked'} storageKey="ozo.streams.cockpit.leadBlocked">
        <div className="ck-checks">
          {voices.map((v) => (
            <Checkbox key={v.id} label={v.name} description={v.engine} checked={blocked.has(v.id)}
              onChange={(c) => change({ leadBlocked: c ? [...s.leadBlocked, v.id] : s.leadBlocked.filter((x) => x !== v.id) })} />
          ))}
        </div>
      </Collapsible>
      <fieldset className="ck-parts">
        <legend>Generate parts</legend>
        <div className="ck-checks ck-checks-row">
          {GENERATE_PARTS.map((p) => <Checkbox key={p} label={PART_INFO[p]} checked={s.generate[p]} onChange={(c) => change({ generate: { [p]: c } })} />)}
        </div>
      </fieldset>
    </div>
  );
}

const STYLE_OPTS: Option<string>[] = [{ value: AUTO, label: "Auto (the genre's)" }, ...STYLES.map((x) => ({ value: x.id, label: `${x.name} · ${x.genre}` }))];

/** Every synth engine as a strip (the mixer console at the foot of the page, DeviceView.tsx): a fader, mute, meter, its
 *  EQ's curve and its effects; clicking a strip selects it there. `selected` marks the one shown. */
export function MixerStrips({ s, change, meters, selected, onSelect }: { s: StreamSound; change: Change; meters: Meters | null; selected: string; onSelect: (id: EngineId) => void }) {
  const still = useReducedMotion();
  // instruments taken out of the mix (8 Dec 2026, the owner: "let me add and remove instruments in the strips
  // section"): off on the stream and out of the console; + brings one back (on, at the level it had)
  const [gone, setGone] = useState<EngineId[]>(() => { try { const v = JSON.parse(localStorage.getItem(GONE_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is EngineId => ENGINES.some((e) => e.id === x)) : []; } catch { return []; } });
  const [order, setOrder] = useState<EngineId[]>(readStripOrder);
  const [dropOn, setDropOn] = useState<EngineId | null>(null);
  const keepGone = (n: EngineId[]) => { setGone(n); try { localStorage.setItem(GONE_KEY, JSON.stringify(n)); } catch { /* private mode */ } };
  const remove = (id: EngineId) => { change({ engines: { [id]: { on: false } } }); keepGone([...gone.filter((x) => x !== id), id]); };
  const add = (id: EngineId) => { change({ engines: { [id]: { on: true } } }); keepGone(gone.filter((x) => x !== id)); onSelect(id); };
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; id: EngineId | null } | null>(null);
  const name = (id: EngineId) => ENGINES.find((e) => e.id === id)?.name ?? id;
  const openStripMenu = (id: EngineId, at: { x: number; y: number }) => setMenu({ at, id });
  /** Have `to` take every MIDI role currently on `from` — sticks live via change → POST sound. */
  const handoff = (from: EngineId, to: EngineId) => {
    const patch = handoffRolesPatch(s, from, to);
    if (!Object.keys(patch).length) return;
    change(patch as SoundPatch);
    onSelect(to);
  };
  const attachRole = (role: (typeof MIDI_ROLES)[number]['id'], engine: EngineId) => {
    change(assignRolePatch(role, engine) as SoundPatch);
    onSelect(engine);
  };
  const roleOwned = (id: EngineId) => MIDI_ROLES.filter((r) => s.roles[r.id] === id);
  const present = ENGINES.map((e) => e.id).filter((id) => !gone.includes(id));
  const shown = [...order.filter((id) => present.includes(id)), ...present.filter((id) => !order.includes(id))];
  const place = (from: EngineId, before: EngineId) => {
    if (from === before) return;
    const next = shown.filter((id) => id !== from);
    const at = next.indexOf(before);
    next.splice(at < 0 ? next.length : at, 0, from);
    setOrder(next);
    try { localStorage.setItem(ORDER_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  };
  return (
    <div className="ck-mixer" data-meters={meters ? 'on' : 'off'} role="group" aria-label="Engines on the stream">
      {shown.map((id) => {
        const e = ENGINES.find((x) => x.id === id)!;
        const x = s.engines[e.id];
        const eq = s.eq.strips[e.id];
        const jobs = roleOwned(e.id);
        return (
          <div
            key={e.id}
            className="ck-strip"
            onContextMenu={(ev) => { ev.preventDefault(); openStripMenu(e.id, { x: ev.clientX, y: ev.clientY }); }}
            data-off={x.on ? undefined : ''}
            data-engine={e.id}
            data-selected={selected === e.id || undefined}
            data-drop={dropOn === e.id || undefined}
            data-fx-drop={FX_STRIPS.includes(e.id) ? e.id : undefined}
            style={engineStyle(e.id)}
            draggable
            title={jobs.length ? `${e.what} · ${jobs.map((r) => r.label).join(', ')}. Click to edit. Drag to move.` : `${e.what}. Click to edit. Drag to move.`}
            onClick={(ev) => {
              const t = ev.target as HTMLElement;
              if (t.closest('button, input, .fader, .ck-fx, .ck-strip-grip')) return;
              onSelect(e.id);
            }}
            onDragStart={(ev) => {
              const t = ev.target as HTMLElement;
              if (t.closest('button, input, .fader, .ck-fx')) { ev.preventDefault(); return; }
              beginEngineDrag(e.id, ev.dataTransfer);
            }}
            onDragEnd={() => { setDropOn(null); endEngineDrag(); }}
            onDragOver={(ev) => {
              if (isEngineDrag(ev.dataTransfer)) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; setDropOn(e.id); return; }
              if (!FX_STRIPS.includes(e.id) || !isFxDrag(ev.dataTransfer)) return;
              ev.preventDefault();
              ev.dataTransfer.dropEffect = 'copy';
            }}
            onDragLeave={() => setDropOn((cur) => (cur === e.id ? null : cur))}
            onDrop={(ev) => {
              setDropOn(null);
              const dragged = readEngineDrag(ev.dataTransfer);
              if (dragged && dragged !== e.id) { ev.preventDefault(); place(dragged, e.id); endEngineDrag(); return; }
              if (!FX_STRIPS.includes(e.id)) return;
              const type = readFxDrag(ev.dataTransfer);
              if (!type) return;
              ev.preventDefault();
              addEffectTo(s, change, e.id, type);
            }}
          >
            <div className="ck-strip-grip" title={`Drag ${e.name} to a new place, or onto a MIDI channel`} aria-hidden="true" />
            <ChannelStrip name={e.name} icon={glyphFor(e.id)} level={meters?.[e.id] ?? null} still={still}
              fader={{ value: x.level, min: 0, max: 2, step: 0.01, defaultValue: 1, display: x.on ? times(x.level) : 'off', onChange: (level) => change({ engines: { [e.id]: { level } } }) }}
              mute={{ on: !x.on, onChange: (m) => change({ engines: { [e.id]: { on: !m } } }) }}
              inserts={<>
                <Tooltip content={eq?.bands.length ? `${e.name}'s EQ: ${eq.bands.length} band${eq.bands.length === 1 ? '' : 's'}` : `Add an EQ to ${e.name}`} side="top">
                  <PillButton size="sm" pressed={selected === e.id} className="ck-eq-btn" aria-label={`Show ${e.name}'s EQ and effects`} onClick={() => onSelect(e.id)}>
                    {eq?.bands.length ? <EqThumb state={eq} color={engineColor(e.id)} w={48} h={12} /> : 'EQ'}
                  </PillButton>
                </Tooltip>
                {/* Spacer when this engine has no FX bus — keeps + / fader rows aligned with FX strips. */}
                {FX_STRIPS.includes(e.id) ? <StripFx engine={e.id} name={e.name} s={s} change={change} /> : <div className="ck-fx-spacer" aria-hidden="true" />}
              </>} />
          </div>
        );
      })}
      <Tooltip content="Add any instrument to the mix" side="top">
        <button type="button" className="ck-strip-add" aria-label="Add an instrument to the mix"
          onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); setMenu({ at: { x: r.left, y: r.top }, id: null }); }}>+</button>
      </Tooltip>
      {menu && <ContextMenu at={menu.at} onClose={() => setMenu(null)} title={menu.id ? `${name(menu.id)} · reassign` : 'Add to the mix'}
        find={(q) => {
          if (!menu.id) {
            const t = q.trim().toLowerCase();
            return ENGINES.filter((e) => !t || `${e.name} ${e.what} ${e.id}`.toLowerCase().includes(t)).map((e) => ({
              id: e.id, label: e.name, sub: gone.includes(e.id) ? e.what : 'Already in the mix', checked: !gone.includes(e.id),
              run: () => (gone.includes(e.id) ? add(e.id) : onSelect(e.id)),
            }));
          }
          const t = q.trim().toLowerCase();
          const id = menu.id!;
          const others = ENGINES.filter((e) => e.id !== id)
            .filter((e) => !t || `${e.name} ${e.what} ${e.id}`.toLowerCase().includes(t))
            .map((e) => ({
              id: `eng:${e.id}`,
              label: e.name,
              sub: `Take ${name(id)}'s MIDI jobs · ${e.what}`,
              run: () => { if (gone.includes(e.id)) add(e.id); handoff(id, e.id); },
            }));
          const roles = MIDI_ROLES
            .filter((r) => !t || `${r.label} ${r.line} ${r.id} midi ${r.midi}`.toLowerCase().includes(t))
            .map((r) => ({
              id: `role:${r.id}`,
              label: `${r.label} · MIDI ${r.midi}`,
              sub: s.roles[r.id] === id ? `Playing here · ${r.line}` : `${name(s.roles[r.id])} now · ${r.line}`,
              checked: s.roles[r.id] === id,
              run: () => attachRole(r.id, id),
            }));
          // Instruments first when querying a name (vovov → pipip handoff); roles when querying MIDI words.
          const wantRole = /\b(midi|lead|chord|drum|bass|arp|vocal|chip|jam|nature|texture|break|atmosphere|generate)\b/i.test(t);
          return wantRole ? [...roles, ...others] : [...others, ...roles];
        }}
        findPlaceholder="Find an instrument or MIDI channel"
        sections={menu.id ? [
          {
            title: 'Have another instrument play these jobs',
            items: ENGINES.filter((e) => e.id !== menu.id).map((e) => ({
              id: `eng:${e.id}`,
              label: e.name,
              sub: gone.includes(e.id) ? `${e.what} · not in the mix yet` : e.what,
              run: () => { if (gone.includes(e.id)) add(e.id); handoff(menu.id!, e.id); },
            })),
          },
          {
            title: 'Attach to MIDI channel',
            items: MIDI_ROLES.map((r) => ({
              id: `role:${r.id}`,
              label: `${r.label} · MIDI ${r.midi}`,
              sub: s.roles[r.id] === menu.id ? `Playing here · ${r.line}` : `${name(s.roles[r.id])} now · ${r.line}`,
              checked: s.roles[r.id] === menu.id,
              run: () => attachRole(r.id, menu.id!),
            })),
          },
          { items: [
            { id: 'select', label: 'Show its EQ and effects', run: () => onSelect(menu.id!) },
            { id: 'mute', label: s.engines[menu.id].on ? 'Mute' : 'Unmute', run: () => change({ engines: { [menu.id!]: { on: !s.engines[menu.id!].on } } }) },
            { id: 'remove', label: 'Remove from the mix', danger: true, run: () => remove(menu.id!) },
          ] },
        ] : [{
          title: 'Add to the mix',
          items: ENGINES.map((e) => ({
            id: e.id,
            label: e.name,
            sub: gone.includes(e.id) ? e.what : 'Already in the mix',
            checked: !gone.includes(e.id),
            run: () => (gone.includes(e.id) ? add(e.id) : onSelect(e.id)),
          })),
        }]} />}
    </div>
  );
}

const GONE_KEY = 'ozo.streams.mixer:removed';
const ORDER_KEY = 'ozo.streams.mixer:order';
function readStripOrder(): EngineId[] {
  try {
    const v = JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is EngineId => ENGINES.some((e) => e.id === x)) : [];
  } catch { return []; }
}

/** An engine's mono glyph (brand/engine-icons) by its name; none for strips without one (breaks, atmosphere, Generate). */
function glyphFor(id: string) {
  const g = GLYPHS.find((x) => x.name === id);
  return g ? <MonoGlyph engine={g} size={13} /> : undefined;
}

/** vovov's extras and the "Sounds good" header (the strips and every EQ live in the mixer at the foot of the page). */
export function MixerPanel({ s, change, connected, onLike }: { s: StreamSound; change: Change; meters?: Meters | null; connected: boolean | null; onLike: ReactLike }) {
  return (
    <div className="ck-mixer-wrap">
      <div className="ck-mixer-head">
        <p className="dim">The strips, every EQ and the effects are in the mixer at the foot of the page (Mixer in the header).</p>
        <SoundsGood onLike={onLike} />
      </div>
      <NotConnected connected={connected} />
      <VovovControls s={s} change={change} />
    </div>
  );
}

/** vovov's own controls: how often it sings and in which style (shown for vovov in the mixer console). */
export function VovovControls({ s, change }: { s: StreamSound; change: Change }) {
  return (
    <fieldset className="ck-vovov" data-engine="vovov" style={engineStyle('vovov')}>
      <legend>vovov <span className="dim">vocals</span></legend>
      <Slider label="Amount" value={s.vovov.amount} min={0} max={1} step={0.05} defaultValue={0.5} effects={false}
        display={s.vovov.amount === 0 ? 'never' : s.vovov.amount < 0.4 ? 'now and then' : s.vovov.amount > 0.6 ? 'often' : "the engine's own"} onChange={(amount) => change({ vovov: { amount } })} />
      <Select label="Style" layout="stack" value={s.vovov.style ?? AUTO} options={STYLE_OPTS.some((o) => o.value === (s.vovov.style ?? AUTO)) ? STYLE_OPTS : [...STYLE_OPTS, { value: s.vovov.style!, label: s.vovov.style! }]} onChange={(v) => change({ vovov: { style: v || null } })} />
    </fieldset>
  );
}

/** Effect automation, EDM-style: the moves the engine plays on the sections (builds, risers, pumps, throws, wobble,
 *  breakdowns, long rides, blend transitions), how deep they go, and each one on or off. */
export function AutomationPanel({ s, change, connected }: { s: StreamSound; change: Change; connected: boolean | null }) {
  const a = s.automation;
  return (
    <div className="ck-auto" data-off={a.on ? undefined : ''}>
      <NotConnected connected={connected} />
      <Toggle label="Automation" description={a.on ? 'The engine rides its effects on the sections, the way an EDM mix does' : 'Off: effects stay where the mix sets them'} checked={a.on} onChange={(on) => change({ automation: { on } })} />
      <Slider label="Amount" value={a.amount} min={0} max={1} step={0.05} defaultValue={0.5} effects={false} disabled={!a.on}
        display={a.amount === 0.5 ? 'as designed' : a.amount < 0.5 ? `subtler (${Math.round(a.amount * 100)}%)` : `deeper (${Math.round(a.amount * 100)}%)`} onChange={(amount) => change({ automation: { amount } })} />
      <div className="ck-moves" role="group" aria-label="Moves">
        {AUTO_MOVES.map((m) => <Toggle key={m.id} label={m.name} description={m.what} checked={a.moves[m.id]} onChange={(on) => change({ automation: { moves: { [m.id]: on } } })} />)}
      </div>
    </div>
  );
}

type ReactLike = (note: string) => Promise<SoundLike | null>;
const hm = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const where = (l: SoundLike) => [l.context.station ? `station ${l.context.station}` : null, l.context.genre ? `genre ${l.context.genre}` : null].filter(Boolean).join(' · ') || 'nothing named was playing';

/** Save this mix as a preset (station/genre context). Autopilot training uses the separate "Sounds good" control. */
export function SoundsGood({ onLike, compact = false }: { onLike: ReactLike; compact?: boolean }) {
  const [note, setNote] = useState('');
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const l = await onLike(note);
    setBusy(false);
    if (l) { setNote(''); setSaid({ ok: true, text: `Preset saved: ${where(l)}.` }); }
    else setSaid({ ok: false, text: "Couldn't save it: presets aren't answering yet." });
  };
  return (
    <div className={`ck-like${compact ? ' compact' : ''}`}>
      <form className="ck-like-row" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <PrimaryButton type="submit" disabled={busy} className="ck-like-btn"><StarIcon size={14} /> Save preset</PrimaryButton>
        {compact ? null : <TextField label="Note (optional)" value={note} onChange={setNote} placeholder="warm, the bass sits right" />}
      </form>
      {said && <p className={said.ok ? 'ck-like-said' : 'ck-offline'} role="status">{said.text}</p>}
    </div>
  );
}

/** Autopilot training signal: "this mix/moment sounds good" — separate from Save preset. */
export function SoundsGoodTrain({ onLike }: { onLike: ReactLike }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  return (
    <span className="ck-train">
      <Tooltip content="Tell Autopilot this moment sounds good — trains later station mixes">
        <PrimaryButton
          size="sm"
          disabled={busy}
          className="ck-like-btn ck-train-btn"
          onClick={() => {
            void (async () => {
              setBusy(true);
              const l = await onLike('autopilot:sounds-good');
              setBusy(false);
              setSaid(l ? 'Noted for Autopilot.' : "Couldn't note it.");
            })();
          }}
        >
          <StarIcon size={14} /> Sounds good
        </PrimaryButton>
      </Tooltip>
      {said ? <span className="dim ck-train-said" role="status">{said}</span> : null}
    </span>
  );
}

/** The liked mixes, newest first, filterable by station: Load puts one back as the mix (after a confirm), Delete removes it. */
export function LikedMixes({ likes, onLoad, onDelete }: { likes: SoundLike[] | null; onLoad: (l: SoundLike) => void; onDelete: (id: string) => void }) {
  const [station, setStation] = useState(AUTO);
  const [ask, setAsk] = useState<{ kind: 'load' | 'delete'; like: SoundLike } | null>(null);
  const stations = useMemo(() => [...new Set((likes ?? []).map((l) => l.context.station).filter((x): x is string => !!x))].sort(), [likes]);
  const shown = (likes ?? []).filter((l) => !station || l.context.station === station);
  return (
    <Collapsible title="Liked mixes" meta={likes === null ? 'not connected' : `${likes.length} kept`} storageKey="ozo.streams.cockpit.likes">
      {likes === null ? <p className="dim">The liked mixes aren't answering yet.</p> : <>
        {stations.length > 0 && <Select label="Station" layout="stack" value={station} options={[{ value: AUTO, label: 'Every station' }, ...stations.map((x) => ({ value: x, label: x }))]} onChange={setStation} />}
        {shown.length === 0 ? <p className="dim">Nothing kept yet. Hit Save preset when the mix is right.</p> : (
          <ul className="ck-likes">
            {shown.map((l) => (
              <li key={l.id}>
                <div className="ck-likes-top"><b>{hm(l.at)}</b>{l.context.station && <Badge tone="info">{l.context.station}</Badge>}{l.context.genre && <Badge>{l.context.genre}</Badge>}</div>
                {l.note && <p className="ck-likes-note">{l.note}</p>}
                <div className="ck-likes-acts">
                  <PillButton size="sm" onClick={() => setAsk({ kind: 'load', like: l })}>Load</PillButton>
                  <PillButton size="sm" onClick={() => setAsk({ kind: 'delete', like: l })}>Delete</PillButton>
                </div>
              </li>
            ))}
          </ul>
        )}
      </>}
      <ConfirmDialog open={ask?.kind === 'load'} title="Load this mix?" body={ask ? `The stream's sound becomes the mix kept ${hm(ask.like.at)} (${where(ask.like)}). It applies live at once.` : ''} confirmLabel="Load"
        onCancel={() => setAsk(null)} onConfirm={() => { if (ask) onLoad(ask.like); setAsk(null); }} />
      <ConfirmDialog open={ask?.kind === 'delete'} title="Delete this liked mix?" body={ask ? `The mix kept ${hm(ask.like.at)} (${where(ask.like)}) is removed from the list. This can't be undone.` : ''} confirmLabel="Delete" danger
        onCancel={() => setAsk(null)} onConfirm={() => { if (ask) onDelete(ask.like.id); setAsk(null); }} />
    </Collapsible>
  );
}
