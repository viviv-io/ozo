// The feature timeline (dev build only, #/command/timeline): everything that landed, as points of light in a 4D space
// (time, area, status, size), or as a plain list by day. Read from /api/timeline (How we got here's timeline.csv, with
// git merges filling the gaps); ozo only reads. With Reduce Motion the list is the default and the space holds still.
import { useEffect, useMemo, useRef, useState, lazy, Suspense, type KeyboardEvent } from 'react';
import {
  Badge, Checkbox, CopyButton, EmptyState, GlassCard, Keycap, LinkButton, Param, PillButton, Segmented, Table, TabPanel, Tabs, Toggle,
  useReducedMotion, type TableColumn,
} from 'maia-ui';
import { get } from '../../../api';
import { Page } from '../../../ui/bits';
import { AREAS, STATUSES, type Area, type Feature, type Status, type Timeline as TimelineData } from '../../../../modules/timeline/types';
import { AREA_COLOR, step } from './geometry';
import { PARCEL, STATUS_TONE, dayKey, dayLabel, fmtLines, fmtWhen } from './format';
import './timeline.css';
import { useAreaTheme } from './areaTheme';

const Space = lazy(() => import('./Space'));
type ViewMode = 'space' | 'list';
const VIEW_KEY = 'ozo.timeline.view';

function Detail({ f, onClose }: { f: Feature; onClose: () => void }) {
  return (
    <GlassCard variant="panel" className="tl-detail">
      <div className="tl-detail-head">
        <span className="tl-dot" style={{ background: AREA_COLOR[f.area] }} aria-hidden="true" />
        <h2>{f.title}</h2>
      </div>
      {f.line && f.line !== f.title && <p className="tl-detail-line">{f.line}</p>}
      <div className="tl-badges">
        <Badge color={AREA_COLOR[f.area]} variant="outline">{f.area}</Badge>
        <Badge tone={STATUS_TONE[f.status]} dot>{f.status}</Badge>
        {f.lines > 0 && <Badge>{fmtLines(f.lines)} lines</Badge>}
        <Badge variant="outline">{f.source === 'csv' ? 'How we got here' : 'from git'}</Badge>
      </div>
      <dl className="tl-facts">
        <dt>When</dt><dd className="mono">{fmtWhen(f)}</dd>
        {f.repo && <><dt>Repo</dt><dd className="mono">{f.repo}</dd></>}
        {f.commit && <><dt>Commit</dt><dd className="tl-commit"><span className="mono">{f.commit}</span><CopyButton text={f.commit} label="Copy commit" /></dd></>}
      </dl>
      <div className="tl-badges">
        {f.slug ? <LinkButton href={PARCEL(f.slug)} external variant="pill" size="sm">Open its Parcel</LinkButton>
          : <span className="faint tl-small">No Parcel yet.</span>}
        <PillButton size="sm" onClick={onClose}>Back out <Keycap>Esc</Keycap></PillButton>
      </div>
    </GlassCard>
  );
}

