// #/command/streams: every virtual stream on one page. A card per stream with its live thumbnail, pickers that apply
// at once (theme, lockup, look, genre, mood, a folof preset or drift as the picture, and which overlays show, saved per stream and passed to the page), start, stop and restart a test, health (fps, bitrate against the cap,
// audio, picture, CPU, memory, GPU), its last log lines and owner commands for that stream alone. Streams can be added,
// duplicated and removed (the list in ~/.config/ozo/virtual.json). Go live stays gated: it shows the exact frame and
// wants "live" plus the build hash typed by the owner. Dev server and station only; phone-friendly.
import { useCallback, useEffect, useState } from 'react';
import { Badge, ConfirmDialog, Dialog, EmptyState, GlassCard, Meter, OutputLog, PillButton, PrimaryButton, Select, ShareLink, TextField, Toggle, type Option } from 'maia-ui';
import { get, post, toast } from '../../../api';
import { Page } from '../../../ui/bits';
import { GENRES_ON_AIR } from '../../../../modules/broadcast/chat/owner';
import { LOCKS, THEMES } from '../../../../modules/broadcast/layout';
import { OVERLAY_PIECES, parseHide, toggleHide } from '../../../../modules/broadcast/overlayPick';
import type { LookRow } from '../../../../modules/broadcast/looks';
import { MOODS } from '../../../../modules/moods/model';
import { PRESETS as FOLOF_PRESETS } from '../../../../modules/folof/presets';
import { audioShare, capInfo, fmtUptime, phraseOk, pictureInfo, QUICK, stateTone, type Link, type Prepared, type Row, type Streams as Data } from './model';
import './streams.css';

const AUTO = '';
const THEME_OPTS: Option<string>[] = THEMES.map((t) => ({ value: t.id, label: `${t.id} · ${t.name}` }));
const LOCK_OPTS: Option<string>[] = LOCKS.map((l) => ({ value: l.id, label: `${l.id} · ${l.name}` }));
const GENRE_OPTS: Option<string>[] = [{ value: AUTO, label: 'Rotation' }, ...GENRES_ON_AIR.map((g) => ({ value: g.id, label: g.name }))];
// folof as the picture: melds in over Holo and follows folof's control channel (modules/folof/station.ts)
const FOLOF_OPTS: Option<string>[] = [{ value: AUTO, label: 'Holo (no folof)' }, ...FOLOF_PRESETS.filter((p) => !p.experimental).map((p) => ({ value: p.id, label: p.name }))];
const MOOD_OPTS: Option<string>[] = [{ value: AUTO, label: "Genre's own" }, ...Object.values(MOODS).map((m) => ({ value: m.id, label: m.name }))];
const DEST_OPTS: Option<string>[] = [{ value: 'file', label: 'File (never leaves this Mac)' }, { value: 'twitch', label: 'Twitch' }, { value: 'youtube', label: 'YouTube' }];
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
  const act = async (path: string, body: unknown = {}) => { try { const r = await post<{ say?: string }>(path, body); if (r.say) toast(r.say); await load(); return true; } catch (e) { toast((e as Error).message, 'error'); return false; } };

  const running = d?.rows.filter((r) => r.status).length ?? 0;
  return (
    <Page title="Streams" line={d ? `${d.rows.length} stream${d.rows.length === 1 ? '' : 's'} · ${running} running${d.gpu !== null ? ` · GPU ${d.gpu}% (whole Mac)` : ''} · build ${d.build || '—'}${d.dirty ? ` + ${d.dirty} uncommitted` : ''}` : 'Loading…'}
      actions={<><PillButton onClick={() => { location.hash = '#/command/broadcast'; }}>Broadcast</PillButton></>}>
      {d && !d.manager && <GlassCard variant="panel" className="st-banner"><p>The stream manager isn't running. It holds the browsers and encoders, so streams keep going when the dev server restarts.</p><PrimaryButton onClick={() => void act('/api/streams/manager')}>Start the manager</PrimaryButton></GlassCard>}
      {d?.ready && <GlassCard variant="panel" className="st-banner"><p>{d.ready}</p></GlassCard>}
      {d && d.problems.length > 0 && <GlassCard variant="panel" className="st-banner"><p>Config: {d.problems.join(' · ')}</p></GlassCard>}
      <div className="st-grid">
        {d?.rows.map((r) => <StreamCard key={r.spec.id} r={r} tick={tick} looks={looks} act={act} build={d.build} dirty={d.dirty} />)}
        {d?.manager && d.rows.length === 0 && <EmptyState title="No streams yet">Add one below: it renders headless and records to a local file until you take it live.</EmptyState>}
      </div>
      {d?.manager && <AddStream act={act} />}
      <PhoneLink link={link} />
    </Page>
  );
}

