// #/command/streams: every virtual stream on one page. A card per stream with its live thumbnail, pickers that apply
// at once (theme, lockup, look, genre, mood, a folof preset or drift as the picture, and which overlays show, saved per stream and passed to the page), start, stop and restart a test, health (fps, bitrate against the cap,
// audio, picture, CPU, memory, GPU), its last log lines and owner commands for that stream alone. Streams can be added,
// duplicated and removed (the list in ~/.config/ozo/virtual.json). Go live stays gated: it shows the exact frame and
// wants "live" plus the build hash typed by the owner. Dev server and station only; phone-friendly.
// Layout (design pass, 7 Dec 2026): each stream is a maia-ui Workbench, the preview as the hero with a ReadoutStrip of
// its health and the log (folded) under it, and an inspector column with tabs (Picture, Overlays, Commands) beside it.
// The page is wide (Page wide): one stream per row on a laptop, two side by side on a very wide window, and a card
// never so wide that its preview is taller than the window.
import { useCallback, useEffect, useState } from 'react';
import { Badge, ChangeConfirm, CodeBlock, Collapsible, ConfirmDialog, Dialog, EmptyState, GlassCard, OutputLog, PillButton, PrimaryButton, Readout, ReadoutStrip, Segmented, Select, ShareLink, Tabs, TextField, Toggle, Workbench, type Option } from 'maia-ui';
import { get, steer, STEER_HEADERS, toast } from '../../../api';
import { Page } from '../../../ui/bits';
import { GENRES_ON_AIR } from '../../../../modules/broadcast/chat/owner';
import { LOCKS, THEMES } from '../../../../modules/broadcast/layout';
import { OVERLAY_PIECES, parseHide, toggleHide } from '../../../../modules/broadcast/overlayPick';
import type { LookRow } from '../../../../modules/broadcast/looks';
import { MOODS } from '../../../../modules/moods/model';
import { PRESETS as FOLOF_PRESETS } from '../../../../modules/folof/presets';
import { audioShare, capInfo, DESTS, destInfo, fmtUptime, ingestUrlProblem, keychainCommand, phraseOk, pictureInfo, QUICK, stateTone, type Link, type Prepared, type Row, type Streams as Data } from './model';
import './streams.css';
import AutopilotCard from '../autopilot/AutopilotCard';
import StationsCard from '../stations/StationsCard';
import ViewerSheet from '../cheatsheet/ViewerSheet';
import BlendPanel from '../blend/BlendPanel';

const AUTO = '';
const THEME_OPTS: Option<string>[] = THEMES.map((t) => ({ value: t.id, label: `${t.id} · ${t.name}` }));
const LOCK_OPTS: Option<string>[] = LOCKS.map((l) => ({ value: l.id, label: `${l.id} · ${l.name}` }));
const GENRE_OPTS: Option<string>[] = [{ value: AUTO, label: 'Rotation' }, ...GENRES_ON_AIR.map((g) => ({ value: g.id, label: g.name }))];
// folof as the picture: melds in over Holo and follows folof's control channel (modules/folof/station.ts)
const FOLOF_OPTS: Option<string>[] = [{ value: AUTO, label: 'Holo (no folof)' }, ...FOLOF_PRESETS.filter((p) => !p.experimental).map((p) => ({ value: p.id, label: p.name }))];
const MOOD_OPTS: Option<string>[] = [{ value: AUTO, label: "Genre's own" }, ...Object.values(MOODS).map((m) => ({ value: m.id, label: m.name }))];
const DEST_OPTS: Option<string>[] = DESTS.map((d) => ({ value: d.value, label: d.label }));
const BADGE: Record<string, 'live' | 'ours' | 'warn' | 'error' | 'neutral'> = { live: 'live', ok: 'ours', warn: 'warn', error: 'error', neutral: 'neutral' };

