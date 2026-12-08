// #/command/streams/monitor: a small always-open window that watches the running streams (8 Dec 2026, the owner:
// "really just need to have a pop out panel to monitor the stream at all times"). Per running stream: its state, the
// newest picture (refreshed every second; the stream sends a new frame every few seconds), its health (bitrate, audio,
// fps, encoder, CPU) and the last few log lines. Read only: it starts, stops and changes nothing. The Streams page's
// Monitor button opens it (openMonitorWindow).
import { useCallback, useEffect, useState } from 'react';
import { Badge, GlassCard, PillButton } from 'maia-ui';
import { get } from '../../../api';
import { StreamHealth } from './Streams';
import { stateTone, type Streams as Data } from './model';
import './streams.css';

const BADGE: Record<string, 'live' | 'ours' | 'warn' | 'error' | 'neutral'> = { live: 'live', ok: 'ours', warn: 'warn', error: 'error', neutral: 'neutral' };

export default function MonitorPage() {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const load = useCallback(async () => { try { setD(await get<Data>('/api/streams')); setFailed(false); } catch { setFailed(true); } }, []);
  useEffect(() => {
    void load();
    const a = setInterval(() => { void load(); }, 2000);
    const b = setInterval(() => setTick((n) => n + 1), 1000);
    return () => { clearInterval(a); clearInterval(b); };
  }, [load]);
  useEffect(() => { document.title = 'Stream monitor'; }, []);
  const rows = d?.rows.filter((r) => r.status) ?? [];
  return (
    <div className="mon">
      <header className="mon-head">
        <b>Stream monitor</b>
        <span className="dim">{failed ? 'stream manager not answering' : d ? `${rows.length} running` : 'Loading…'}</span>
        <PillButton onClick={() => { try { window.close(); } catch { /* a tab, not a window */ } }}>Close</PillButton>
      </header>
      {d && rows.length === 0 && <p className="dim">No stream is running.</p>}
      {rows.map((r) => {
        const st = r.status!;
        return (
          <GlassCard key={r.spec.id} variant="panel" className="mon-card">
            <div className="st-title"><b>{r.spec.id}</b><Badge tone={BADGE[stateTone(st)]} dot>{`${st.mode === 'live' ? 'LIVE · ' : 'test · '}${st.state}`}</Badge></div>
            <div className="mon-pic">
              {st.thumbAt ? <img src={`/api/streams/${r.spec.id}/thumb?t=${tick}`} alt={`${r.spec.id}: the stream's picture a moment ago`} width={640} height={360} /> : <span className="dim">No picture yet</span>}
            </div>
            <StreamHealth r={r} gpu={d?.gpu ?? null} />
            <ol className="mon-log">{r.log.slice(-4).map((l, i) => <li key={`${i}-${l}`}>{l}</li>)}</ol>
          </GlassCard>
        );
      })}
    </div>
  );
}