function StreamCard({ r, tick, looks, act, build, dirty }: { r: Row; tick: number; looks: Option<string>[]; act: (p: string, b?: unknown) => Promise<boolean>; build: string; dirty: number }) {
  const { spec: s, status: st } = r, id = s.id, base = `/api/streams/${id}`;
  const [cmd, setCmd] = useState('');
  const [remove, setRemove] = useState(false);
  const [live, setLive] = useState(false);
  const set = (k: string, v: string) => void act(`${base}/set`, { [k]: v || null });
  const cap = st ? capInfo(st) : null, pic = st ? pictureInfo(st) : null;
  return (
    <GlassCard variant="panel" className="st-card">
      <div className="st-head">
        <h2>{id}</h2>
        <Badge tone={st ? BADGE[stateTone(st)] : 'neutral'} dot>{st ? `${st.mode === 'live' ? 'LIVE · ' : 'test · '}${st.state}` : 'stopped'}</Badge>
        <span className="dim">→ {s.dest}</span>
      </div>
      <div className="st-thumb">
        {st?.thumbAt ? <img src={`${base}/thumb?t=${tick}`} alt={`${id}: the stream's picture a moment ago`} width={480} height={270} /> : <div className="st-thumb-empty">{st ? 'waiting for the first frame…' : 'not running'}</div>}
      </div>
      <div className="st-actions">
        {!st ? <PrimaryButton onClick={() => void act(`${base}/start`)}>Start test</PrimaryButton> : <PillButton onClick={() => void act(`${base}/stop`)} danger>Stop</PillButton>}
        {st && <PillButton onClick={() => void act(`${base}/restart`)}>Restart</PillButton>}
        <PillButton onClick={() => void act(`${base}/duplicate`)}>Duplicate</PillButton>
        <PillButton onClick={() => setRemove(true)} disabled={Boolean(st)} title={st ? 'Stop it first' : undefined}>Remove</PillButton>
        {s.dest !== 'file' && st?.mode !== 'live' && <PillButton onClick={() => setLive(true)} disabled={!st?.thumbAt} title={!st?.thumbAt ? 'Start a test first: Go live shows its frame' : undefined}>Go live…</PillButton>}
      </div>
      <div className="st-pickers">
        <Select label="Theme" layout="stack" value={s.theme} options={THEME_OPTS} onChange={(v) => set('theme', v)} />
        <Select label="Lockup" layout="stack" value={s.lockup} options={LOCK_OPTS} onChange={(v) => set('lockup', v)} />
        <Select label="Look" layout="stack" value={s.look ?? AUTO} options={looks.some((o) => o.value === (s.look ?? AUTO)) ? looks : [...looks, { value: s.look!, label: `${s.look} (off air)` }]} onChange={(v) => set('look', v)} />
        <Select label="Genre" layout="stack" value={s.genre ?? AUTO} options={GENRE_OPTS} onChange={(v) => set('genre', v)} />
        <Select label="Mood" layout="stack" value={s.mood ?? AUTO} options={MOOD_OPTS} onChange={(v) => set('mood', v)} />
        <Select label="folof" layout="stack" value={s.folof ?? AUTO} options={FOLOF_OPTS.some((o) => o.value === (s.folof ?? AUTO)) ? FOLOF_OPTS : [...FOLOF_OPTS, { value: s.folof!, label: s.folof! }]} onChange={(v) => set('folof', v)} />
      </div>
      <DriftField drift={s.drift ?? ''} onApply={(d) => set('drift', d)} />
      <OverlayPicks id={id} hide={s.hide ?? null} running={Boolean(st)} onChange={(h) => set('hide', h ?? '')} />
      {st && <div className="st-health">
        <div className="st-meter"><span>Bitrate</span><Meter value={cap!.share} label={`Bitrate: ${cap!.text}`} /><span className={`st-${cap!.tone}`}>{cap!.text}</span></div>
        <div className="st-meter"><span>Audio</span><Meter value={audioShare(st.audioDb)} label={`Audio ${st.audioDb ?? 'no reading'} dB`} /><span className={st.silentFor > 10 ? 'st-warn' : ''}>{st.audioDb === null ? '—' : `${st.audioDb} dB`}{st.silentFor > 10 ? ` · silent ${Math.round(st.silentFor)} s` : ''}</span></div>
        <p className="st-facts">
          <span>{st.pageFps ?? '—'} fps</span><span>enc {st.encFps ?? '—'} fps ×{st.speed ?? '—'}</span><span>CPU {st.cpu}%</span><span>{st.rssMB} MB</span>
          <span className={`st-${pic!.tone}`}>{pic!.text}</span>{st.look && <span>look {st.look}</span>}<span>up {fmtUptime(st.uptime)}</span>{(st.restarts ?? 0) > 0 && <span className="st-warn">restarts {st.restarts}</span>}
        </p>
        {st.error && <p className="st-error">{st.error}</p>}
        <p className="dim st-target">{st.target}</p>
      </div>}
      {st && <div className="st-owner">
        <div className="st-quick">{QUICK.map((q) => <PillButton key={q} size="sm" onClick={() => void act(`${base}/owner`, { text: q })}>{q}</PillButton>)}</div>
        <form className="st-cmd" onSubmit={(e) => { e.preventDefault(); if (cmd.trim()) void act(`${base}/owner`, { text: cmd.trim() }).then((ok) => ok && setCmd('')); }}>
          <TextField label="Owner command for this stream" value={cmd} onChange={setCmd} placeholder="!card LATE NIGHT SIGNAL · !genre jungle · !bpm 140" />
          <PillButton type="submit">Send</PillButton>
        </form>
      </div>}
      <OutputLog label={`${id} log`} lines={r.log} status={st ? (st.state === 'error' ? 'failed' : 'running') : 'idle'} statusText={st ? st.state : 'stopped'} maxHeight={140} empty="Nothing yet." />
      <ConfirmDialog open={remove} title={`Remove ${id}?`} body="It comes out of the stream list (~/.config/ozo/virtual.json). Its recordings stay." confirmLabel="Remove" danger onCancel={() => setRemove(false)} onConfirm={() => { setRemove(false); void fetch(base, { method: 'DELETE' }).then(async (x) => { const j = await x.json().catch(() => ({})); toast(j.say ?? j.error ?? 'done', x.ok ? 'ok' : 'error'); }); }} />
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
      <p className="dim st-overlay-note">The station ident, the maker credit (lockup) and a third-party look's credit always show. Theme and lockup are picked above. {id}'s picks are saved with the stream.</p>
    </fieldset>
  );
}

