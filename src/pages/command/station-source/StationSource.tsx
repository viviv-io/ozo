// #/command/station-source: which ozo checkout the always-on station Mac's standby runs (modules/station-source), and
// moving it. One press each, behind maia-ui's ChangeConfirm: Prepare (clone or update the checkout, install, build;
// nothing restarts), Switch the station to it, Switch back, Restart. Switch, back and restart stop every stream on the
// station Mac; a live stream comes back only when the owner goes live again on the Streams page (`live <build hash>`).
import { useEffect, useState, type ReactNode } from 'react';
import { Badge, ChangeConfirm, EmptyState, GlassCard, LinkButton, PillButton, PrimaryButton, ProgressRing, type ChangeRow } from 'maia-ui';
import { Page } from '../../../ui/bits';
import '../../command.css';

type Action = 'prepare' | 'switch' | 'back' | 'restart';
interface Job { action: Action; startedAt: number; endedAt: number | null; ok: boolean | null; step: string; result: string; error: string | null }
interface Overview {
  data: 'live' | 'missing'; why: string | null;
  source: { host: string; dir: string; project: string | null } | null;
  status: { runningDir: string; runningHash: string; loaded: boolean; targetDir: string; targetHash: string; targetMain: string; previous: string; build: string | null; streams: { id: string; dest: string; mode: string | null; state: string | null }[] } | null;
  view: { onTarget: boolean; prepared: boolean; upToDate: boolean; live: string[]; running: string[]; canBack: boolean } | null;
  job: Job | null;
}
interface Pending { action: Action; title: string; summary: ReactNode; changes: ChangeRow[]; confirmLabel: string; busyLabel: string }

