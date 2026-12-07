// The radio's controls (radio.ts): play and pause, a station or genre, volume, off; plus a way to the jam keys. Used on
// the studio's home (the one-click Radio button) and in the radio pop, so it can be steered from any page.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { PauseIcon, PillButton, PlayIcon, Select, Slider } from 'maia-ui';
import { foldPop, openPop } from '../pops/registry';
import { radio } from './radio';
import './radio.css';

export function RadioPanel({ compact = false }: { compact?: boolean }) {
  const s = useSyncExternalStore(radio.subscribe, radio.get, radio.get);
  const playing = s.on && !s.paused;
  // The picker lists every station before the first Play (fm's synced stations first; Deep and dubby by default).
  useEffect(() => { void radio.loadStations(); }, []);
  // A synced station's place on the shared clock, every two seconds while it plays.
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => { if (!playing) { setLine(null); return; } const f = () => setLine(radio.stationNow()); f(); const i = setInterval(f, 2000); return () => clearInterval(i); }, [playing, s.station]);
  return (
    <div className={compact ? 'radio-panel compact' : 'radio-panel'}>
      <div className="radio-row">
        <PillButton size={compact ? 'sm' : 'lg'} className="radio-play" pressed={playing} disabled={s.busy} onClick={() => { const first = !s.on; void radio.toggle(); if (first && !compact) foldPop('radio'); }}
          aria-label={playing ? 'Pause the radio' : 'Play the radio: ozo fm as background music'}>
          {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}<span>{s.busy ? 'Starting…' : playing ? 'Pause' : s.paused ? 'Carry on' : 'Radio'}</span>
        </PillButton>
        {s.on && <PillButton size="sm" onClick={() => radio.stop()} aria-label="Turn the radio off">Off</PillButton>}
        <PillButton size="sm" onClick={() => openPop('kekek')} title="Open kekek, the jam keys: the radio's scale on a keyboard">Jam keys</PillButton>
      </div>
      <p className="radio-now" aria-live="polite">{s.error ?? (s.on ? (s.paused ? `Paused · ${s.now}` : s.now || 'Tuning in…') : (typeof __OZO_ISLAND__ !== 'undefined' && __OZO_ISLAND__ ? 'ozo fm, made live on this device, while you play.' : 'ozo fm, made live in your browser, while you play.'))}</p>
      {s.on && !s.paused && s.blocked && <p className="radio-now" role="alert">The browser is holding the sound back. Click or tap anywhere to start it.</p>}
      {line && <p className="radio-now radio-station-line">{line}</p>}
      <div className="radio-row">
        <Select label="Station" layout="bare" value={s.station} options={radio.stations().map((x) => ({ value: x.id, label: x.label }))} onChange={(v) => radio.setStation(v)} />
        <div className="radio-vol"><Slider label="Radio volume" value={s.volume} min={0} max={1} step={0.01} defaultValue={0.5} display={`${Math.round(s.volume * 100)}%`} onChange={(v) => radio.setVolume(v)} /></div>
      </div>
    </div>
  );
}

export const Body = () => <RadioPanel compact />;
export function Strip() {
  const s = useSyncExternalStore(radio.subscribe, radio.get, radio.get);
  return <span className="pop-strip">{s.on ? (s.paused ? 'Radio paused' : s.now || 'Radio') : 'Radio off'}</span>;
}
