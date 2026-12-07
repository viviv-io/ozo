import '../sharedFlag';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ControlGrid, Experimental, ExperimentalBadge, GlassCard, LinkButton, Param, PillButton, PrimaryButton, Segmented, Select, Slider } from 'maia-ui';
import { FolofLayer } from '../../modules/folof/FolofLayer';
import { PRESETS as FOLOF_PRESETS } from '../../modules/folof/presets';
import { get as look, list } from 'holo-arsenal';
import { HOLO_KEYS, HOLO_PRESETS, DEFAULT_PARAMS, type HoloParams } from '../../modules/holo/params';
import { get, post, toast } from '../api';
import { navigate, useRoute } from '../router';
import { Page } from '../ui/bits';
import { holo } from '../ui/HoloLayer';
import { arsenal, holoSource, savedSource, setHoloSource, sourceLabel, subscribeSource } from '../ui/arsenal';
import { Credits } from './holo/Credits';
import { Library } from './holo/Library';
import { Player } from './holo/Player';
import './holo/holo.css';

type Tab = 'library' | 'player' | 'background' | 'credits';
const TABS: { id: Tab; label: string }[] = [{ id: 'library', label: 'Library' }, { id: 'player', label: 'Player' }, { id: 'background', label: 'Background' }, { id: 'credits', label: 'Credits' }];

/** Experimental: any folof preset previewed here, reacting to what ozo plays (the full graph is on #/folof). */
function FolofLooks() {
  const [id, setId] = useState(() => localStorage.getItem('ozo.holo.folof') ?? 'prism-breathe');
  const [strength, setStrength] = useState(0.6);
  return (
    <div className="card holo-section">
      <div className="holo-line"><h3>folof looks</h3><ExperimentalBadge id="folof-holo" /></div>
      <div className="holo-line">
        <Select label="Look" value={id} options={FOLOF_PRESETS.filter((p) => !p.experimental || p.id.startsWith('sacred-')).map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => { setId(v); localStorage.setItem('ozo.holo.folof', v); }} />
        <Slider label="Strength" value={strength} min={0} max={1} step={0.01} display={`${Math.round(strength * 100)}%`} onChange={setStrength} defaultValue={0.6} />
      </div>
      <FolofLayer preset={id} strength={strength} className="holo-folof" />
      <p className="holo-note">{FOLOF_PRESETS.find((p) => p.id === id)?.line} <a href="#/folof">Open in folof</a> for every control.</p>
    </div>
  );
}

