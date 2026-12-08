// The Agents place, Live view: the Roster Board (design pass starfield-agents, variant A, picked 7 Dec 2026). A band of
// status chips filters one card per machine (pc, mini) and a Needs You card; every card shows three rows and folds the
// rest under "Show the Rest", so the page never becomes one long list. Cards carry maia-ui's HoloFoil behind the
// Experimental switch (the same one as the Command Center's). Glyph buttons are small to see and 36 px to hit.
// The slot under the board is held for the Agent Feed. Controls are maia-ui's.
import { useState, type ReactNode } from 'react';
import { Badge, Collapsible, GlyphMark, HoloFoil, IconButton, ProgressRing, type GlyphPart, timeAgo, shortAge } from 'maia-ui';
import { STATUS_TONE, type AgentRow, type Issue, type Machine, type Overview } from './api';
import { BANDS, bandCounts, bandOf, byHost, filterBand, fold, hostId, type Band } from './rosterLogic';
import { useHoloFoil } from '../board/holoPref';

const P = (el: GlyphPart['el'], a: GlyphPart['a']): GlyphPart => ({ el, a });
const CHIP: GlyphPart[] = [P('rect', { x: 12, y: 12, width: 24, height: 24, rx: 5 }), P('path', { d: 'M20 6 V12 M28 6 V12 M20 36 V42 M28 36 V42 M6 20 H12 M6 28 H12 M36 20 H42 M36 28 H42' })];
const USER: GlyphPart[] = [P('circle', { cx: 24, cy: 18, r: 8 }), P('path', { d: 'M9 41 C9 30 39 30 39 41' })];
const SPARK: GlyphPart[] = [P('path', { d: 'M24 8 L28 20 L40 24 L28 28 L24 40 L20 28 L8 24 L20 20 Z' })];
const g = (parts: GlyphPart[], size = 16, tint = 'currentColor') => <GlyphMark parts={parts} size={size} tint={tint} look="line" />;
const HOST_TITLE: Record<string, string> = { pc: 'Windows PC', mini: 'Mac Mini', any: 'Any Machine' };

function Step({ r }: { r: AgentRow }) {
  if (r.step === null || !r.steps) return <span className="faint ro-step">—</span>;
  return <span className="ro-step"><ProgressRing label={`#${r.number} step`} value={r.step / r.steps} size={16} glow={false} effects={false} display="" /><span className="mono">{r.step}/{r.steps}</span></span>;
}
function Row({ r }: { r: AgentRow }) {
  const b = bandOf(r);
  return (
    <li className="ro-row" data-band={b}>
      <Badge tone={b === 'stale' ? 'warn' : b === 'done' ? 'neutral' : STATUS_TONE[r.status ?? 'working']} dot>{b}</Badge>
      <span className="ro-main">
        <a className="bt-num mono" href={r.url} target="_blank" rel="noreferrer">#{r.number}</a> <b>{r.title}</b>
        <span className="ro-line faint">{r.line ?? 'claimed, no status line yet'} · {r.kind}{r.model ? ` (${r.model})` : ''}{r.subs.length ? ` · ${r.subs.length} sub-session${r.subs.length === 1 ? '' : 's'}` : ''}</span>
      </span>
      <Step r={r} />
      <span className="ro-age faint" title={r.at}>{shortAge(r.ageMin * 60_000)}{r.source === 'heartbeat' ? ' · live' : ''}</span>
    </li>
  );
}
/** Three rows, then the rest folded. */
function Rows<T>({ items, row }: { items: readonly T[]; row: (x: T) => ReactNode }) {
  const { head, rest } = fold(items);
  return (
    <>
      <ul className="ro-list">{head.map(row)}</ul>
      {rest.length > 0 && <Collapsible title="Show the Rest" meta={<span className="faint">{rest.length} more</span>}><ul className="ro-list">{rest.map(row)}</ul></Collapsible>}
    </>
  );
}
function Card({ title, glyph, aside, foil, children, label }: { title: string; glyph: ReactNode; aside?: ReactNode; foil: boolean; children: ReactNode; label?: string }) {
  return (
    <HoloFoil as="section" enabled={foil} strength={0.4} tilt={4} className="ro-card" aria-label={label ?? title}>
      <header className="ro-head"><span className="ro-glyph" aria-hidden>{glyph}</span><b>{title}</b>{aside}</header>
      {children}
    </HoloFoil>
  );
}

