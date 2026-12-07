// The Voices panel on the Generate page: each part built-in or ours, its engine and preset, its level; the A/B switch;
// sing, chip mode and stream caps; the genre voice map; and the CPU measure. Every control is maia-ui's.
import { useEffect, useMemo, useState } from 'react';
import { Badge, LevelMeter, PillButton, SectionHead, Segmented, Select, Table, TextField, type TableColumn } from 'maia-ui';
import type { Generator } from '../generator';
import { stationApi } from './api';
import { ALLOWED, ENGINE_NAMES, presetLabel, presetsOf } from './catalog';
import { GENRE_IDS, genreName } from './genres';
import type { PartView, VoicesState } from './host';
import type { MeasureRow } from './measure';
import { PARTS, type EngineId, type PartId } from './types';
import { VOICE_MAP, voicesFor } from './voiceMap';
import './voices.css';

const PART_NAMES: Record<PartId, string> = { bass: 'Bass', pad: 'Pad and harmony', lead: 'Lead and arp', vocal: 'Vocal chops', chip: 'Chip' };

export function VoicesPanel({ gen }: { gen: Generator | null }) {
  const [st, setSt] = useState<VoicesState | null>(() => gen?.voices.state() ?? null);
  const [word, setWord] = useState('');
  const [say, setSay] = useState('');
  const [tunes, setTunes] = useState<string[]>([]);
  const [tune, setTune] = useState('');
  const [rows, setRows] = useState<MeasureRow[] | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [showMap, setShowMap] = useState(false);

  useEffect(() => {
    if (!gen) return;
    const tick = () => setSt(gen.voices.state());
    const off = gen.voices.onChange(tick);
    const t = setInterval(tick, 200);
    void gen.voices.tuneNames().then((n) => { setTunes(n); setTune((x) => x || n[0] || ''); }).catch(() => undefined);
    return () => { off(); clearInterval(t); };
  }, [gen]);

  const api = gen ? stationApi(gen) : null;
  const playing = gen?.flow.isPlaying ?? false;

  const setEngine = (part: PartId, engine: EngineId) => { if (api) setSay(api.setVoice(part, engine).say); };
  const setPreset = (p: PartView, preset: string) => { if (api) setSay(api.setVoice(p.part, p.engine, preset).say); };
  const setMode = (part: PartId | 'all', ours: boolean) => { if (api) setSay(api.useOurs(part, ours).say); };
  const sing = () => { if (api && word.trim()) { setSay(api.sing(word).say); setWord(''); } };
  const measure = async () => {
    setMeasuring(true);
    try {
      const m = await import('./measure');
      setRows([...(await m.measureGenre(gen?.genreNow ?? null, st?.capMode ?? 'studio')), ...(await m.measureHeavy())]);
    } catch (e) { setSay(`Measure failed: ${(e as Error).message}`); }
    finally { setMeasuring(false); }
  };

  const mapRows = useMemo(() => [null, ...GENRE_IDS].map((g) => ({ g, v: voicesFor(g), match: g ? VOICE_MAP.genres[g]?.match ?? 'default' : 'default' })), []);
  const cell = (part: PartId) => (r: (typeof mapRows)[number]) => {
    const s = r.v[part];
    return s.engine === 'builtin' ? <span className="vx-dim">built-in</span> : <span title={s.preset}>{ENGINE_NAMES[s.engine]} <span className="vx-dim">{presetLabel(s.engine, s.preset)}</span></span>;
  };
  const mapCols: TableColumn<(typeof mapRows)[number]>[] = [
    { key: 'genre', label: 'Genre', render: (r) => <b>{r.g ? genreName(r.g) : 'Default'}</b>, width: 130 },
    ...PARTS.map((p) => ({ key: p, label: p, render: cell(p), truncate: true })),
    { key: 'match', label: 'vovov style', render: (r) => r.match === 'genre' ? <Badge tone="live">made for it</Badge> : r.match === 'stand-in' ? <Badge tone="warn">stand-in</Badge> : <span className="vx-dim">{r.match}</span>, width: 110 },
  ];
  const measureCols: TableColumn<MeasureRow>[] = [
    { key: 'label', label: 'Part', truncate: true },
    { key: 'notes', label: 'Notes', numeric: true, align: 'end', width: 70 },
    { key: 'loadPct', label: 'CPU (one core)', numeric: true, align: 'end', width: 120, render: (r) => `${r.loadPct}%` },
  ];

  return (
    <section className="gen-card vx" aria-label="Voices">
      <SectionHead title="Voices" meta={st?.credit ? `Playing: ${st.credit}` : 'All built-in'} />
      <p className="vx-dim">Built-in is the default until you've A/B'd them. Changes land on the next bar line, crossfaded.</p>
      <div className="vx-row">
        <Select label="Genre" value={gen?.genreNow ?? ''} options={[{ value: '', label: 'Energy dial (Halftime, Jungle)' }, ...GENRE_IDS.map((g) => ({ value: g, label: genreName(g) }))]} onChange={(g) => { if (!gen) return; if (g) setSay(api!.setGenre(g).say); else { gen.setGenre(null); setSay('Back to the energy dial.'); } }} disabled={!gen} />
        <PillButton onClick={() => setMode('all', true)} disabled={!gen}>All ours</PillButton>
        <PillButton onClick={() => setMode('all', false)} disabled={!gen}>All built-in</PillButton>
        <Segmented label="Caps" value={st?.capMode ?? 'studio'} options={[{ value: 'studio', label: 'Studio caps' }, { value: 'stream', label: 'Stream caps' }]} onChange={(v) => { api?.setCapMode(v); setSt(gen!.voices.state()); }} />
        {!playing && <Badge tone="warn">Press Play first</Badge>}
      </div>
      <div className="vx-parts">
        {(st?.parts ?? []).map((p) => (
          <div key={p.part} className="vx-part" data-playing={p.playing || undefined}>
            <div className="vx-part-head">
              <b>{PART_NAMES[p.part]}</b>
              <Segmented label={`${p.part}: built-in or ours`} value={p.mode} options={[{ value: 'builtin', label: 'Built-in' }, { value: 'ours', label: 'Ours' }]} onChange={(v) => setMode(p.part, v === 'ours')} />
            </div>
            <div className="vx-part-body">
              <Select label="Engine" value={p.mode === 'builtin' ? 'builtin' : p.engine} options={ALLOWED[p.part].map((e) => ({ value: e, label: ENGINE_NAMES[e] }))} onChange={(e) => setEngine(p.part, e as EngineId)} disabled={!gen} />
              <Select label="Preset" value={p.preset} options={presetsOf(p.engine).map((x) => ({ value: x, label: presetLabel(p.engine, x) }))} onChange={(x) => setPreset(p, x)} disabled={!gen || p.engine === 'builtin'} />
              <LevelMeter label={`${p.part} level`} level={p.level} showValue={false} />
              <span className="vx-dim vx-meta">
                {p.pending ? 'next bar…' : p.playing ? `${p.voices}/${p.cap} voices` : p.mode === 'ours' ? 'waiting' : 'built-in'}
                {p.pinned ? ' · pinned' : ''}
              </span>
              {p.error && <Badge tone="error">{p.error}</Badge>}
            </div>
          </div>
        ))}
      </div>
      <div className="vx-row">
        <TextField label="Sing a word" value={word} onChange={setWord} placeholder="a word for vovov" />
        <PillButton onClick={sing} disabled={!gen || !word.trim()}>Sing next phrase</PillButton>
        {st?.sing && <Badge tone="info">{st.sing.fromBar > 0 ? `singing "${st.sing.word}" to bar ${st.sing.untilBar}` : `"${st.sing.word}" at the next phrase`}</Badge>}
      </div>
      <div className="vx-row">
        <Select label="pipip tune" value={tune} options={tunes.map((t) => ({ value: t, label: t }))} onChange={setTune} disabled={!tunes.length} />
        <PillButton pressed={st?.chip.on} onClick={() => api && setSay(api.chipMode(!(st?.chip.on || st?.chip.pending), tune).say)} disabled={!gen}>{st?.chip.on ? 'Chip mode off' : 'Chip mode'}</PillButton>
        {st?.chip.on && <LevelMeter label="tune level" level={st.chip.level} showValue={false} />}
      </div>
      {say && <p className="vx-say" role="status">{say}</p>}
      <div className="vx-row">
        <PillButton pressed={showMap} onClick={() => setShowMap((x) => !x)}>Genre voice map</PillButton>
        <PillButton onClick={measure} disabled={measuring}>{measuring ? 'Measuring…' : 'Measure CPU'}</PillButton>
      </div>
      {showMap && <Table label="Genre voice map" columns={mapCols} rows={mapRows} rowKey={(r) => r.g ?? 'default'} selected={(r) => r.g === (gen?.genreNow ?? null)} />}
      {rows && <Table label="CPU per part" columns={measureCols} rows={rows} rowKey={(r) => r.label} showCaption />}
    </section>
  );
}