export default function Streams() {
  const [d, setD] = useState<Data | null>(null);
  const [looks, setLooks] = useState<Option<string>[]>([{ value: AUTO, label: 'Rotation' }]);
  const [link, setLink] = useState<Link | null>(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(async () => { try { setD(await get<Data>('/api/streams')); } catch (e) { setD(null); toast((e as Error).message, 'error'); } }, []);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); setTick((n) => n + 1); }, 3000); return () => clearInterval(t); }, [load]);
  useEffect(() => {
    get<{ looks: LookRow[] }>('/api/broadcast/looks').then((l) => setLooks([{ value: AUTO, label: 'Rotation' }, ...l.looks.filter((x) => x.onAir).map((x) => ({ value: x.id, label: x.name }))])).catch(() => {});
    get<Link>('/api/streams/link').then(setLink).catch(() => {});
  }, []);
  const act = async (path: string, body: unknown = {}) => { try { const r = await steer<{ say?: string }>(path, body); if (r.say) toast(r.say); await load(); return true; } catch (e) { toast((e as Error).message, 'error'); return false; } };

  const running = d?.rows.filter((r) => r.status).length ?? 0;
  return (
    <Page wide title="Streams" line={d ? `${d.rows.length} stream${d.rows.length === 1 ? '' : 's'} · ${running} running${d.gpu !== null ? ` · GPU ${d.gpu}% (whole Mac)` : ''} · build ${d.build || '—'}${d.dirty ? ` + ${d.dirty} uncommitted` : ''}` : 'Loading…'}
      actions={<><PillButton onClick={() => { location.hash = '#/command/broadcast'; }}>Broadcast</PillButton></>}>
      {d && !d.manager && <GlassCard variant="panel" className="st-banner"><p>The stream manager isn't running. It holds the browsers and encoders, so streams keep going when the dev server restarts.</p><PrimaryButton onClick={() => void act('/api/streams/manager')}>Start the manager</PrimaryButton></GlassCard>}
      {d?.ready && <GlassCard variant="panel" className="st-banner"><p>{d.ready}</p></GlassCard>}
      {d && d.problems.length > 0 && <GlassCard variant="panel" className="st-banner"><p>Config: {d.problems.join(' · ')}</p></GlassCard>}
      <StreamFrom onSwitched={() => void load()} />
      <StationsCard onAir={Boolean(d?.rows.some((r) => r.status?.mode === 'live' && r.status.state === 'recording'))} />
      <ViewerSheet />
      <AutopilotCard />
      <BlendPanel />
      <div className="st-grid">
        {d?.rows.map((r) => <StreamCard key={r.spec.id} r={r} tick={tick} looks={looks} act={act} build={d.build} dirty={d.dirty} gpu={d.gpu} />)}
        {d?.manager && d.rows.length === 0 && <EmptyState title="No streams yet">Add one below: it renders headless and records to a local file until you take it live.</EmptyState>}
      </div>
      <div className="st-foot">
        {d?.manager && <AddStream act={act} />}
        <PhoneLink link={link} />
      </div>
    </Page>
  );
}

type Pane = 'picture' | 'overlays' | 'commands';

