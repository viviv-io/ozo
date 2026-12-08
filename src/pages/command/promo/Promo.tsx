// #/command/promo: the marketing section. A gallery of promo pieces (from the promo kit, `bun run promo <pass>` in
// design-pass) with status, each size previewed, captions and alt text to copy, downloads, and the platforms' own
// compose pages; a post calendar he ticks by hand; "Make promo from pass" (this Mac only). It never posts anything
// and holds no platform key. Controls are maia-ui's.
import { useEffect, useMemo, useState } from 'react';
import { Badge, Checkbox, CopyButton, EmptyState, GlassCard, LinkButton, MediaFrame, MonthCalendar, PillButton, PrimaryButton, Segmented, Select, Tabs, TextField, type CalendarMark, toast, PageFrame, JobLog, dayKey } from 'maia-ui';
import { follow, stopJob, type Job } from '../../../api';
import { change, fileUrl, load, send, type PromoData, type Piece, type Status } from './api';
import '../../command.css';
import './promo.css';

type Filter = 'all' | Status;
const MAC_ONLY = 'On the Mac only';

function PieceCard({ p, data, reload }: { p: Piece; data: PromoData; reload: () => void }) {
  const [sel, setSel] = useState(p.files[0]?.file ?? '');
  const [plat, setPlat] = useState(p.captions[0]?.platform ?? '');
  const [where, setWhere] = useState(p.captions[0]?.platform ?? data.platforms[0]!.id);
  const file = p.files.find((f) => f.file === sel) ?? p.files[0];
  const cap = p.captions.find((c) => c.platform === plat);
  const platName = (id: string) => data.platforms.find((x) => x.id === id)?.name ?? id;
  const compose = data.platforms.find((x) => x.id === plat)?.compose;
  const act = (c: Record<string, unknown>, ok: string) => change({ piece: p.id, ...c }).then(() => { toast(ok); reload(); }).catch((e) => toast(String(e.message ?? e), 'error'));
  return (
    <GlassCard variant="panel" className="promo-piece">
      <header className="promo-piece-head">
        <h3>{p.title}</h3>
        <p className="faint promo-meta">{p.date}{p.pass ? <> · from <span className="mono">{p.pass}</span></> : null}{p.teaser ? ' · teaser' : ''}</p>
      </header>
      <div className="promo-row promo-status">
        <Segmented label={`Status of ${p.title}`} value={p.status} options={[{ value: 'draft', label: 'Draft' }, { value: 'picked', label: 'Picked' }, { value: 'posted', label: 'Posted' }]} onChange={(s) => act({ op: 'status', status: s }, `${p.title}: ${s}`)} />
        {p.status === 'picked' && <Badge tone="live" dot>ready to post</Badge>}
      </div>
      {p.posted.length > 0 && <p className="promo-posted">Posted: {p.posted.map((x, i) => <span key={i}>{i ? ', ' : ''}{platName(x.where)} {x.date}{x.url ? <> (<a href={x.url} target="_blank" rel="noreferrer">link</a>)</> : null}</span>)}</p>}
      {!p.files.length ? <EmptyState compact>No files in this piece yet.</EmptyState> : (
        <div className="promo-body">
          <div className="promo-sizes" role="group" aria-label={`Sizes of ${p.title}`}>
            {p.files.map((f) => <MediaFrame key={f.file} src={fileUrl(p.id, f.file)} alt={f.alt ?? `${p.title}, ${f.file}`} kind={f.kind === 'loop' && !/\.gif$/i.test(f.file) ? 'video' : 'image'} width={f.w} height={f.h} label={f.size ? `${f.file.replace(/-\d+x\d+\.\w+$/, '')} ${f.size.replace('x', '×')}` : f.file} maxHeight={96} selected={f.file === file?.file} onOpen={() => setSel(f.file)} />)}
          </div>
          {file && (
            <div className="promo-preview">
              <MediaFrame src={fileUrl(p.id, file.file)} alt={file.alt ?? `${p.title}, ${file.file}`} kind={file.kind === 'loop' && !/\.gif$/i.test(file.file) ? 'video' : 'image'} width={file.w} height={file.h} label={file.file} maxHeight={340} />
              <div className="promo-row">
                <LinkButton href={fileUrl(p.id, file.file, true)} variant="pill" size="sm">Download</LinkButton>
                <CopyButton text={file.alt ?? ''} label="Copy alt text" doneLabel="Alt text copied" />
                {file.platforms.length > 0 && <span className="faint promo-small">for {file.platforms.map(platName).join(', ')}</span>}
              </div>
              {file.alt ? <p className="promo-alt"><b>Alt:</b> {file.alt}</p> : <p className="faint promo-small">No alt text for this file in post.md yet.</p>}
            </div>
          )}
        </div>
      )}
      {p.captions.length > 0 ? (
        <div className="promo-captions">
          <Tabs label={`Captions for ${p.title}`} value={plat} tabs={p.captions.map((c) => ({ value: c.platform, label: platName(c.platform), meta: c.drafts.length > 1 ? c.drafts.length : undefined }))} onChange={setPlat} />
          {cap?.drafts.map((d, i) => (
            <div key={i} className="promo-draft">
              {cap.drafts.length > 1 && <small className="faint">Draft {i + 1}</small>}
              <p>{d}</p>
              <div className="promo-row"><CopyButton text={d} label="Copy caption" doneLabel="Caption copied" />{compose ? <LinkButton href={compose} external variant="pill" size="sm">Open {platName(plat)} compose</LinkButton> : null}</div>
            </div>
          ))}
        </div>
      ) : <p className="faint promo-small">{p.hasPost ? 'post.md has no platform sections yet.' : 'No post.md yet.'}</p>}
      <footer className="promo-row promo-foot">
        <Select label="Posted on" layout="bare" value={where} options={data.platforms.map((x) => ({ value: x.id, label: x.name }))} onChange={setWhere} />
        <PillButton size="sm" onClick={() => act({ op: 'posted', where, date: dayKey() }, `Marked posted on ${platName(where)}`)}>Mark posted today</PillButton>
        <PillButton size="sm" disabled={!data.here} title={data.here ? undefined : MAC_ONLY} onClick={() => send('/api/promo/open', { piece: p.id }).catch((e) => toast(String(e.message ?? e), 'error'))}>{data.here ? 'Open folder' : `Open folder (${MAC_ONLY.toLowerCase()})`}</PillButton>
      </footer>
    </GlassCard>
  );
}

