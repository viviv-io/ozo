// The cockpit's "tune the sound" area (8 Dec 2026): which instruments may play on the stream and how loud.
// SoundPanel: per fm layer (lead, arps, bass, pad, drums) on/off and a level 0..2; the lead voice (Auto, the genre picks,
// or one forced) and voices that may never play on stream; the Generate engine's short parts. MixerPanel: one maia-ui
// ChannelStrip per synth engine (ENGINES in modules/broadcast/sound.ts), a fader 0..2 with unity marked, its meter when
// the server reports levels; vovov's amount and style; "Sounds good", which keeps this mix with what was playing, and
// the liked mixes. Everything applies live through useStreamSound (a partial POST the server merges).
import { Suspense, lazy, useMemo, useState } from 'react';
import { Badge, ChannelStrip, Checkbox, Collapsible, ConfirmDialog, PillButton, PrimaryButton, Select, Slider, StarIcon, TextField, Toggle, type Option } from 'maia-ui';
import { AUTO_MOVES, ENGINES, GENERATE_PARTS, MIX_LAYERS, type EngineId, type MixLayer, type SoundLike, type StreamSound } from '../../../../modules/broadcast/sound';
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
      <Select label="Lead voice" layout="stack" value={s.lead ?? AUTO} options={leadOpts} onChange={(v) => change({ lead: v || null })} />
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

/** Every synth engine as a strip, vovov's extras, and the "Sounds good" header. */
export function MixerPanel({ s, change, meters, connected, onLike }: { s: StreamSound; change: Change; meters: Meters | null; connected: boolean | null; onLike: ReactLike }) {
  const still = useReducedMotion();
  const [eqOf, setEqOf] = useState<EngineId | null>(null);
  const eqEngine = ENGINES.find((e) => e.id === eqOf) ?? null;
  return (
    <div className="ck-mixer-wrap">
      <div className="ck-mixer-head">
        <p className="dim">One strip per engine. A strip that's off makes no sound and starts no voices. Unity (×1) is the line halfway up.</p>
        <SoundsGood onLike={onLike} />
      </div>
      <NotConnected connected={connected} />
      <div className="ck-mixer" data-meters={meters ? 'on' : 'off'} role="group" aria-label="Engines on the stream">
        {ENGINES.map((e) => {
          const x = s.engines[e.id];
          const eq = s.eq.strips[e.id];
          return (
            <div key={e.id} className="ck-strip" data-off={x.on ? undefined : ''} data-engine={e.id} style={engineStyle(e.id)} title={e.what}>
              <ChannelStrip name={e.name} level={meters?.[e.id] ?? null} still={still}
                fader={{ value: x.level, min: 0, max: 2, step: 0.01, defaultValue: 1, display: x.on ? times(x.level) : 'off', onChange: (level) => change({ engines: { [e.id]: { level } } }) }}
                mute={{ on: !x.on, onChange: (m) => change({ engines: { [e.id]: { on: !m } } }) }}
                inserts={
                  <PillButton size="sm" pressed={eqOf === e.id} className="ck-eq-btn" aria-label={`${eqOf === e.id ? 'Close' : 'Open'} ${e.name}'s EQ`}
                    title={eq?.bands.length ? `${e.name}'s EQ: ${eq.bands.length} band${eq.bands.length === 1 ? '' : 's'}` : `Add an EQ to ${e.name}`} onClick={() => setEqOf(eqOf === e.id ? null : e.id)}>
                    {eq?.bands.length ? <EqThumb state={eq} color={engineColor(e.id)} w={48} h={14} /> : 'EQ'}
                  </PillButton>
                } />
              <span className="ck-strip-what">{e.what}</span>
            </div>
          );
        })}
      </div>
      {eqEngine ? (
        <div className="ck-eq-drawer" data-engine={eqEngine.id} style={engineStyle(eqEngine.id)} role="region" aria-label={`${eqEngine.name}'s EQ`}>
          <div className="ck-eq-drawer-head">
            <span className="ck-eq-drawer-name">{eqEngine.name} EQ</span>
            <span className="dim">{eqEngine.what}</span>
            <span className="ck-grow" />
            {s.eq.strips[eqEngine.id] ? <PillButton size="sm" onClick={() => change({ eq: { strips: { [eqEngine.id]: null } } })}>Remove EQ</PillButton> : null}
            <PillButton size="sm" onClick={() => setEqOf(null)}>Close</PillButton>
          </div>
          <Suspense fallback={<p className="dim">Loading beleb…</p>}>
            <EqEditor title={`${eqEngine.name} EQ`} state={s.eq.strips[eqEngine.id] ?? FLAT} color={engineColor(eqEngine.id)} height={220}
              onChange={(st) => change({ eq: { strips: { [eqEngine.id]: st } } })} />
          </Suspense>
        </div>
      ) : null}
      <fieldset className="ck-vovov" data-engine="vovov" style={engineStyle('vovov')}>
        <legend>vovov <span className="dim">vocals</span></legend>
        <Slider label="Amount" value={s.vovov.amount} min={0} max={1} step={0.05} defaultValue={0.5} effects={false}
          display={s.vovov.amount === 0 ? 'never' : s.vovov.amount < 0.4 ? 'now and then' : s.vovov.amount > 0.6 ? 'often' : "the engine's own"} onChange={(amount) => change({ vovov: { amount } })} />
        <Select label="Style" layout="stack" value={s.vovov.style ?? AUTO} options={STYLE_OPTS.some((o) => o.value === (s.vovov.style ?? AUTO)) ? STYLE_OPTS : [...STYLE_OPTS, { value: s.vovov.style!, label: s.vovov.style! }]} onChange={(v) => change({ vovov: { style: v || null } })} />
      </fieldset>
    </div>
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

/** The prominent button: keeps this mix with what was playing (station, genre), with an optional one-line note. */
export function SoundsGood({ onLike, compact = false }: { onLike: ReactLike; compact?: boolean }) {
  const [note, setNote] = useState('');
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const l = await onLike(note);
    setBusy(false);
    if (l) { setNote(''); setSaid({ ok: true, text: `Remembered: ${where(l)}.` }); }
    else setSaid({ ok: false, text: "Couldn't keep it: the likes aren't answering yet." });
  };
  return (
    <div className={`ck-like${compact ? ' compact' : ''}`}>
      <form className="ck-like-row" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <PrimaryButton type="submit" disabled={busy} className="ck-like-btn"><StarIcon size={14} /> Sounds good</PrimaryButton>
        {compact ? null : <TextField label="Note (optional)" value={note} onChange={setNote} placeholder="warm, the bass sits right" />}
      </form>
      {said && <p className={said.ok ? 'ck-like-said' : 'ck-offline'} role="status">{said.text}</p>}
    </div>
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
        {shown.length === 0 ? <p className="dim">Nothing kept yet. Hit Sounds good when the mix is right.</p> : (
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
