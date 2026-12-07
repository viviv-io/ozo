// The Instruments panel (7 Dec 2026): a side panel docked beside ozo fm, so the station keeps playing behind it. Two
// tabs. This station: the lead voice, tone / envelope / level, each layer's mix, an A/B against the built-in sound, notes,
// and keep / drop for the voices the picker offers. Genre pools: which voices each genre draws from (LeadStudio.tsx).
// Everything applies while it plays (engine.setTune); the tune is saved per station on this machine, and the notes go
// in a small JSON (leadTuneStore.ts) a later session can read. Every control is maia-ui's.
import { useEffect, useMemo, useState } from 'react';
import { Badge, PillButton, Segmented, Select, SidePanel, Slider, Tabs, TabPanel, TextField, Toggle, type SidePanelStore } from 'maia-ui';
import { GenrePools } from './LeadStudio';
import { voiceCatalog, voiceFor, voiceName, ENGINE_LABEL, poolFor, type LeadEngine } from './leadPick';
import { MIX_LAYERS, defaultTune, isNeutral, type MixLayer, type StationTune, type Verdict } from './leadTune';
import { loadTune, notesJson, saveTune } from './leadTuneStore';
import { blendAt, lead as leadGenre } from './genres';

type Tab = 'station' | 'pools';
const MIX_LABEL: Record<MixLayer, string> = { lead: 'Lead', arps: 'Arps', bass: 'Bass', pad: 'Pad', drums: 'Drums' };

export interface PanelProps {
  store: SidePanelStore;
  /** The station's id (or "wander"), its title, and the station's seed (shown, never changed). */
  stationKey: string;
  stationName: string;
  /** What is sounding now: the radio's layer list, and the puck. */
  layers: () => string;
  puck: () => { x: number; y: number };
  /** Apply a tune to the radio (null: none). */
  apply: (t: StationTune | null) => void;
  onTune: (x: number, y: number) => void;
}