function Calendar({ data, reload }: { data: PromoData; reload: () => void }) {
  const t = dayKey();
  const [month, setMonth] = useState(t.slice(0, 7)), [day, setDay] = useState<string | null>(t);
  const [where, setWhere] = useState(data.platforms[0]!.id), [piece, setPiece] = useState(''), [note, setNote] = useState('');
  const rows = data.calendar.filter((r) => !r.dropped);
  const marks = useMemo(() => {
    const m: Record<string, CalendarMark> = {};
    for (const r of rows) { const k = m[r.date] ?? { count: 0, done: true, title: '' }; k.count! += 1; k.done = k.done && r.done; k.title = [k.title, r.where].filter(Boolean).join(', '); m[r.date] = k; }
    return m;
  }, [rows]);
  const onDay = rows.filter((r) => r.date === day);
  const upcoming = rows.filter((r) => !r.done && r.date >= t).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  const name = (id: string) => data.platforms.find((x) => x.id === id)?.name ?? id;
  const title = (id: string | null) => (id ? data.pieces.find((x) => x.id === id)?.title ?? id : null);
  const go = (c: Record<string, unknown>) => change(c).then(reload).catch((e) => toast(String(e.message ?? e), 'error'));
  return (
    <GlassCard variant="panel" className="promo-cal">
      <h2>Post calendar</h2>
      <p className="faint promo-small">Plan a post on a day, then tick it when you have posted it yourself. Rows are never deleted: Drop hides one.</p>
      <div className="promo-cal-cols">
        <MonthCalendar label="Post calendar" month={month} onMonthChange={setMonth} today={t} selected={day} onSelect={setDay} marks={marks} />
        <div className="promo-cal-side">
          {day && <>
            <h3>{day}</h3>
            {onDay.length ? <ul className="promo-checklist">{onDay.map((r) => (
              <li key={r.id}>
                <Checkbox label={`${name(r.where)}${r.piece ? `: ${title(r.piece)}` : ''}`} description={r.note || undefined} checked={r.done} onChange={(v) => go({ op: 'cal-tick', id: r.id, done: v })} />
                <PillButton size="sm" onClick={() => go({ op: 'cal-drop', id: r.id })} aria-label={`Drop ${name(r.where)} on ${r.date}`}>Drop</PillButton>
              </li>
            ))}</ul> : <p className="faint promo-small">Nothing planned this day.</p>}
            <div className="promo-add">
              <Select label="Where" value={where} options={data.platforms.map((x) => ({ value: x.id, label: x.name }))} onChange={setWhere} layout="stack" />
              <Select label="Piece" value={piece} options={[{ value: '', label: 'None yet' }, ...data.pieces.map((x) => ({ value: x.id, label: x.title }))]} onChange={setPiece} layout="stack" />
              <TextField label="Note" value={note} onChange={setNote} placeholder="optional" />
              <PillButton size="sm" onClick={() => go({ op: 'cal-add', date: day, where, piece: piece || null, note }).then(() => setNote(''))}>Plan it</PillButton>
            </div>
          </>}
          {upcoming.length > 0 && <>
            <h3>Coming up</h3>
            <ul className="promo-upcoming">{upcoming.map((r) => <li key={r.id}><span className="mono">{r.date}</span> {name(r.where)}{r.piece ? ` · ${title(r.piece)}` : ''}</li>)}</ul>
          </>}
        </div>
      </div>
    </GlassCard>
  );
}