function StreamCard({ r, tick, looks, act, build, dirty, gpu }: { r: Row; tick: number; looks: Option<string>[]; act: (p: string, b?: unknown) => Promise<boolean>; build: string; dirty: number; gpu: number | null }) {
  const { spec: s, status: st } = r, id = s.id, base = `/api/streams/${id}`;
  const [cmd, setCmd] = useState('');
  const [remove, setRemove] = useState(false);
  const [live, setLive] = useState(false);
  const [pane, setPane] = useState<Pane>('picture');
  const set = (k: string, v: string) => void act(`${base}/set`, { [k]: v || null });
  const cap = st ? capInfo(st) : null, pic = st ? pictureInfo(st) : null;
  const hidden = parseHide(s.hide ?? null);
  const shown = pane === 'commands' && !st ? 'picture' : pane;
  const stage = (
    <div className="st-thumb">
      {st?.thumbAt ? <img src={`${base}/thumb?t=${tick}`} alt={`${id}: the stream's picture a moment ago`} width={1280} height={720} /> : <div className="st-thumb-empty">{st ? 'waiting for the first frame…' : 'not running · Start test to see its picture'}</div>}
    </div>
  );
  const below = <>
    {st && <ReadoutStrip label={`${id} health`} className="st-health">
      <Readout label="Bitrate" value={cap!.value} note={cap!.note} meter={cap!.share} meterLabel={`Bitrate: ${cap!.text}`} tone={cap!.tone} wide />
      <Readout label="Audio" value={st.audioDb === null ? '—' : `${st.audioDb} dB`} note={st.silentFor > 10 ? `silent ${Math.round(st.silentFor)} s` : undefined} meter={audioShare(st.audioDb)} meterLabel={`Audio ${st.audioDb ?? 'no reading'} dB`} tone={st.silentFor > 10 ? 'warn' : 'neutral'} wide />
      <Readout label="Page" value={`${st.pageFps ?? '—'} fps`} />
      <Readout label="Encoder" value={`${st.encFps ?? '—'} fps`} note={`×${st.speed ?? '—'} speed`} />
      <Readout label="CPU" value={`${st.cpu}%`} note={`${st.rssMB} MB`} />
      {gpu !== null && <Readout label="GPU" value={`${gpu}%`} note="whole Mac" />}
      <Readout label="Picture" value={pic!.value} note={pic!.note || undefined} tone={pic!.tone === 'warn' ? 'warn' : 'neutral'} title={pic!.text} />
      {st.look && <Readout label="Look" value={st.look} title={st.look} />}
      {(st.restarts ?? 0) > 0 && <Readout label="Restarts" value={st.restarts} tone="warn" />}
    </ReadoutStrip>}
    {st?.error && <p className="st-error">{st.error}</p>}
    {st && <p className="dim st-target" title={st.target}>{st.target}</p>}
    <Collapsible title="Log" meta={r.log.length ? r.log[r.log.length - 1] : 'nothing yet'} defaultOpen={st?.state === 'error'}>
      <OutputLog label={`${id} log`} lines={r.log} status={st ? (st.state === 'error' ? 'failed' : 'running') : 'idle'} statusText={st ? st.state : 'stopped'} maxHeight={220} empty="Nothing yet." />
    </Collapsible>
  </>;
  const inspector = <>
    <Tabs label={`${id} settings`} id={`st-${id}`} value={shown} onChange={setPane} wide tabs={[
      { value: 'picture', label: 'Picture' },
      { value: 'overlays', label: 'Overlays', meta: `${OVERLAY_PIECES.length - hidden.length}/${OVERLAY_PIECES.length}` },
      { value: 'commands', label: 'Commands', disabled: !st },
    ]} />
    {shown === 'picture' && <div className="st-pane" role="tabpanel" id={`st-${id}-panel`} aria-labelledby={`st-${id}-tab-picture`}>
      <div className="st-pickers field-grid">
        <Select label="Theme" layout="stack" value={s.theme} options={THEME_OPTS} onChange={(v) => set('theme', v)} />
        <Select label="Lockup" layout="stack" value={s.lockup} options={LOCK_OPTS} onChange={(v) => set('lockup', v)} />
        <Select label="Look" layout="stack" value={s.look ?? AUTO} options={looks.some((o) => o.value === (s.look ?? AUTO)) ? looks : [...looks, { value: s.look!, label: `${s.look} (off air)` }]} onChange={(v) => set('look', v)} />
        <Select label="Genre" layout="stack" value={s.genre ?? AUTO} options={GENRE_OPTS} onChange={(v) => set('genre', v)} />
        <Select label="Mood" layout="stack" value={s.mood ?? AUTO} options={MOOD_OPTS} onChange={(v) => set('mood', v)} />
        <Select label="folof" layout="stack" value={s.folof ?? AUTO} options={FOLOF_OPTS.some((o) => o.value === (s.folof ?? AUTO)) ? FOLOF_OPTS : [...FOLOF_OPTS, { value: s.folof!, label: s.folof! }]} onChange={(v) => set('folof', v)} />
      </div>
      <DriftField drift={s.drift ?? ''} onApply={(d) => set('drift', d)} />
      <p className="dim st-note">Saved with {id}; {st ? 'applies now' : 'used at the next start'}.</p>
    </div>}
    {shown === 'overlays' && <div className="st-pane" role="tabpanel" id={`st-${id}-panel`} aria-labelledby={`st-${id}-tab-overlays`}>
      <OverlayPicks id={id} hide={s.hide ?? null} running={Boolean(st)} onChange={(h) => set('hide', h ?? '')} />
    </div>}
    {shown === 'commands' && st && <div className="st-pane st-owner" role="tabpanel" id={`st-${id}-panel`} aria-labelledby={`st-${id}-tab-commands`}>
      <div className="st-quick">{QUICK.map((q) => <PillButton key={q} size="sm" onClick={() => void act(`${base}/owner`, { text: q })}>{q}</PillButton>)}</div>
      <form className="st-cmd" onSubmit={(e) => { e.preventDefault(); if (cmd.trim()) void act(`${base}/owner`, { text: cmd.trim() }).then((ok) => ok && setCmd('')); }}>
        <TextField label="Owner command for this stream" value={cmd} onChange={setCmd} placeholder="!card LATE NIGHT SIGNAL · !genre jungle · !bpm 140" />
        <PillButton type="submit">Send</PillButton>
      </form>
      <p className="dim st-note">The same commands chat's owner has, sent to {id} alone.</p>
    </div>}
  </>;
  return (
    <GlassCard variant="panel" className="st-card">
      <div className="st-head">
        <div className="st-title">
          <h2>{id}</h2>
          <Badge tone={st ? BADGE[stateTone(st)] : 'neutral'} dot>{st ? `${st.mode === 'live' ? 'LIVE · ' : 'test · '}${st.state}` : 'stopped'}</Badge>
          <span className="dim" title={s.url ?? undefined}>→ {s.dest}{s.dest === 'kick' && s.url ? ` (${s.url.replace(/^rtmps?:\/\//, '').split('/')[0]})` : ''}{st?.uptime !== undefined ? ` · up ${fmtUptime(st.uptime)}` : ''}</span>
        </div>
        <div className="st-actions">
          {!st ? <PrimaryButton onClick={() => void act(`${base}/start`)}>Start test</PrimaryButton> : <PillButton onClick={() => void act(`${base}/stop`)} danger>Stop</PillButton>}
          {st && <PillButton onClick={() => void act(`${base}/restart`)}>Restart</PillButton>}
          <PillButton onClick={() => void act(`${base}/duplicate`)}>Duplicate</PillButton>
          <PillButton onClick={() => setRemove(true)} disabled={Boolean(st)} title={st ? 'Stop it first' : undefined}>Remove</PillButton>
          {s.dest !== 'file' && st?.mode !== 'live' && <PillButton onClick={() => setLive(true)} disabled={!st?.thumbAt} title={!st?.thumbAt ? 'Start a test first: Go live shows its frame' : undefined}>Go live…</PillButton>}
        </div>
      </div>
      <Workbench label={id} stage={stage} below={below} inspector={inspector} inspectorWidth={340} />
      <ConfirmDialog open={remove} title={`Remove ${id}?`} body="It comes out of the stream list (~/.config/ozo/virtual.json). Its recordings stay." confirmLabel="Remove" danger onCancel={() => setRemove(false)} onConfirm={() => { setRemove(false); void fetch(base, { method: 'DELETE', headers: STEER_HEADERS }).then(async (x) => { const j = await x.json().catch(() => ({})); toast(j.say ?? j.error ?? 'done', x.ok ? 'ok' : 'error'); }); }} />
      {live && <GoLive id={id} dest={s.dest} base={base} build={build} dirty={dirty} onClose={() => setLive(false)} act={act} />}
    </GlassCard>
  );
}