function HostCard({ host, rows, m, foil }: { host: string; rows: AgentRow[]; m?: Machine; foil: boolean }) {
  return (
    <Card title={HOST_TITLE[host] ?? host} glyph={g(CHIP, 16, 'var(--accent, currentColor)')} foil={foil} label={`${HOST_TITLE[host] ?? host}, ${rows.length} jobs`}
      aside={m?.quietHours != null ? <Badge tone="warn" dot>quiet {m.quietHours} h</Badge> : <span className="faint ro-count">{rows.length}</span>}>
      {rows.length ? <Rows items={rows} row={(r) => <Row key={r.number} r={r} />} /> : <p className="faint si-small">Nothing here with this status.</p>}
    </Card>
  );
}
function NeedsYou({ waiting, foil, now }: { waiting: Issue[]; foil: boolean; now: number }) {
  return (
    <Card title="Needs You" glyph={g(USER, 16, 'var(--warn, currentColor)')} foil={foil} aside={<Badge tone={waiting.length ? 'warn' : 'neutral'} dot>{waiting.length}</Badge>}>
      {waiting.length ? <Rows items={waiting} row={(i) => (
        <li key={i.number} className="ro-row ro-need">
          <span className="ro-main"><a className="bt-num mono" href={i.url} target="_blank" rel="noreferrer">#{i.number}</a> <b>{i.title}</b>{i.question && <span className="ro-line faint">{i.question}</span>}</span>
          <span className="ro-age faint">{timeAgo(i.lastComment?.at ?? i.lastActivity, now)}</span>
        </li>
      )} /> : <p className="faint si-small">Nothing in baton is waiting on you.</p>}
    </Card>
  );
}

export function Roster({ v, now }: { v: Overview; now: number }) {
  const [band, setBand] = useState<Band>('all');
  const [foil, setFoil] = useHoloFoil();
  const rows = v.agents ?? [];
  const counts = bandCounts(rows);
  const shown = filterBand(rows, band);
  const hosts = byHost(band === 'all' ? rows : shown);
  const machine = (h: string) => v.machines.find((x) => x.host === h);
  return (
    <div className="ro-wrap">
      <div className="ro-bar">
        <div className="ro-band" role="group" aria-label="Filter by status">
          {BANDS.map((b) => <button key={b.id} type="button" className="ro-chip" aria-pressed={band === b.id} data-on={band === b.id ? '' : undefined} onClick={() => setBand(b.id)}>{b.label} <b>{counts[b.id]}</b></button>)}
        </div>
        <span className="ro-tools">
          <IconButton size="sm" className="ro-gbtn" aria-label="Experimental: holo foil on the cards" title="Experimental: holo foil on the cards" pressed={foil} onClick={() => setFoil(!foil)}>{g(SPARK, 15)}</IconButton>
        </span>
      </div>
      <div className="ro-board">
        {hosts.map((h) => <HostCard key={h.host} host={h.host} rows={h.rows} m={machine(h.host)} foil={foil} />)}
        {hosts.length === 0 && <Card title="No Agents" glyph={g(CHIP)} foil={foil}><p className="faint si-small">{rows.length ? 'No agent has this status.' : 'No agent holds a job right now. Claimed jobs show here with their latest status line; quiet for 2 hours means stale.'}</p></Card>}
        <NeedsYou waiting={v.waiting} foil={foil} now={now} />
      </div>
      <div className="ro-feed-slot" data-slot="agent-feed" aria-hidden="true" />
    </div>
  );
}
export { hostId };
