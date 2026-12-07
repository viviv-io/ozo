// The Command center's "Web stuff" rail (dev build only): the tabs docked in starfield's floating browser, from the same
// saved list (~/.config/ozo/web-rail.json through /api/web-rail, modules/web-rail), so docking in one shows in the other.
// Fold groups (Sites, Cloudflare, Docs, Other), rows that drag or move with Alt+ArrowUp/Down (maia-ui ReorderList),
// a pin to undock, a field to dock a link, and an icons-only view. Inside the starfield Mac app a link opens in the
// floating browser; anywhere else in a new browser tab. The list is read again every few seconds and on focus.
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { DockSideIcon, FoldGroup, GlassCard, IconButton, PillButton, PinButton, ReorderList, Select, TextField } from 'maia-ui';
import { get } from '../../../api';
import { GROUPS, grouped, type Change, type RailItem, type RailStore } from '../../../../modules/web-rail/model';
import './webrail.css';

type Handler = { postMessage(m: unknown): void };
const app = (): Handler | undefined => (globalThis as { webkit?: { messageHandlers?: { starfieldSky?: Handler } } }).webkit?.messageHandlers?.starfieldSky;

async function change(c: Change): Promise<RailStore> {
  const r = await fetch('/api/web-rail', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Web-Rail': '1' }, body: JSON.stringify(c) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${r.status}`);
  app()?.postMessage({ type: 'rail' });   // the Mac app reads the list again at once
  return j as RailStore;
}

const host = (u: string) => { try { const x = new URL(u); return x.host.replace(/^www\./, ''); } catch { return u; } };
const icon = (u: string) => { try { return `${new URL(u).origin}/favicon.ico`; } catch { return ''; } };
const ICONS_KEY = 'ozo.webrail.icons';

function Row({ it, icons, onUndock }: { it: RailItem; icons: boolean; onUndock: () => void }) {
  const [broken, setBroken] = useState(false);
  const open = (e: MouseEvent<HTMLAnchorElement>) => {
    const h = app();
    if (!h) return;   // a plain browser: the link opens a new tab by itself
    e.preventDefault();
    h.postMessage({ type: 'float', url: it.url });
  };
  return (
    <div className="pin-host wr-row" data-icons={icons || undefined}>
      <a className="wr-link" href={it.url} target="_blank" rel="noopener noreferrer" onClick={open} title={`${it.title} (${it.url})`}>
        {broken ? <span className="wr-icon wr-icon-none" aria-hidden="true">{it.title.slice(0, 1).toUpperCase()}</span>
          : <img className="wr-icon" src={icon(it.url)} alt="" width={16} height={16} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />}
        {!icons && <span className="wr-text"><span className="wr-title">{it.title}</span><span className="wr-host dim">{host(it.url)}</span></span>}
        {icons && <span className="visually-hidden">{it.title}</span>}
      </a>
      {!icons && <PinButton label={it.title} pinned onPin={onUndock} />}
    </div>
  );
}

export default function WebRailCard() {
  const [s, setS] = useState<RailStore | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [icons, setIcons] = useState(() => { try { return localStorage.getItem(ICONS_KEY) === '1'; } catch { return false; } });
  const [url, setUrl] = useState('');
  const [group, setGroup] = useState<string>('auto');
  const load = useCallback(() => { get<RailStore>('/api/web-rail').then((r) => { setS(r); setErr(null); }).catch((e) => setErr(String(e.message ?? e))); }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 4000);
    window.addEventListener('focus', load);
    return () => { clearInterval(t); window.removeEventListener('focus', load); };
  }, [load]);
  const run = (c: Change) => change(c).then((r) => { setS(r); setErr(null); }).catch((e) => setErr(String(e.message ?? e)));
  const toggleIcons = () => { const v = !icons; setIcons(v); try { localStorage.setItem(ICONS_KEY, v ? '1' : '0'); } catch { /* private mode */ } };
  const dock = () => {
    const u = url.trim();
    if (!u) return;
    run({ op: 'dock', url: /^https?:\/\//.test(u) ? u : `https://${u}`, ...(group === 'auto' ? {} : { group }) }).then(() => setUrl(''));
  };
  const groups = s ? grouped(s) : [];
  const count = s?.items.length ?? 0;
  const byId = new Map((s?.items ?? []).map((i) => [i.id, i]));
  return (
    <GlassCard variant="panel" className="wr-card">
      <div className="wr-head">
        <div>
          <b>Web stuff</b>
          <p className="dim wr-line">
            {err ? `Could not read the docked tabs: ${err}` : !s ? 'Reading…'
              : count ? <>{count} docked tab{count === 1 ? '' : 's'}, shared with starfield's floating browser (⌥⌘B).</>
              : <>Nothing docked yet. Dock a tab in starfield's floating browser (⌥⌘B), or add a link here.</>}
          </p>
        </div>
        <IconButton size="sm" aria-label={icons ? 'Show titles' : 'Icons only'} pressed={icons} onClick={toggleIcons} title={icons ? 'Show titles' : 'Icons only'}><DockSideIcon size={14} /></IconButton>
      </div>
      <nav className="wr-rail" aria-label="Docked tabs" data-icons={icons || undefined}>
        {groups.map((g) => (
          <FoldGroup key={g.group} title={g.group} bare={icons} open={!s!.folded.includes(g.group)} onOpen={() => run({ op: 'fold', group: g.group })} meta={g.items.length}>
            <ReorderList label={g.group} ids={g.items.map((i) => i.id)} nameOf={(id) => byId.get(id)?.title ?? id}
              onReorder={(ids) => run({ op: 'reorder', group: g.group, ids })}
              render={(id) => { const it = byId.get(id); return it ? <Row it={it} icons={icons} onUndock={() => run({ op: 'undock', id })} /> : null; }} />
          </FoldGroup>
        ))}
      </nav>
      {!icons && (
        <form className="wr-add" onSubmit={(e) => { e.preventDefault(); dock(); }}>
          <TextField label="Dock a link" value={url} onChange={setUrl} placeholder="https://…" labelStyle="control" />
          <Select label="Group" value={group} onChange={setGroup} options={[{ value: 'auto', label: 'Guess' }, ...GROUPS.map((g) => ({ value: g, label: g }))]} layout="stack" />
          <PillButton type="submit" size="sm" disabled={!url.trim()}>Dock</PillButton>
        </form>
      )}
    </GlassCard>
  );
}
