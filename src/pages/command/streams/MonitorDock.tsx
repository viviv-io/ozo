// The stream monitor docked on the Streams page (8 Dec 2026, the owner: "so when I scroll I can still see it,
// collapsible if I want, as well as the breakout url to monitor in live time"). A small panel fixed to the corner of
// the window, so it stays in view while the page scrolls: each running stream's newest picture (refreshed every
// second), its state, bitrate and audio level. Collapse folds it to one line (remembered on this machine); Pop out
// opens the same monitor in a window of its own (#/command/streams/monitor). It shows once the stream's own big
// picture has scrolled out of view. Read only.
import { useEffect, useState } from 'react';
import { Badge } from 'maia-ui';
import { openMonitorWindow } from './CockpitControls';
import { BackupListenControls } from './BackupListenControls';
import { capInfo, stateTone, type Row } from './model';

const KEY = 'ozo.streams.monitorDock:open';
const BADGE: Record<string, 'live' | 'ours' | 'warn' | 'error' | 'neutral'> = { live: 'live', ok: 'ours', warn: 'warn', error: 'error', neutral: 'neutral' };
const readOpen = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };
/** Where it sits: floating in the corner, or pinned as a slim strip across the top (8 Dec 2026, the owner: "allow the
 *  floating panel to be a sticky header panel too"). Remembered on this machine. */
const AT_KEY = 'ozo.streams.monitorDock:at';
const readAt = (): 'corner' | 'top' => { try { return localStorage.getItem(AT_KEY) === 'top' ? 'top' : 'corner'; } catch { return 'corner'; } };

export function MonitorDock({ rows, force = false }: { rows: Row[]; /** When Streams is folded, show even if thumbs would still "intersect". */ force?: boolean }) {
  const [open, setOpen] = useState(readOpen);
  const [at, setAt] = useState(readAt);
  const flip = () => setAt((a) => { const n = a === 'top' ? 'corner' : 'top'; try { localStorage.setItem(AT_KEY, n); } catch { /* private mode */ } return n; });
  const [tick, setTick] = useState(0);
  const running = rows.filter((r) => r.status);
  useEffect(() => { if (!open || !running.length) return; const t = setInterval(() => setTick((n) => n + 1), 1000); return () => clearInterval(t); }, [open, running.length]);
  // Shown only while no stream's own picture is in view: on top of the page the big picture is right there.
  // `force` (Fold streams) keeps the dock up so the owner can still watch while Mixer has the room.
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (force) { setAway(true); return; }
    if (typeof IntersectionObserver === 'undefined') { setAway(true); return; }
    const seen = new Set<Element>();
    const io = new IntersectionObserver((es) => { for (const e of es) { if (e.isIntersecting) seen.add(e.target); else seen.delete(e.target); } setAway(seen.size === 0); });
    const watch = () => { io.disconnect(); seen.clear(); const els = document.querySelectorAll('.st-thumb'); els.forEach((el) => io.observe(el)); if (!els.length) setAway(true); };
    watch();
    const t = setInterval(watch, 5000); // cards come and go as streams start and stop
    return () => { clearInterval(t); io.disconnect(); };
  }, [force]);
  const toggle = () => setOpen((o) => { try { localStorage.setItem(KEY, o ? '0' : '1'); } catch { /* private mode */ } return !o; });
  if (!running.length || !away) return null;
  const onAir = running.some((r) => r.status!.mode === 'live');
  const line = running.map((r) => `${r.spec.id} ${r.status!.mode === 'live' ? 'LIVE' : 'test'}`).join(' · ');
  return (
    <aside className="mon-dock" data-open={open || undefined} data-at={at} data-live={onAir || undefined} aria-label="Stream monitor">
      <div className="mon-dock-head">
        <button type="button" className="mon-dock-toggle" onClick={toggle} aria-expanded={open} title={onAir ? (open ? 'On air — fold the monitor' : 'On air — show the monitor') : open ? 'Fold the monitor' : 'Show the monitor'}>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> Monitor <span className="dim">{line}</span>
        </button>
        <button type="button" className="mon-dock-pop" onClick={flip} aria-pressed={at === 'top'} title={at === 'top' ? 'Float it in the corner again' : 'Pin it as a strip across the top'}>{at === 'top' ? 'Float' : 'Pin to top'}</button>
        <button type="button" className="mon-dock-pop" onClick={() => openMonitorWindow('live')} title="Live performance monitor">Live ↗</button>
        <button type="button" className="mon-dock-pop" onClick={() => openMonitorWindow('platforms')} title="Platforms monitor">Platforms ↗</button>
        <BackupListenControls compact />
      </div>
      {open && running.map((r) => {
        const st = r.status!, cap = capInfo(st);
        return (
          <div key={r.spec.id} className="mon-dock-row">
            <div className="mon-pic">
              {st.thumbAt ? <img src={`/api/streams/${r.spec.id}/thumb?t=${tick}`} alt={`${r.spec.id}: the stream's picture a moment ago`} width={320} height={180} /> : <span className="dim">No picture yet</span>}
            </div>
            <div className="mon-dock-stats">
              <b>{r.spec.id}</b>
              <Badge tone={BADGE[stateTone(st)]} dot>{`${st.mode === 'live' ? 'LIVE · ' : 'test · '}${st.state}`}</Badge>
              <span data-tone={cap.tone}>{cap.value}</span>
              <span>{st.audioDb === null ? 'no audio yet' : `${Math.round(st.audioDb)} dB`}</span>
            </div>
          </div>
        );
      })}
    </aside>
  );
}
