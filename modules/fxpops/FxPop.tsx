// The one effect-pop panel, drawn from the effect's descriptors (catalog.ts): where it works (a mixer node, or a
// captured buffer), bypass, dry/wet, the preset row when the effect has presets, input and output meters, then every
// param by its group (a slider, or a choice for an option list). Nothing per effect is written by hand. maia-ui only;
// the chrome is the current DockWindow look (the pop design pass may swap it).
import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { Dropzone, Help, LevelMeter, Param, PillButton, PrimaryButton, Segmented, Select, Slider, TabPanel, Tabs, Toggle } from 'maia-ui';
import { fromUnit, toUnit, type ParamSpec } from '../synths/engine/types';
import type { PopModule } from '../pops/registry';
import { fxStore, type FxPopStore } from './store';
import './fxpops.css';

/** A value as people read it (Hz, ms, %, st, dB…). */
export function show(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[Math.round(v)] ?? String(v);
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (spec.unit === 'ms') return `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`;
  if (!spec.unit && spec.max === 1 && spec.min >= 0) return `${Math.round(v * 100)}%`;
  return `${Number(v.toFixed(2))}${spec.unit ? ` ${spec.unit}` : ''}`;
}

/** One param as a maia-ui control: a choice (Segmented up to four options, else Select), or a Param slider (log
 *  params move along their curve). */
export function ParamControl({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange: (v: number) => void }) {
  if (spec.options) {
    const options = spec.options.map((label, i) => ({ value: String(i), label }));
    return spec.options.length <= 4
      ? <Segmented label={spec.label} showLabel value={String(Math.round(value))} options={options} onChange={(v) => onChange(Number(v))} />
      : <Select label={spec.label} layout="stack" value={String(Math.round(value))} options={options} onChange={(v) => onChange(Number(v))} />;
  }
  if (spec.curve === 'log') {
    return <Param variant="slider" label={spec.label} min={0} max={1} step={0.001} value={toUnit(spec, value)} defaultValue={toUnit(spec, spec.default)}
      format={(u) => show(spec, fromUnit(spec, u))} onChange={(u) => onChange(fromUnit(spec, u))} />;
  }
  return <Param variant="slider" label={spec.label} min={spec.min} max={spec.max} step={spec.step} value={value} defaultValue={spec.default} format={(v) => show(spec, v)} onChange={onChange} />;
}

export function Meters({ store }: { store: FxPopStore }) {
  const [lv, setLv] = useState(() => store.levels());
  const on = useSyncExternalStore(store.subscribe, () => store.get().attached);
  useEffect(() => {
    if (!on) { setLv(store.levels()); return; }
    const t = setInterval(() => setLv(store.levels()), 80);
    return () => clearInterval(t);
  }, [on, store]);
  return (
    <div className="fxp-meters">
      <LevelMeter label="Input" level={lv.input.rms} peak={lv.input.peak} />
      <LevelMeter label="Output" level={lv.output.rms} peak={lv.output.peak} />
    </div>
  );
}

/** Where the effect works (a mixer node, or a captured buffer), its on/off buttons and what it is on now. */
export function Where({ store }: { store: FxPopStore }) {
  const s = useSyncExternalStore(store.subscribe, store.get, store.get);
  // An effect already sitting on the master picks up instruments that were playing before it was put on.
  useEffect(() => { if (s.where === 'bus' && s.attached) store.attach(s.target); }, [store, s.where, s.attached, s.target]);
  return (
    <>
      <Segmented label="Works on" value={s.where} onChange={(w) => store.choose(w)}
        options={[{ value: 'bus', label: 'A mixer track' }, { value: 'buffer', label: 'A capture' }]} />
      {s.where === 'bus' ? (
        <div className="fxp-row">
          <Select label="On" value={s.target} options={store.targets().map((t) => ({ value: t.id, label: t.name }))} onChange={(t) => (s.attached ? store.attach(t) : store.setTarget(t))} />
          {s.attached ? <PillButton onClick={() => store.detach()}>Take off</PillButton> : <PrimaryButton onClick={() => store.attach()}>Put on</PrimaryButton>}
        </div>
      ) : (
        <>
          <div className="fxp-row">
            <PrimaryButton disabled={s.busy} onClick={() => void store.fromCapture()}>{s.busy ? 'Taking…' : 'Take the capture buffer'}</PrimaryButton>
            {s.attached && <PillButton onClick={() => store.stopBuffer()}>Stop</PillButton>}
          </div>
          <Dropzone label="Or drop an audio file" accept="audio/*" hint="Looped through the effect, in memory; never uploaded or saved." onFiles={(f) => { if (f[0]) void store.fromFile(f[0]); }} />
        </>
      )}
      <p className="fxp-dim">{s.attached ? <>On <b>{s.source}</b></> : 'Off. Nothing changes until you press a button.'}</p>
      {s.problem && <p className="fxp-msg" role="status">{s.problem}</p>}
    </>
  );
}