/** Go live: the exact frame the challenge is tied to, the build that would go out, and a box where the owner types the
 *  phrase himself. Nothing is sent until the manager checks the answer. */
function GoLive({ id, dest, base, build, dirty, onClose, act }: { id: string; dest: string; base: string; build: string; dirty: number; onClose: () => void; act: (p: string, b?: unknown) => Promise<boolean> }) {
  const [c, setC] = useState<Prepared | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const prepare = useCallback(() => { setC(null); setErr(null); setTyped(''); post<Prepared>(`${base}/live/prepare`).then(setC).catch((e) => setErr((e as Error).message)); }, [base]);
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
  const [id, setId] = useState(''), [dest, setDest] = useState('file'), [theme, setTheme] = useState('D');
  return (
    <GlassCard variant="panel" className="st-add">
      <h2>Add a stream</h2>
      <form className="st-add-row" onSubmit={(e) => { e.preventDefault(); void act('/api/streams', { id: id.trim(), dest, theme, lockup: 'L3' }).then((ok) => ok && setId('')); }}>
        <TextField label="Id (a-z, 0-9, -)" value={id} onChange={(v) => setId(v.toLowerCase())} placeholder="ozo-night" />
        <Select label="Goes to" layout="stack" value={dest} options={DEST_OPTS} onChange={setDest} />
        <Select label="Theme" layout="stack" value={theme} options={THEME_OPTS} onChange={setTheme} />
        <PrimaryButton type="submit" disabled={!/^[a-z0-9-]{1,24}$/.test(id.trim())}>Add</PrimaryButton>
      </form>
      <p className="dim">Twitch and YouTube read their key from the Keychain only when the stream goes live; a test always records to a local file.</p>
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