/** The background: which engine runs behind ozo, and the Holo engine's presets and sliders (the lab opens on its own page). */
function Background() {
  const source = useSyncExternalStore(subscribeSource, savedSource);
  const now = useSyncExternalStore(subscribeSource, holoSource);
  const [p, setP] = useState<HoloParams>(DEFAULT_PARAMS);
  useEffect(() => { if (__OZO_SHARED__) return; get<{ params?: HoloParams } | null>('/api/holo').then((s) => s?.params && setP({ ...DEFAULT_PARAMS, ...s.params })).catch(() => {}); }, []);
  const set = (n: HoloParams, sec = 0.2) => { setP(n); holo()?.setParams(n, sec); };
  const [stats, setStats] = useState('');
  useEffect(() => {
    const t = setInterval(() => {
      const s = holo()?.stats, a = arsenal()?.stage.stats;
      if (s) setStats(`Holo engine · ${s.fps} fps · ${s.frameMs.toFixed(1)} ms a frame · shards ${s.shards} on ${s.sim} · ${(s.pixels / 1e6).toFixed(2)} MP${s.idle ? ' · idle' : ''}`);
      else if (a) setStats(`Library · ${a.fps} fps · ${a.frameMs.toFixed(1)} ms a frame · ${a.width}×${a.height} · ${a.instances} live`);
    }, 500);
    return () => clearInterval(t);
  }, []);
  const lookId = source.kind === 'look' ? source.id : '';
  return (
    <section aria-label="Background" className="holo-stack">
      <div className="card holo-section">
        <h3>Behind ozo</h3>
        <div className="holo-line">
          <Segmented label="Background source" value={source.kind} options={[{ value: 'iris', label: 'Holo engine' }, { value: 'player', label: 'Player (playlist)' }, { value: 'look', label: 'One look' }] as const}
            onChange={(k) => setHoloSource(k === 'look' ? { kind: 'look', id: lookId || (list()[0]?.id ?? '') } : { kind: k })} />
          {source.kind === 'look' && <Select label="Look" value={lookId} options={list().map((d) => ({ value: d.id, label: d.name }))} onChange={(id) => setHoloSource({ kind: 'look', id })} />}
        </div>
        <p className="holo-note">Now: {sourceLabel(now)}. On, calm or off is the Holo chip at the bottom of the rail.</p>
      </div>
      <Experimental id="folof-holo"><FolofLooks /></Experimental>
      <div className="holo-section">
        <h3>Holo engine</h3>
        <p className="holo-note">Presets and sliders for the Holo engine (the background when "Holo engine" is picked).{source.kind !== 'iris' ? ' Pick it above to see them live.' : ''}</p>
        <div className="holo-line">{HOLO_PRESETS.map((x) => <PillButton key={x.id} title={x.note} onClick={() => set(x.params, 1.2)}>{x.name}</PillButton>)}</div>
      </div>
      <GlassCard variant="panel" className="holo-sliders">
        <ControlGrid title="Engine" columns="auto" minColumn={240} storageKey="ozo.holo.engine">
          {HOLO_KEYS.map((k) => <Param key={k.key} label={k.label} value={Number(p[k.key])} min={k.min} max={k.max} step={k.step} defaultValue={Number(DEFAULT_PARAMS[k.key])} format={(v) => v.toFixed(2)} onChange={(v) => set({ ...p, [k.key]: v })} />)}
        </ControlGrid>
      </GlassCard>
      <div className="holo-line">
        {!__OZO_SHARED__ && <LinkButton href="/holo-lab.html" variant="pill" external>Open the lab</LinkButton>}
        {!__OZO_SHARED__ && <PrimaryButton onClick={() => post('/api/holo', { params: p }).then(() => toast('Saved as the Holo engine look'))}>Save engine look</PrimaryButton>}
      </div>
      <footer className="holo-foot">{stats}</footer>
    </section>
  );
}

/** Holo: the library of looks (live thumbnails, favourites, credits), the player, and what runs behind ozo.
 *  Each place has its own address, so Back and swipe return to it: #/holo/library (the default), #/holo/player,
 *  #/holo/look/<id> (a look in the player), #/holo/background, #/holo/credits. */
export default function Holo() {
  const { sub, qs } = useRoute();
  const seg = sub.split('/').filter(Boolean);
  const lookId = seg[0] === 'look' && seg[1] ? decodeURIComponent(seg[1]) : null;
  const tab: Tab = lookId ? 'player' : (TABS.find((t) => t.id === seg[0])?.id ?? 'library');
  return (
    <Page title="Holo" line={`The living background and its library: ${list().length} visualisers, every one credited, all bundled with ozo. Pick favourites, play them as a playlist, or run any of them behind ozo.`}>
      <div className="holo-page">
      <div className="holo-tabs"><Segmented label="Holo" value={tab} options={TABS.map((t) => ({ value: t.id, label: t.label }))} onChange={(t) => navigate(`/holo/${t}`)} /></div>
      {tab === 'library' && <Library qs={qs} onWatch={(id) => { navigate(`/holo/look/${encodeURIComponent(id)}`); toast(`Watching ${look(id)?.name ?? id}`); }} />}
      {tab === 'player' && <Player start={lookId} qs={qs} />}
      {tab === 'background' && <Background />}
      {tab === 'credits' && <Credits />}
      </div>
    </Page>
  );
}