/** Which overlays this stream shows: one switch per piece, saved per stream (~/.config/ozo/virtual.json) and passed
 *  to the stream's page (?hide=), live while it runs. The maker credit and a look's credit always show. */
/** folof's drift for this stream in one line (the overlay's terms): the looks it moves between, then its timing. Applied
 *  on Apply, live, with a meld; empty turns it off. A drift alone starts folof on its first look. */
function DriftField({ drift, onApply }: { drift: string; onApply: (d: string) => void }) {
  const [text, setText] = useState(drift);
  useEffect(() => setText(drift), [drift]);
  return <form className="st-cmd" onSubmit={(e) => { e.preventDefault(); if (text.trim() !== drift) onApply(text.trim()); }}>
    <TextField label="folof drift" value={text} onChange={setText} placeholder="voxel-shell:3,voxel-ecto-bloom:2,prism-drift:1 hold=90 meld=4 wander=0.5" />
    <PillButton type="submit" disabled={text.trim() === drift}>Apply</PillButton>
  </form>;
}

function OverlayPicks({ id, hide, running, onChange }: { id: string; hide: string | null; running: boolean; onChange: (hide: string | null) => void }) {
  const hidden = parseHide(hide);
  return (
    <fieldset className="st-overlays">
      <legend>Overlays <span className="dim">{hidden.length ? `${OVERLAY_PIECES.length - hidden.length} of ${OVERLAY_PIECES.length} on` : 'all on'}{running ? ' · applies now' : ' · used at the next start'}</span></legend>
      <div className="st-overlay-grid">
        {OVERLAY_PIECES.map((p) => (
          <Toggle key={p.id} label={p.name} description={p.note} checked={!hidden.includes(p.id)} onChange={(on) => onChange(toggleHide(hide, p.id, on))} />
        ))}
      </div>
      <p className="dim st-overlay-note">The station ident, the maker credit (lockup) and a third-party look's credit always show. Theme and lockup are under Picture. {id}'s picks are saved with the stream.</p>
    </fieldset>
  );
}

