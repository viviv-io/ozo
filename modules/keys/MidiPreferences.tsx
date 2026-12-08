// The global MIDI settings, self-contained: on or off for every synth, which inputs, the channel, transpose, and
// (when a synth page passes its scope) that synth's own channel override, off by default. Made for ozo's Preferences
// "Audio and MIDI" slot; until that slot exists the synth header's MIDI chip (MidiChip.tsx) opens it in a dialog.
// maia-ui controls only.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Checkbox, MidiStatusChip, PillButton, Select, Stepper, Toggle } from 'maia-ui';
import { midiHub } from './midiHub';
import { type MidiChannel, type MidiInputRef, isPushPort } from './midiSettings';
import { useMidiSnapshot } from './useMidiInput';
import { autoOpenSetting } from '../gigig/openSetting';
import { kekekOpenSetting } from '../kekek/openSetting';

const CHANNELS = [{ value: 'omni', label: 'Omni (every channel)' }, ...Array.from({ length: 16 }, (_, i) => ({ value: String(i + 1), label: `Channel ${i + 1}` }))];
const NOTE = { margin: 0, color: 'var(--ink-dim)', fontSize: 'var(--text-sm)' } as const;
const LABEL = { color: 'var(--ink-dim)', fontSize: 'var(--text-sm)', padding: 0, marginBottom: 2 } as const;
const toCh = (v: string): MidiChannel => (v === 'omni' ? 'omni' : Number(v));

/** A clock that ticks while MIDI is on, for activity dots. */
export function useMidiTick(on: boolean, ms = 100): number {
  const [t, setT] = useState(0);
  useEffect(() => { if (!on) return; const id = setInterval(() => setT(performance.now()), ms); return () => clearInterval(id); }, [on, ms]);
  return t;
}

export function MidiPreferences({ scope, scopeName }: { scope?: string; scopeName?: string }) {
  const hub = midiHub();
  const snap = useMidiSnapshot();
  const s = snap.settings;
  const now = useMidiTick(snap.state === 'on');
  const autoOpen = useSyncExternalStore(autoOpenSetting.subscribe, autoOpenSetting.get, autoOpenSetting.get);
  const kekekOpen = useSyncExternalStore(kekekOpenSetting.subscribe, kekekOpenSetting.get, kekekOpenSetting.get);
  const inputs = snap.devices.filter((d) => !isPushPort(d.name));
  const push = snap.devices.some((d) => isPushPort(d.name));
  const chosen = s.inputs === 'all' ? [] : s.inputs;
  const isChosen = (d: MidiInputRef) => chosen.some((r) => r.id === d.id || r.name === d.name);
  const missing = chosen.filter((r) => !inputs.some((d) => d.connected && (d.id === r.id || d.name === r.name)));
  const pick = (d: MidiInputRef, on: boolean) => {
    const rest = chosen.filter((r) => r.id !== d.id && r.name !== d.name);
    const next = on ? [...rest, { id: d.id, name: d.name }] : rest;
    hub.update({ inputs: next.length ? next : 'all' });
  };
  const override = scope ? s.overrides[scope]?.channel : undefined;
  const others = Object.entries(s.overrides).filter(([k]) => k !== scope);

  return (
    <div className="midi-prefs" style={{ display: 'grid', gap: 'var(--form-gap, 12px)' }}>
      <Toggle label="MIDI for every synth" description="Once on, every synth and engine page plays from your MIDI keyboard. Input only: ozo never sends to a device."
        checked={s.on} onChange={(on) => { if (on) void hub.enable(); else hub.disable(); }} />
      <Toggle label="Open chord watch when a controller connects" description="Plug in a MIDI keyboard and the gigig pop opens by itself, naming the chord you play and the key you're in. It never takes the page's keys."
        checked={autoOpen} onChange={(on) => autoOpenSetting.set(on)} />
      <Toggle label="Open kekek when a controller connects" description="On the stream cockpit: plug in a MIDI keyboard and the kekek pop opens by itself, ready to jam on air (gigig stays shut there)."
        checked={kekekOpen} onChange={(on) => kekekOpenSetting.set(on)} />
      {snap.state === 'unsupported' && <p style={NOTE}>This browser can't hear MIDI. Chrome, Edge, Brave or Firefox can.</p>}
      {snap.state === 'asking' && <p style={NOTE} role="status">Asking the browser for MIDI access… answer its prompt.</p>}
      {snap.state === 'denied' && <p style={NOTE} role="status">MIDI access was refused. Allow MIDI for this page in the browser's site settings, then reload.</p>}
      {s.on && snap.state === 'off' && <PillButton size="sm" onClick={() => void hub.enable()}>Open MIDI now</PillButton>}

      <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 6 }}>
        <legend style={LABEL}>Inputs</legend>
        <Checkbox label="All inputs" checked={s.inputs === 'all'} onChange={(on) => hub.update({ inputs: on ? 'all' : inputs.filter((d) => d.connected).map((d) => ({ id: d.id, name: d.name })) })}
          description={s.on && snap.state === 'on' && !inputs.length ? 'No MIDI keyboard yet. Plug one in and it appears here.' : undefined} />
        {s.inputs !== 'all' && inputs.map((d) => (
          <Checkbox key={d.id} label={d.connected ? d.name : `${d.name} (unplugged)`} checked={isChosen(d)} onChange={(on) => pick(d, on)} />
        ))}
        {missing.map((r) => <Checkbox key={`gone-${r.id}`} label={`${r.name} (unplugged)`} checked onChange={() => pick(r, false)} />)}
        {inputs.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} aria-label="Inputs seen">
            {inputs.map((d) => <MidiStatusChip key={d.id} state={d.connected ? 'on' : 'none'} label={d.name} active={now - hub.lastSeen(d.id) < 160} />)}
          </div>
        )}
        {push && <p style={NOTE}>Push 2 is left to senes, which steps aside while Ableton Live has it.</p>}
      </fieldset>

      <Select label="Channel" layout="stack" value={String(s.channel)} options={CHANNELS} onChange={(v) => hub.update({ channel: toCh(v) })} />
      <div style={{ display: 'flex', alignItems: 'end', gap: 8, flexWrap: 'wrap' }}>
        <Stepper label="Transpose" value={s.transpose} min={-48} max={48} step={1} unit="st" onChange={(v) => hub.update({ transpose: v })} />
        <PillButton size="sm" onClick={() => hub.update({ transpose: Math.max(-48, s.transpose - 12) })} aria-label="Octave down">Oct −</PillButton>
        <PillButton size="sm" onClick={() => hub.update({ transpose: Math.min(48, s.transpose + 12) })} aria-label="Octave up">Oct +</PillButton>
        {s.transpose !== 0 && <PillButton size="sm" onClick={() => hub.update({ transpose: 0 })}>Reset</PillButton>}
      </div>

      {scope && (
        <Select label={`${scopeName ?? 'This synth'} listens to`} layout="stack" value={override === undefined ? 'global' : String(override)}
          options={[{ value: 'global', label: 'The global channel (default)' }, ...CHANNELS]}
          onChange={(v) => hub.setOverride(scope, v === 'global' ? null : toCh(v))} />
      )}
      {others.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }}>
          <span style={LABEL}>Synths with their own channel</span>
          {others.map(([k, o]) => (
            <div key={k} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span>{k}: {o.channel === 'omni' ? 'omni' : `channel ${o.channel}`}</span>
              <PillButton size="sm" onClick={() => hub.setOverride(k, null)}>Use global</PillButton>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default MidiPreferences;