const load = async (fresh = false): Promise<Overview> => (await fetch(`/api/station-source${fresh ? '?fresh=1' : ''}`)).json();
async function act(a: Action, stopLive: boolean): Promise<{ job: Job | null; why: string | null }> {
  const r = await fetch(`/api/station-source/${a}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Starfield-Confirm': '1' }, body: JSON.stringify({ stopLive }) });
  return r.json();
}
const VERB: Record<Action, string> = { prepare: 'Preparing', switch: 'Switching', back: 'Switching back', restart: 'Restarting' };

export default function StationSource() {
  const [v, setV] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [cErr, setCErr] = useState('');
  const refresh = (fresh = false) => load(fresh).then((o) => { setV(o); setErr(''); }, (e) => setErr(String(e)));
  const running = v?.job != null && v.job.endedAt == null;
  useEffect(() => { void refresh(); const t = setInterval(() => void refresh(), running ? 2000 : 15000); return () => clearInterval(t); }, [running]);

  const s = v?.status, w = v?.view, src = v?.source;
  const stops = w?.live.length ? `This stops the live stream${w.live.length > 1 ? 's' : ''} (${w.live.join(', ')}) now. It comes back only when you go live again on the Streams page, typing live and the build hash it shows.`
    : w?.running.length ? `This stops what runs on it now (${w.running.join(', ')}).` : 'No stream is running on it now.';
  const ask = (a: Action) => {
    if (!s || !src) return;
    const p: Record<Action, Pending> = {
      prepare: { action: a, title: `Prepare ${src.dir} on ${src.host}`, confirmLabel: 'Prepare', busyLabel: 'Starting…',
        summary: 'Clones or updates ozo and its four linked packages at their main branch, installs them and builds the station page. Nothing restarts and the stream keeps going.',
        changes: [{ label: 'Checkout', from: s.targetHash || 'not there yet', to: s.targetMain && s.targetHash === s.targetMain ? `${s.targetMain} (already main; rebuilt)` : 'main as it is on GitHub' }] },
      switch: { action: a, title: `Switch the station to ${src.dir}`, confirmLabel: w?.live.length ? 'Stop the stream and switch' : 'Switch', busyLabel: 'Switching…',
        summary: <>{w?.prepared ? null : <>First it prepares {src.dir} (clone or update, install, build: a few minutes, while the stream keeps going). </>}Then: {stops} The standby login item moves to that checkout{src.project ? <>, with the music project at {src.project}</> : null}, and starts there. Switch back undoes it.</>,
        changes: [{ label: 'Station runs', from: `${s.runningDir} · ${s.runningHash || '?'}`, to: `${s.targetDir} · ${w?.prepared ? s.targetHash : 'main, once prepared'}` }] },
      back: { action: a, title: 'Switch the station back', confirmLabel: w?.live.length ? 'Stop the stream and switch back' : 'Switch back', busyLabel: 'Switching back…',
        summary: <>{stops} The standby login item moves back to the checkout it ran before.</>,
        changes: [{ label: 'Station runs', from: s.runningDir, to: s.previous }] },
      restart: { action: a, title: `Restart the station on ${src.host}`, confirmLabel: w?.live.length ? 'Stop the stream and restart' : 'Restart', busyLabel: 'Restarting…',
        summary: <>{stops} The standby (ozo's server and the stream manager) starts again from the same checkout.</>,
        changes: [{ label: 'Station', from: `${s.runningDir} · ${s.runningHash || '?'}`, to: 'the same, restarted' }] },
    };
    setCErr(''); setPending(p[a]);
  };
  const confirm = async () => {
    if (!pending) return;
    setBusy(true); setCErr('');
    try {
      const r = await act(pending.action, (w?.live.length ?? 0) > 0);
      if (r.why) setCErr(r.why); else { setPending(null); await refresh(true); }
    } catch (e) { setCErr(String(e)); } finally { setBusy(false); }
  };

  const j = v?.job;
  return (
    <div className="command">
      <Page title="Station source" line="Which ozo checkout the station Mac runs, and moving it. Each change asks first." actions={<PillButton size="sm" onClick={() => void refresh(true)}>Refresh</PillButton>}>
        {!v && !err && <ProgressRing label="Reading the station Mac" />}
        {err && <p className="cf-err si-small">{err}</p>}
        {v?.data === 'missing' && <EmptyState title="No station Mac to read">{v.why}{!v.source && <> Put {'{ "host", "dir", "origin", "project" }'} in ~/.config/ozo/station-source.json.</>}</EmptyState>}
        {v?.data === 'live' && s && w && src && (
          <>
            <GlassCard variant="panel">
              <div className="si-site-head"><h2>{src.host}</h2>{w.live.length ? <Badge tone="live" dot>live: {w.live.join(', ')}</Badge> : <Badge tone="neutral">not live</Badge>}{!s.loaded && <Badge tone="error">standby not loaded</Badge>}</div>
              <p>Runs <span className="mono">{s.runningDir || 'nothing'}</span> · build <span className="mono">{s.runningHash || '?'}</span>{w.onTarget && <> <Badge tone="info">ozo main</Badge></>}</p>
              <p>Checkout to run <span className="mono">{s.targetDir}</span>: {s.targetHash ? <>build <span className="mono">{s.targetHash}</span> {w.upToDate ? <Badge tone="live">main</Badge> : <Badge tone="warn">behind main ({s.targetMain || '?'})</Badge>} {w.prepared ? <Badge tone="live">prepared</Badge> : <Badge tone="warn">not prepared</Badge>}</> : <Badge tone="warn">not there yet</Badge>}</p>
              {s.streams.length > 0 && <p className="faint si-small">Streams: {s.streams.map((r) => `${r.id} (${r.mode ?? 'off'}${r.state ? `, ${r.state}` : ''})`).join(' · ')}</p>}
            </GlassCard>
            <GlassCard variant="panel">
              <div className="si-row">
                {!w.onTarget && <PillButton onClick={() => ask('prepare')} disabled={running}>Prepare…</PillButton>}
                {!w.onTarget && <PrimaryButton onClick={() => ask('switch')} disabled={running}>Switch the station to ozo main…</PrimaryButton>}
                {w.canBack && <PillButton onClick={() => ask('back')} disabled={running}>Switch back…</PillButton>}
                <PillButton onClick={() => ask('restart')} disabled={running || !s.loaded}>Restart…</PillButton>
                <LinkButton href="#/command/streams" variant="pill" size="sm">Streams</LinkButton>
              </div>
              {j && <p className={`si-small ${j.ok === false ? 'cf-err' : 'faint'}`}>{j.endedAt == null ? <>{VERB[j.action]}: {j.step}…</> : j.ok ? <>{VERB[j.action]} done. {j.result}</> : <>{VERB[j.action]} failed: {j.error}</>}</p>}
              <p className="faint si-small">Going live stays yours on the Streams page. Nothing here goes live.</p>
            </GlassCard>
          </>
        )}
      </Page>
      <ChangeConfirm open={!!pending} title={pending?.title ?? ''} summary={pending?.summary} changes={pending?.changes ?? []}
        confirmLabel={pending?.confirmLabel ?? 'Confirm'} busy={busy} busyLabel={pending?.busyLabel} error={cErr || undefined}
        onConfirm={() => void confirm()} onCancel={() => { if (!busy) setPending(null); }} />
    </div>
  );
}