function makeBody(type: string): ComponentType {
  return function FxBody() {
    const store = fxStore(type);
    const s = useSyncExternalStore(store.subscribe, store.get, store.get);
    const spec = store.spec;
    const groups = spec.groups;
    const [group, setGroup] = useState(groups[0]?.name ?? '');
    const many = groups.length > 1;
    const shown = many ? groups.filter((g) => g.name === group) : groups;
    return (
      <div className="fxp">
        <p className="fxp-dim">{spec.line}</p>
        <Where store={store} />
        <Meters store={store} />
        <div className="fxp-row">
          <Toggle label="Bypass" description={s.on ? 'Effect on' : 'Effect bypassed'} checked={!s.on} onChange={(b) => store.setOn(!b)} />
        </div>
        <Slider label="Dry / wet" value={s.mix} min={0} max={1} step={0.01} defaultValue={1} display={`${Math.round(s.mix * 100)}% wet`} onChange={(m) => store.setMix(m)} />
        {spec.presets.length > 0 && (
          <div className="fxp-presets" role="group" aria-label="Presets">
            {spec.presets.map((p) => <PillButton key={p.name} size="sm" title={p.why} onClick={() => store.preset(p.name)}>{p.name}</PillButton>)}
          </div>
        )}
        {many && (groups.length <= 5
          ? <Tabs id={`fxp-${type}`} label={`${spec.title} controls`} value={group} onChange={setGroup} tabs={groups.map((g) => ({ value: g.name, label: g.name }))} />
          : <Select label="Controls" value={group} options={groups.map((g) => ({ value: g.name, label: g.name }))} onChange={setGroup} />)}
        <TabPanel id={`fxp-${type}`} value={group}>
          <div className="fxp-params">
            {shown.flatMap((g) => g.params).map((p) => <ParamControl key={p.id} spec={p} value={s.values[p.id] ?? p.default} onChange={(v) => store.setParam(p.id, v)} />)}
          </div>
        </TabPanel>
        <div className="fxp-row">
          <PillButton size="sm" onClick={() => store.reset()}>Reset to defaults</PillButton>
          <Slider label="Tempo (synced times)" value={s.bpm} min={40} max={300} step={1} defaultValue={120} display={`${s.bpm} BPM`} onChange={(b) => store.setTempo(b)} />
        </div>
        <Help>A captured buffer plays about 7 dB under its saved level and fades in. Closing the pop takes the effect off.</Help>
      </div>
    );
  };
}

function makeStrip(type: string): ComponentType {
  return function FxStrip() {
    const store = fxStore(type);
    const s = useSyncExternalStore(store.subscribe, store.get, store.get);
    return (
      <span className="fxp-strip">
        {s.attached ? <PillButton size="sm" onClick={() => store.close()}>Off</PillButton> : <PillButton size="sm" onClick={() => store.attach()}>On the master</PillButton>}
        <span>{s.attached ? `${s.on ? 'on' : 'bypassed'} · ${Math.round(s.mix * 100)}% wet` : 'off'}</span>
      </span>
    );
  };
}

const made = new Map<string, PopModule>();
/** The pop module for one effect type (registry.ts PopModule). */
export function popFor(type: string): PopModule {
  let m = made.get(type);
  if (!m) made.set(type, m = { Body: makeBody(type), Strip: makeStrip(type), close: () => fxStore(type).close() });
  return m;
}