/** Go live: the exact frame the challenge is tied to, the build that would go out, and a box where the owner types the
 *  phrase himself. Nothing is sent until the manager checks the answer. */
function GoLive({ id, dest, base, build, dirty, onClose, act }: { id: string; dest: string; base: string; build: string; dirty: number; onClose: () => void; act: (p: string, b?: unknown) => Promise<boolean> }) {
  const [c, setC] = useState<Prepared | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const prepare = useCallback(() => { setC(null); setErr(null); setTyped(''); steer<Prepared>(`${base}/live/prepare`).then(setC).catch((e) => setErr((e as Error).message)); }, [base]);
  useEffect(prepare, [prepare]);
  const ok = c !== null && phraseOk(typed, c.phrase);
  return (
    <Dialog open title={`Go live: ${id} → ${dest}`} onClose={onClose} closeButton width={640}
      actions={<><PillButton onClick={onClose}>Cancel</PillButton><PillButton onClick={prepare}>New frame</PillButton><PrimaryButton danger disabled={!ok} onClick={() => void act(`${base}/live`, { nonce: c!.nonce, typed, frameAt: c!.frameAt }).then((done) => done && onClose())}>Go live</PrimaryButton></>}>
      {err && <p className="st-error">{err}</p>}
      {c && <div className="st-live">
        <img src={`data:image/jpeg;base64,${c.frame}`} alt={`The frame that goes out first: ${id} at ${new Date(c.frameAt).toLocaleTimeString()}`} width={480} height={270} />
        <p>This is what {dest} gets, from build <b>{c.build}</b>{dirty || c.build !== build ? <span className="st-warn"> (the checkout has uncommitted changes: what runs is the working copy)</span> : null}. Frame from {new Date(c.frameAt).toLocaleTimeString()}; the answer holds for two minutes.</p>
        <TextField label={`Type: ${c.phrase}`} value={typed} onChange={setTyped} placeholder={c.phrase} />
      </div>}
    </Dialog>
  );
}

function AddStream({ act }: { act: (p: string, b?: unknown) => Promise<boolean> }) {
  const [id, setId] = useState(''), [dest, setDest] = useState('file'), [theme, setTheme] = useState('D'), [url, setUrl] = useState('');
  const info = destInfo(dest), urlProblem = info.needsUrl ? ingestUrlProblem(url) : null;
  const ok = /^[a-z0-9-]{1,24}$/.test(id.trim()) && !urlProblem;
  return (
    <GlassCard variant="panel" className="st-add">
      <h2>Add a stream</h2>
      <form className="st-add-row" onSubmit={(e) => { e.preventDefault(); if (!ok) return; void act('/api/streams', { id: id.trim(), dest, theme, lockup: 'L3', ...(info.needsUrl ? { url: url.trim() } : {}) }).then((done) => { if (done) { setId(''); setUrl(''); } }); }}>
        <TextField label="Id (a-z, 0-9, -)" value={id} onChange={(v) => setId(v.toLowerCase())} placeholder="ozo-night" />
        <Select label="Goes to" layout="stack" value={dest} options={DEST_OPTS} onChange={setDest} />
        <Select label="Theme" layout="stack" value={theme} options={THEME_OPTS} onChange={setTheme} />
        <PrimaryButton type="submit" disabled={!ok}>Add</PrimaryButton>
      </form>
      {info.needsUrl && <div className="st-add-url">
        <TextField label={`${info.label} Stream URL (no key)`} value={url} onChange={setUrl} placeholder="rtmps://<your kick ingest>/app" />
        <p className={url && urlProblem ? 'st-error' : 'dim'}>{url && urlProblem ? urlProblem : `${info.label} gives each account its own ingest server: copy the Stream URL from its dashboard. The Stream Key goes only in the Keychain.`}</p>
      </div>}
      {info.key && <CodeBlock label={`${info.label} stream key (Keychain: ${info.key})`}>{keychainCommand(info.key)}</CodeBlock>}
      <p className="dim">Twitch, YouTube and Kick read their key from the Keychain only when the stream goes live; a test always records to a local file.</p>
    </GlassCard>
  );
}