export default function Timeline() {
  useAreaTheme(); // area colours come from the theme's clip palette
  const reduced = useReducedMotion();
  const [data, setData] = useState<TimelineData | null>(null);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState<ViewMode>(() => {
    try { const v = localStorage.getItem(VIEW_KEY); if (v === 'space' || v === 'list') return v; } catch { /* storage off */ }
    return reduced ? 'list' : 'space';
  });
  const [area, setArea] = useState<'all' | Area>('all');
  const [statuses, setStatuses] = useState<Set<Status>>(() => new Set(STATUSES));
  const [angle, setAngle] = useState(0);
  const [auto, setAuto] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const sig = useRef('');

  const load = () => get<TimelineData>('/api/timeline').then((d) => {
    setErr('');
    const s = JSON.stringify(d.features);
    if (s !== sig.current) { sig.current = s; setData(d); }
  }).catch((e) => setErr((e as Error).message));
  useEffect(() => {
    void load();
    // A live supplement: new merges and csv rows show up while the page is open (only while the tab is visible).
    const id = setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    return () => clearInterval(id);
  }, []);
  const pickMode = (m: ViewMode) => { setMode(m); try { localStorage.setItem(VIEW_KEY, m); } catch { /* storage off */ } };

  const features = data?.features ?? [];
  const shown = useMemo(() => (f: Feature) => (area === 'all' || f.area === area) && statuses.has(f.status), [area, statuses]);
  const order = useMemo(() => features.filter(shown), [features, shown]);
  const byId = useMemo(() => new Map(features.map((f) => [f.id, f])), [features]);
  const sel = selected ? byId.get(selected) ?? null : null;
  const foc = focused ? byId.get(focused) ?? null : null;
  const countArea = (a: Area) => features.filter((f) => f.area === a && statuses.has(f.status)).length;
  const countStatus = (s: Status) => features.filter((f) => f.status === s && (area === 'all' || f.area === area)).length;
  const waiting = features.filter((f) => f.status === 'waiting on you').length;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('input, textarea, [role="tab"], [role="slider"], [role="radio"], button, a')) return;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown') { e.preventDefault(); setSelected(step(order, selected, 1, Date.now())); if (focused) setFocused(null); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp') { e.preventDefault(); setSelected(step(order, selected, -1, Date.now())); if (focused) setFocused(null); }
    else if (k === 'Home' && order.length) { e.preventDefault(); setSelected(order[0].id); }
    else if (k === 'End' && order.length) { e.preventDefault(); setSelected(order[order.length - 1].id); }
    else if (k === 'Enter' && selected) { e.preventDefault(); setFocused(selected); }
    else if (k === 'Escape') { if (focused) setFocused(null); else setSelected(null); }
  };

  const listCols = useMemo<TableColumn<Feature>[]>(() => [
    { key: 'time', label: 'Time', width: 64, numeric: true, render: (f) => f.time },
    { key: 'area', label: 'Area', width: 96, render: (f) => <Badge color={AREA_COLOR[f.area]} variant="outline">{f.area}</Badge> },
    { key: 'title', label: 'Feature', render: (f) => <div className="tl-row-title"><b>{f.title}</b>{f.line && f.line !== f.title && <span className="dim">{f.line}</span>}</div> },
    { key: 'status', label: 'Status', width: 170, render: (f) => <Badge tone={STATUS_TONE[f.status]} dot>{f.status}</Badge> },
    { key: 'repo', label: 'Where', width: 180, render: (f) => <span className="mono faint">{f.repo}{f.commit ? ` ${f.commit.slice(0, 7)}` : ''}</span> },
    { key: 'parcel', label: 'Parcel', width: 96, render: (f) => f.slug ? <LinkButton href={PARCEL(f.slug)} external variant="pill" size="sm">Parcel</LinkButton> : <span className="faint">·</span> },
  ], []);
  const days = useMemo(() => {
    const m = new Map<string, Feature[]>();
    for (const f of [...order].reverse()) { const k = dayKey(f.ts); m.set(k, [...(m.get(k) ?? []), f]); }
    return [...m.entries()];
  }, [order]);

  return (
    <Page title="Feature timeline"
      line={<>Everything that landed, as light in four dimensions: time runs along, each area has its lane, what needs you comes forward, and W turns size into the picture. From How we got here{data && !data.csv ? ' (its timeline.csv is not there yet, so git fills in)' : ''} and the merges in {data?.repos.length ?? 'the'} repos. ozo only reads.</>}
      actions={<><LinkButton href="#/command" variant="pill" size="sm">Command Center</LinkButton><PillButton size="sm" onClick={() => void load()}>Refresh</PillButton></>}>
      {err && <EmptyState title="Could not read the timeline">{err} (is the dev server running with --dev?)</EmptyState>}
      {!data && !err && <EmptyState compact>Gathering the timeline…</EmptyState>}
      {data && !features.length && <EmptyState title="Nothing yet">No timeline.csv rows and no merges found.</EmptyState>}

      {data && features.length > 0 && <div className="tl" onKeyDown={onKey}>
        <GlassCard variant="panel" className="tl-bar">
          <div className="tl-bar-row">
            <Tabs id="tl-area" label="Area" value={area} onChange={(v) => setArea(v)}
              tabs={[{ value: 'all' as const, label: 'All', meta: order.length && area === 'all' ? order.length : features.filter((f) => statuses.has(f.status)).length },
                ...AREAS.map((a) => ({ value: a, label: <span className="tl-tab"><span className="tl-dot" style={{ background: AREA_COLOR[a] }} aria-hidden="true" />{a}</span>, meta: countArea(a), disabled: !features.some((f) => f.area === a) }))]} />
            <Segmented label="View" value={mode} onChange={pickMode} options={[{ value: 'space', label: '4D space' }, { value: 'list', label: 'List' }]} />
          </div>
          <div className="tl-bar-row">
            <div className="tl-status" role="group" aria-label="Status">
              {STATUSES.map((s) => (
                <Checkbox key={s} checked={statuses.has(s)}
                  onChange={(on) => setStatuses((cur) => { const n = new Set(cur); if (on) n.add(s); else n.delete(s); return n; })}
                  label={<span className="tl-tab">{s} <Badge tone={STATUS_TONE[s]} dot={s === 'waiting on you' && countStatus(s) > 0}>{countStatus(s)}</Badge></span>} />
              ))}
            </div>
            {mode === 'space' && <div className="tl-w">
              <Param variant="dial" label="W" min={0} max={359} step={1} defaultValue={0} unit="°" value={angle} onChange={setAngle} disabled={reduced} />
              {!reduced && <Toggle label="Turn on its own" checked={auto} onChange={setAuto} />}
            </div>}
          </div>
        </GlassCard>

        <TabPanel id="tl-area" value={area}>
          {mode === 'space' ? (
            <div className="tl-stage" tabIndex={0} role="group"
              aria-label="Feature timeline in 4D. Arrows move through features in time order, Enter opens one, Escape backs out. The list view has the same features as a table.">
              <Suspense fallback={<div className="tl-space" />}>
                <Space features={features} shown={shown} angle={angle} onAngle={setAngle} auto={auto && !reduced} reduced={reduced}
                  selected={selected} focused={focused} onSelect={setSelected} onFocus={setFocused} />
              </Suspense>
              <div className="tl-hint faint" aria-hidden="true">
                Scroll: time · <Keycap>⌥</Keycap> scroll: W · pinch: zoom · drag: pan · <Keycap>←</Keycap><Keycap>→</Keycap> step · <Keycap>Enter</Keycap> open · <Keycap>Esc</Keycap> back
                {angle > 45 && angle < 135 || angle > 225 && angle < 315 ? ' · W near 90°: up and down now show size, not area' : ''}
              </div>
              {sel && !foc && <div className="tl-selected"><GlassCard variant="bar" className="tl-selected-card">
                <span className="tl-dot" style={{ background: AREA_COLOR[sel.area] }} aria-hidden="true" />
                <b>{sel.title}</b><span className="faint mono">{fmtWhen(sel)}</span>
                <Badge tone={STATUS_TONE[sel.status]} dot>{sel.status}</Badge>
                <PillButton size="sm" onClick={() => setFocused(sel.id)}>Open <Keycap>Enter</Keycap></PillButton>
              </GlassCard></div>}
              {foc && <div className="tl-focus"><Detail f={foc} onClose={() => setFocused(null)} /></div>}
            </div>
          ) : (
            <div className="tl-list">
              {foc && <Detail f={foc} onClose={() => setFocused(null)} />}
              {!days.length && <EmptyState compact>No features match these filters.</EmptyState>}
              {days.map(([k, rows]) => (
                <section key={k} className="tl-day">
                  <h3>{dayLabel(k)} <span className="faint">{rows.length} feature{rows.length === 1 ? '' : 's'}</span>{k === dayKey(Date.now()) && <Badge color="var(--viviv-ecto)" variant="outline">today</Badge>}</h3>
                  <Table label={`Features on ${dayLabel(k)}, newest first`} columns={listCols} rows={rows} rowKey={(f) => f.id} stickyHeader={false}
                    selected={(f) => f.id === selected} onRowClick={(f) => { setSelected(f.id); setFocused(f.id); }} />
                </section>
              ))}
            </div>
          )}
        </TabPanel>
        <p className="visually-hidden" aria-live="polite">{sel ? `${sel.title}. ${fmtWhen(sel)}, ${sel.area}, ${sel.status}.${foc ? ' Open.' : ''}` : ''}</p>
        {waiting > 0 && <p className="faint tl-small">{waiting} waiting on you: they pulse softly in the space.</p>}
      </div>}
    </Page>
  );
}