export function InstrumentPanel(p: PanelProps) {
  const [tab, setTab] = useState<Tab>('station');
  const [tune, setTune] = useState<StationTune>(() => loadTune(p.stationKey));
  const [now, setNow] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { const t = loadTune(p.stationKey); setTune(t); p.apply(isNeutral(t) && t.on ? null : t); }, [p.stationKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const id = setInterval(() => setNow(p.layers()), 1000); setNow(p.layers()); return () => clearInterval(id); }, [p]);
  const catalog = useMemo(() => voiceCatalog(), []);
  const edit = (next: StationTune) => { setTune(next); saveTune(p.stationKey, next); p.apply(isNeutral(next) && next.on ? null : next); };
  const tuned = !isNeutral(tune);
  const soundingVoice = now.split(' · ')[0] ?? '';
  const g = leadGenre(blendAt(p.puck()));
  // The voices the picker offers here: this genre's pool, the voice sounding, and any the listener has noted.
  const offered = useMemo(() => {
    const ids = new Set<string>(poolFor(g).map(([id]) => id));
    if (voiceFor(soundingVoice)) ids.add(soundingVoice);
    for (const id of Object.keys(tune.voices)) ids.add(id);
    return [...ids].filter((id) => voiceFor(id));
  }, [g, soundingVoice, tune.voices]);
  const options = [{ value: '', label: 'Auto: picked for the genre' }, { value: 'pipip', label: 'pipip (the chip)' }, ...(Object.keys(ENGINE_LABEL) as LeadEngine[]).flatMap((e) => catalog.filter((v) => v.engine === e).map((v) => ({ value: v.id, label: `${ENGINE_LABEL[e].split(' ')[0]} · ${v.preset}` })))];
  const voiceNote = (id: string, patch: Partial<{ note: string; verdict: Verdict }>) => edit({ ...tune, voices: { ...tune.voices, [id]: { note: tune.voices[id]?.note ?? '', verdict: tune.voices[id]?.verdict ?? null, ...patch } } });
  const soundingName = voiceFor(soundingVoice) ? voiceName(voiceFor(soundingVoice)!) : soundingVoice === 'pipip' ? 'pipip (the chip)' : soundingVoice;

  const stationTab = (
    <div className="fm-stack">
      <p className="fm-kept-msg">Tuning <b>{p.stationName}</b>{tuned && <> <Badge tone="info">tuned</Badge></>}. Sounding now: <b>{soundingName || 'nothing yet'}</b>. Voice changes land at the next phrase; the sliders move at once.</p>
      <Toggle label="Use my tuning" description="Off plays the built-in sound, to A/B against it. Nothing you set is lost." checked={tune.on} onChange={(on) => edit({ ...tune, on })} />
      <section className="fm-sec" aria-label="Lead voice">
        <span className="fm-label">Lead voice</span>
        <Select<string> label="Lead voice" layout="stack" wide value={tune.lead ?? ''} options={options} onChange={(v) => edit({ ...tune, lead: v || null })} />
        <Slider label="Tone" value={tune.tone} min={-1} max={1} step={0.05} defaultValue={0} display={tune.tone === 0 ? 'preset' : tune.tone.toFixed(2)} onChange={(v) => edit({ ...tune, tone: v })} />
        <Slider label="Envelope" value={tune.env} min={-1} max={1} step={0.05} defaultValue={0} display={tune.env === 0 ? 'preset' : tune.env < 0 ? 'shorter' : 'longer'} onChange={(v) => edit({ ...tune, env: v })} />
        <Slider label="Level" value={tune.level} min={-1} max={1} step={0.05} defaultValue={0} display={tune.level === 0 ? 'preset' : `${tune.level > 0 ? '+' : ''}${(tune.level * 12).toFixed(0)} dB`} onChange={(v) => edit({ ...tune, level: v })} />
      </section>
      <section className="fm-sec" aria-label="Mix">
        <span className="fm-label">Mix</span>
        {MIX_LAYERS.map((l) => <Slider key={l} label={MIX_LABEL[l]} value={tune.mix[l]} min={0} max={2} step={0.05} defaultValue={1} display={tune.mix[l] === 1 ? 'as mixed' : `${Math.round(tune.mix[l] * 100)}%`} onChange={(v) => edit({ ...tune, mix: { ...tune.mix, [l]: v } })} />)}
      </section>
      <section className="fm-sec" aria-label="Voices offered">
        <span className="fm-label">Voices offered for {g.label}</span>
        {offered.map((id) => {
          const v = voiceFor(id)!, n = tune.voices[id];
          return (
            <div key={id} className="fm-stack">
              <span className="fm-label">{voiceName(v)}{id === soundingVoice && <> <Badge tone="info">playing</Badge></>}</span>
              <Segmented<'keep' | 'none' | 'drop'> label={`Verdict for ${voiceName(v)}`} wide value={n?.verdict ?? 'none'} options={[{ value: 'keep', label: 'Keep' }, { value: 'none', label: 'Maybe' }, { value: 'drop', label: 'Drop' }]} onChange={(x) => voiceNote(id, { verdict: x === 'none' ? null : x })} />
              <TextField label={`Note on ${voiceName(v)}`} value={n?.note ?? ''} onChange={(note) => voiceNote(id, { note })} placeholder="too bright, love this one…" />
            </div>
          );
        })}
        <span className="fm-kept-msg">Keep makes the picker choose a voice twice as often for this station; Drop never.</span>
      </section>
      <section className="fm-sec" aria-label="Notes">
        <TextField label={`Note on ${p.stationName}`} value={tune.note} onChange={(note) => edit({ ...tune, note })} placeholder="what this station should feel like" />
        <div className="fm-comfort">
          <PillButton size="sm" className="fm-44" onClick={() => { void navigator.clipboard?.writeText(notesJson()); setMsg('Notes JSON copied.'); }}>Copy notes JSON</PillButton>
          <PillButton size="sm" className="fm-44" disabled={!tuned && tune.on} onClick={() => { edit(defaultTune()); setMsg('Back to the seed: the built-in sound.'); }}>Reset to the seed</PillButton>
        </div>
        <p className="fm-kept-msg" role="status" aria-live="polite">{msg}</p>
      </section>
    </div>
  );

  return (
    <SidePanel store={p.store} label="Instruments" title="Instruments">
      <Tabs<Tab> id="fm-instr-tabs" label="Instruments" value={tab} wide onChange={setTab} tabs={[{ value: 'station', label: 'This station' }, { value: 'pools', label: 'Genre pools' }]} />
      <TabPanel id="fm-instr-tabs" value={tab}>{tab === 'station' ? stationTab : <GenrePools onTune={p.onTune} />}</TabPanel>
    </SidePanel>
  );
}
