// starfield sky: the Look panel (maia-ui controls only). Presets (the three purple melds, Calm, Gravity), the sky
// (shader or mood, speed, intensity, hue, ripple, comets, haze, bodies, gravity, merge rate, emission, quasars), the
// shape (iris-lab's masks and starfield's own), the glass, Performance mode, the events (on/off, frequency, snooze)
// and "Save this state". Two maia-ui DockWindows in one DockDeck ('starfield.dock.v1'): Look, and Shape.
import { useEffect, useReducer, useState } from 'react';
import { DockDeck, DockWindow, PillButton, Segmented, Select, Slider, TextField, Toggle, dockDeck } from 'maia-ui';
import { snoozeEnd, snoozed, type Frequency } from './director';
import { MASK_LABEL, SKY_MASKS, parseSkyState, stateFile, stateJson, type MoodChoice, type Overlay, type SkyLook, type SkyMask, type SkyShape, type SkyState } from './look';
import { PRESETS, savedStates, storeState } from './library';
import type { SkyHandle } from './mountSky';

export const DOCK_KEY = 'starfield.dock.v1';
export const DOCK_IDS = ['sky-look', 'sky-shape'] as const;
/** Open or close both panels together (the Look pill). */
export function toggleSkyPanels() {
  const d = dockDeck(DOCK_KEY);
  const open = DOCK_IDS.some((id) => d.item(id).open);
  for (const id of DOCK_IDS) (open ? d.close(id) : d.open(id));
}

const OVERLAYS: { value: Overlay; label: string }[] = [{ value: 'gravity', label: 'Gravity (iris bodies)' }, { value: 'calm', label: 'Calm (star drift)' }, { value: 'none', label: 'Iris only' }];
const MOODS: { value: MoodChoice; label: string }[] = [
  { value: 'auto', label: 'Auto (follows what waits)' }, { value: 'idle', label: 'Idle' }, { value: 'thinking', label: 'Thinking' },
  { value: 'listening', label: 'Listening' }, { value: 'waiting', label: 'Waiting' }, { value: 'done', label: 'Done' }, { value: 'error', label: 'Error' },
];
const FREQS: { value: Frequency; label: string }[] = [{ value: 'calm', label: 'Calm' }, { value: 'normal', label: 'Normal' }, { value: 'lively', label: 'Lively' }];
const pct = (v: number) => `${Math.round(v * 100)}%`;
const n2 = (v: number) => v.toFixed(2);

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The deck with both panels. `page` is the layout's key (one layout per page). */
export function SkyPanels({ sky, page = 'command' }: { sky: SkyHandle; page?: string }) {
  return (
    <DockDeck page={page} storageKey={DOCK_KEY} keys={null} peekLabel="Look" dissolveColors={['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a']}>
      <LookPanel sky={sky} />
    </DockDeck>
  );
}

