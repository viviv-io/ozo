// The Command center's Broadcast card (dev server and station build): the station's state, uptime and alerts, any
// remote stations from station.json, the virtual station's streams (station-virtual/), and a link to #/command/broadcast.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { get } from '../../api';
import type { StationStatus } from '../../../modules/broadcast/types';
import type { StreamStatus, VirtualStatus } from '../../../station-virtual/config';
import { dark } from '../../pages/broadcast/virtual';
import './broadcast-dash.css';

const up = (ms: number) => { const m = Math.floor(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

export default function BroadcastCard() {
  const [s, setS] = useState<StationStatus | null>(null);
  const [err, setErr] = useState(false);
  const [stations, setStations] = useState<{ i: number; name: string; url: string }[]>([]);
  const [virt, setVirt] = useState<(VirtualStatus & { stale: boolean }) | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => get<StationStatus>('/api/broadcast/status').then((x) => alive && (setS(x), setErr(false))).catch(() => alive && setErr(true));
    const loadV = () => get<VirtualStatus & { stale: boolean }>('/api/broadcast/virtual').then((x) => alive && setVirt(x)).catch(() => {});
    void load(); void loadV(); const t = setInterval(() => { void load(); void loadV(); }, 5000);
    get<typeof stations>('/api/broadcast/stations').then((x) => alive && setStations(x)).catch(() => {});
    return () => { alive = false; clearInterval(t); };
  }, []);
  const bad = s?.alerts.filter((a) => a.level === 'error').length ?? 0, warn = s?.alerts.filter((a) => a.level === 'warn').length ?? 0;
  return (
    <GlassCard variant="panel" className="bd-card bd-cc-card">
      <div className="bd-spread">
        <div>
          <b>Broadcast station</b>
          <p className="bd-note">
            {err ? 'Could not reach the station routes (dev server or station mode only).'
              : !s ? 'Looking…'
              : s.want ? <>Live to {s.target}, up {s.liveSince ? up(s.now - s.liveSince) : '—'}.</>
              : 'Off air.'}
            {stations.length > 0 && <> Also watching {stations.map((x) => x.name).join(', ')}.</>}
          </p>
        </div>
        <div className="bd-row">
          {s && <Badge tone={s.state === 'live' ? 'live' : s.state === 'off' ? 'neutral' : 'warn'} dot>{s.state.replace('-', ' ')}</Badge>}
          {s && s.want && <><Badge tone={bad ? 'error' : 'neutral'}>{bad} alert{bad === 1 ? '' : 's'}</Badge>{warn > 0 && <Badge tone="warn">{warn} warn</Badge>}</>}
          <LinkButton href="#/command/broadcast" variant="pill" size="sm">Open station</LinkButton>
        </div>
      </div>
      {virt && virt.streams.length > 0 && <VirtualStreams v={virt} />}
    </GlassCard>
  );
}

const TONE: Record<StreamStatus['state'], 'live' | 'warn' | 'error' | 'neutral'> = { recording: 'live', starting: 'neutral', connected: 'neutral', stalled: 'warn', error: 'error', stopped: 'neutral' };
/** The virtual station's streams: state and health per stream (stale once the runner stops writing). */
function VirtualStreams({ v }: { v: VirtualStatus & { stale: boolean } }) {
  const on = v.running && !v.stale;
  return <div className="bd-virtual">
    <p className="bd-note"><a href="#/command/streams"><b>Virtual streams</b></a> · {on ? (v.mode === 'test' ? 'test run, local files only' : 'live') : `last run ${new Date(v.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, stopped`}{on && v.gpu !== null ? ` · GPU ${v.gpu}% (whole machine)` : ''}</p>
    <ul className="bd-virtual-list">{v.streams.map((s) => <li key={s.id} className="bd-row">
      <Badge tone={on ? TONE[s.state] : 'neutral'} dot>{s.id} · {on ? s.state : 'stopped'}</Badge>
      <span className="dim">theme {s.theme} · {s.lockup} · {s.genre ?? 'rotation'} → {s.target}</span>
      {on && <span className="dim">{s.pageFps ?? '—'} fps · in {(s.kbps / 1000).toFixed(1)} → out {s.outKbps === null ? '—' : (s.outKbps / 1000).toFixed(1)} Mb/s · audio {s.audioDb ?? '—'} dB · CPU {s.cpu}% · {s.rssMB} MB{s.error ? ` · ${s.error}` : ''}</span>}
      {on && s.silentFor > 10 && <Badge tone="warn">silent {Math.round(s.silentFor)} s</Badge>}
      {on && dark(s.holoLuma, s.holoSpread) && <Badge tone="warn">Holo near black{s.look ? ` (${s.look})` : ''}</Badge>}
    </li>)}</ul>
  </div>;
}