function PhoneLink({ link }: { link: Link | null }) {
  if (!link) return null;
  return (
    <GlassCard variant="panel" className="st-add">
      <h2>On your phone</h2>
      {link.url && link.tailnet ? <ShareLink url={link.url} label="Streams page (tailnet)" compact /> : <p className="dim">{link.url ? `Tailnet link: ${link.url} — ` : ''}{link.why ?? 'not available'}</p>}
    </GlassCard>
  );
}

interface FromRow { id: string; name: string; here: boolean; live: string[] | null }
interface From { stations: FromRow[]; from: string | null; default: string | null; why: string | null }
/** Stream from: which station Mac this page drives (modules/streams/stations.ts). One is live per stream key: a switch
 *  away from a live station stops its streams first, behind a ChangeConfirm that says so; going live stays the owner's. */
function StreamFrom({ onSwitched }: { onSwitched: () => void }) {
  const [f, setF] = useState<From | null>(null);
  const [to, setTo] = useState<FromRow | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const load = useCallback(() => { get<From>('/api/streams/from').then(setF).catch(() => setF(null)); }, []);
  useEffect(() => { load(); const t = setInterval(load, 10_000); return () => clearInterval(t); }, [load]);
  if (!f || !f.stations.length) return f?.why ? <GlassCard variant="panel" className="st-banner"><p>Stream from: {f.why}</p></GlassCard> : null;
  const cur = f.stations.find((s) => s.id === f.from) ?? f.stations[0];
  const say = (s: FromRow) => (s.live === null ? 'not answering' : s.live.length ? `live: ${s.live.join(', ')}` : 'not live');
  const confirm = async () => {
    if (!to) return;
    setBusy(true); setErr('');
    try { const r = await steer<{ say: string }>('/api/streams/from', { to: to.id, stopLive: Boolean(cur.live?.length) }); toast(r.say); setTo(null); load(); onSwitched(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <GlassCard variant="panel" className="st-from">
      <div className="st-from-row">
        <Segmented label="Stream from" showLabel value={cur.id} options={f.stations.map((s) => ({ value: s.id, label: `${s.name}${s.id === f.default ? ' (default)' : ''}` }))}
          onChange={(id) => { const s = f.stations.find((x) => x.id === id); if (s && s.id !== cur.id) { setErr(''); setTo(s); } }} />
        <p className="dim st-note">{f.stations.map((s) => `${s.name}: ${say(s)}`).join(' · ')}. One station is live per stream key; Go live refuses while the other one is.</p>
      </div>
      <ChangeConfirm open={!!to} title={`Stream from ${to?.name ?? ''}?`}
        summary={cur.live?.length ? <>This stops the live stream on {cur.name} ({cur.live.join(', ')}) first. It comes back only when you go live again, from {to?.name}.</> : <>Nothing is live on {cur.name}. Nothing goes live on {to?.name}: that stays your Go live.</>}
        changes={[{ label: 'This page drives', from: cur.name, to: to?.name ?? '' }, ...(cur.live?.length ? [{ label: `Live on ${cur.name}`, from: cur.live.join(', '), to: 'stopped' }] : [])]}
        confirmLabel={cur.live?.length ? `Stop ${cur.name} and switch` : 'Switch'} busy={busy} busyLabel="Switching…" error={err || undefined}
        onConfirm={() => void confirm()} onCancel={() => { if (!busy) setTo(null); }} />
    </GlassCard>
  );
}