function LookPanel({ sky }: { sky: SkyHandle }) {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => sky.subscribe(bump), [sky]);
  const look = sky.look(), state = sky.state(), ev = sky.events(), att = sky.attention();
  const [name, setName] = useState(state.name);
  const [preset, setPreset] = useState('');
  const [msg, setMsg] = useState('');
  const [saved, setSaved] = useState(savedStates);
  const L = (p: Partial<SkyLook>) => sky.setLook({ ...look, ...p });
  const S = (p: Partial<SkyShape>) => sky.setState({ ...state, blendSeconds: state.blendSeconds, shape: { ...state.shape, ...p } });
  const num = (label: string, key: keyof SkyLook, min: number, max: number, step = 0.01, fmt: (v: number) => string = n2) => (
    <Slider label={label} value={look[key] as number} min={min} max={max} step={step} display={fmt(look[key] as number)} onChange={(v) => L({ [key]: v } as Partial<SkyLook>)} />
  );
  const sh = state.shape, m = sh.mask;
  const shapeNum = (label: string, key: keyof SkyShape, min: number, max: number, step: number, fmt: (v: number) => string = String) => (
    <Slider label={label} value={sh[key] as number} min={min} max={max} step={step} display={fmt(sh[key] as number)} onChange={(v) => S({ [key]: v } as Partial<SkyShape>)} />
  );
  const applyPreset = (id: string) => {
    setPreset(id);
    const p = PRESETS.find((x) => x.id === id) ?? saved.map((s) => ({ id: `saved:${s.name}`, state: s, look: s.sky ?? {} })).find((x) => x.id === id);
    if (!p) return;
    if (p.state) { sky.setState(p.state); setName(p.state.name); }
    // The wormhole options are off unless the preset turns them on (so Nebula Glass comes back exactly).
    sky.setLook({ ...look, spiral: 0, meld: 0, kaleido: 0, ...p.look });
  };
  const onSave = () => {
    try {
      const s: SkyState = parseSkyState({ ...state, live: undefined, notes: undefined, candidate: undefined, name: name.trim() || 'Sky state', sky: { ...look } });
      setSaved(storeState(s));
      download(stateFile(s.name), stateJson(s));
      setMsg(`Saved “${s.name}” here and downloaded ${stateFile(s.name)}.`);
    } catch (e) { setMsg(`Could not save: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const now = Date.now();
  const options = [
    { value: '', label: 'Choose a preset…' },
    ...PRESETS.map((p) => ({ value: p.id, label: p.name })),
    ...saved.map((s) => ({ value: `saved:${s.name}`, label: `Saved: ${s.name}` })),
  ];
  return (
    <>
    <DockWindow id="sky-look" title="Look" strip={<span className="sky-note">{state.name}</span>} defaultSide="right">
      <div className="sky-panel">
      <section aria-label="Presets">
        <Select label="Preset" value={preset} options={options} onChange={applyPreset} wide />
        <p className="sky-note">Now: {state.name}{sky.mood() !== 'idle' ? ` · mood ${sky.mood()}` : ''}</p>
      </section>
      <section aria-label="Sky">
        <h3>Sky</h3>
        <Select label="Shader" value={look.overlay} options={OVERLAYS} onChange={(v) => L({ overlay: v })} wide />
        <Select label="Mood" value={look.mood} options={MOODS} onChange={(v) => L({ mood: v })} wide />
        {num('Speed', 'speed', 0, 2)}
        {num('Intensity', 'intensity', 0, 1, 0.01, pct)}
        {num('Iris', 'iris', 0, 1, 0.01, pct)}
        {num('Hue', 'hue', 0, 1)}
        {num('Ripple', 'ripple', 0, 1, 0.01, pct)}
        {num('Comets', 'comets', 0, 1, 0.01, pct)}
        {num('Haze', 'haze', 0, 1, 0.01, pct)}
        {num('Bodies', 'bodies', 1, 3, 1, String)}
        {num('Gravity', 'gravity', 0.2, 2)}
        {num('Merge rate', 'mergeRate', 0, 2)}
        {num('Emission', 'emission', 0, 1, 0.01, pct)}
        {num('Quasars', 'quasars', 0, 1, 0.01, pct)}
        {num('Spiral ripple', 'spiral', 0, 1, 0.01, pct)}
        {num('Meld', 'meld', 0, 1, 0.01, pct)}
        {num('Kaleidoscope', 'kaleido', 0, 12, 1, (v) => (v >= 6 ? `${Math.round(v)} segments` : 'off'))}
      </section>
      <section aria-label="Glass">
        <h3>Glass</h3>
        {num('Glass tint', 'tint', 0.35, 0.95, 0.01, pct)}
        {num('Blur', 'blur', 0, 40, 1, (v) => `${v}px`)}
        <Toggle label="Performance mode" description="Sky off; events become a still marker." checked={look.performance} onChange={(v) => L({ performance: v })} />
      </section>
      <section aria-label="Events">
        <h3>Events</h3>
        <Toggle label="Sky events" description="Now and then, one calm event points at something waiting." checked={ev.enabled} onChange={(v) => sky.setEvents({ ...ev, enabled: v })} />
        <Segmented label="How often" value={ev.frequency} options={FREQS} onChange={(v) => sky.setEvents({ ...ev, frequency: v })} showLabel />
        <div className="sky-row">
          <PillButton size="sm" onClick={() => sky.setEvents({ ...ev, snoozeUntil: snoozeEnd('hour', new Date()) })}>Snooze 1 hour</PillButton>
          <PillButton size="sm" onClick={() => sky.setEvents({ ...ev, snoozeUntil: snoozeEnd('tomorrow', new Date()) })}>Until tomorrow</PillButton>
          {snoozed(ev, now) && <PillButton size="sm" onClick={() => sky.setEvents({ ...ev, snoozeUntil: 0 })}>Resume</PillButton>}
          <PillButton size="sm" onClick={() => sky.fireNow()} disabled={!att?.count}>Show one now</PillButton>
        </div>
        <p className="sky-note" aria-live="polite">
          {att ? `${att.count} waiting.` : 'Checking what waits…'}{snoozed(ev, now) ? ` Snoozed until ${new Date(ev.snoozeUntil).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.` : ''}
        </p>
      </section>
      <section aria-label="Save this state">
        <h3>Save this state</h3>
        <TextField label="Name" value={name} onChange={setName} placeholder="Sky state" />
        <div className="sky-row"><PillButton size="sm" onClick={onSave}>Save this state</PillButton></div>
        {msg && <p className="sky-note" role="status">{msg}</p>}
      </section>
      </div>
    </DockWindow>
    <DockWindow id="sky-shape" title="Shape" strip={<span className="sky-note">{MASK_LABEL[m]}</span>} defaultSide="right">
      <div className="sky-panel">
      <section aria-label="Shape">
        <h3>Shape</h3>
        <Select label="Shape" value={m} options={SKY_MASKS.map((v) => ({ value: v, label: MASK_LABEL[v] }))} onChange={(v: SkyMask) => S({ mask: v })} wide />
        {m !== 'none' && <>
          {shapeNum('Width', 'width', 10, 100, 1, (v) => `${v}%`)}
          {shapeNum('Height', 'height', 10, 100, 1, (v) => `${v}%`)}
          {shapeNum('Horizontal position', 'centerX', 0, 100, 1, (v) => `${v}%`)}
          {shapeNum('Vertical position', 'centerY', 0, 100, 1, (v) => `${v}%`)}
          {(m === 'eye' || m === 'wormhole' || m === 'event-horizon') && shapeNum('Arch', 'arch', 1, 50, 1)}
          {(m === 'torus' || m === 'event-horizon' || m === 'star-gate') && shapeNum('Ring opening', 'ringHole', 0.1, 0.8, 0.05, n2)}
          {(m === 'helix' || m === 'galaxy-arm') && shapeNum('Turns', 'helixTurns', 1, 6, 1)}
          {(m === 'helix' || m === 'galaxy-arm' || m === 'event-horizon') && shapeNum('Strand thickness', 'helixThickness', 0.5, 7, 0.5)}
          {(m === 'segmented-pillar' || m === 'star-gate') && <>{shapeNum('Segments', 'segments', 2, 12, 1)}{shapeNum('Segment gap', 'segmentGap', 0, 0.75, 0.05, n2)}</>}
          {shapeNum('Softness', 'softness', 0, 8, 0.1, n2)}
          {shapeNum('Opacity', 'opacity', 0, 1, 0.01, pct)}
        </>}
      </section>
      </div>
    </DockWindow>
    </>
  );
}