export default function Promo() {
  const [data, setData] = useState<PromoData | null>(null), [err, setErr] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [pass, setPass] = useState(''), [job, setJob] = useState<Job | null>(null);
  const reload = () => load().then((d) => { setData(d); setErr(''); setPass((p) => p || d.passes[0]?.name || ''); }).catch((e) => setErr(String(e.message ?? e)));
  useEffect(() => { reload(); }, []);
  const shown = (data?.pieces ?? []).filter((p) => filter === 'all' || p.status === filter);
  const count = (s: Status) => data?.pieces.filter((p) => p.status === s).length ?? 0;
  const make = () => send<{ job: Job }>('/api/promo/make', { pass }).then((r) => { setJob(r.job); toast(`Making promo from ${pass}: this takes minutes`); }).catch((e) => toast(String(e.message ?? e), 'error'));
  return (
    <div className="cc-page">
    <PageFrame title="Marketing" line={<>Promo pieces made from picked design passes: preview each size, copy captions and alt text, download, then post them yourself on each platform. Nothing here posts or holds a platform key. <a href="#/command">Back to the Command Center</a>.</>}
      actions={<Segmented label="Show" value={filter} onChange={setFilter} options={[{ value: 'all', label: `All ${data?.pieces.length ?? ''}` }, { value: 'draft', label: `Draft ${count('draft')}` }, { value: 'picked', label: `Picked ${count('picked')}` }, { value: 'posted', label: `Posted ${count('posted')}` }]} />}>
      <div className="promo-stack">
        {err && <EmptyState compact>{err}</EmptyState>}
        <GlassCard variant="panel" className="promo-make">
          <div className="promo-make-row">
            <div>
              <h2>Make promo from a pass</h2>
              <p className="faint promo-small">Runs <span className="mono">bun run promo {pass || '<pass>'}</span> in design-pass. It renders the picked variants at social sizes into <span className="mono">{data?.dir ?? 'promo/'}</span>; it is slow, one piece at a time.</p>
            </div>
            <div className="promo-row">
              <Select label="Pass" layout="bare" value={pass} options={(data?.passes ?? []).map((x) => ({ value: x.name, label: `${x.name} (${x.picks} pick${x.picks === 1 ? '' : 's'})` }))} onChange={setPass} disabled={!data?.passes.length} />
              <PrimaryButton size="sm" disabled={!pass || !data?.here} title={data && !data.here ? MAC_ONLY : undefined} onClick={make}>{data && !data.here ? MAC_ONLY : 'Make promo'}</PrimaryButton>
              <PillButton size="sm" disabled={!data?.here} title={data && !data.here ? MAC_ONLY : undefined} onClick={() => send('/api/promo/open', {}).catch((e) => toast(String(e.message ?? e), 'error'))}>Open promo folder</PillButton>
            </div>
          </div>
          <JobLog job={job} follow={follow} onStop={stopJob} onEnd={(s) => { if (s === 'done') { toast('Promo pieces ready'); reload(); } }} />
        </GlassCard>
        {data && !data.pieces.length && <EmptyState title="No promo pieces yet">{data.exists ? 'The promo folder is empty.' : `No promo folder yet (${data.dir}).`} Make one from a picked pass above.</EmptyState>}
        {data && data.pieces.length > 0 && !shown.length && <EmptyState compact>No {filter} pieces.</EmptyState>}
        <div className="promo-gallery">{shown.map((p) => <PieceCard key={p.id} p={p} data={data!} reload={reload} />)}</div>
        {data && <Calendar data={data} reload={reload} />}
      </div>
    </PageFrame>
    </div>
  );
}
