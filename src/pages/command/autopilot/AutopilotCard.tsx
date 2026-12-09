// The stream's autopilot (modules/broadcast/autopilot.ts): Station dashboard card, folof dashboard, and Streams.
// On Streams, `bar` is a sticky sub-header rail under starfield's main nav — compact horizontal controls, expand down
// for stations / denser picks. Stream meta and page actions live in the rail (no tall page-head).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Badge, GlassCard, PillButton, SearchField, Stepper, Toggle, Tooltip } from 'maia-ui';
import type { AutopilotSettings, Steering } from '../../../../modules/broadcast/autopilot';
import { CHANGE_OFTEN_AUTOPILOT } from '../../../../modules/ozomatic/visualPilot';
import { STATIONS } from '../../../../modules/ozo-fm/stations';
import { filterByQuery } from '../streams/filterQuery';
import './autopilot.css';
import { CockpitSection } from '../streams/Section';

interface View { settings: AutopilotSettings; steering: Steering; tuned?: { id: string } | null; now: number }
const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const postJson = (path: string, body: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** The status line, from the server's view. Pure (tested). */
export function pilotLine(v: Pick<View, 'settings' | 'steering' | 'now'>, at: (t: number) => string = hm): { tone: 'live' | 'info' | 'neutral'; badge: string; line: string } {
  const s = v.steering;
  if (s.who === 'autopilot') return { tone: 'live', badge: `Steering since ${at(s.since)}`, line: 'Any touch on a steering control hands it straight back to you.' };
  const last = s.lastFrom ? `Last touch: ${s.lastFrom}, ${at(s.since)}.` : '';
  if (!v.settings.on || s.takesOverAt == null) return { tone: 'neutral', badge: "You're steering", line: `Autopilot is off. ${last}`.trim() };
  const mins = Math.max(0, Math.ceil((s.takesOverAt - v.now) / 60_000));
  return { tone: 'info', badge: "You're steering", line: `Takes over at ${at(s.takesOverAt)} (in ${mins} min) if nothing is touched. ${last}`.trim() };
}

/** `section`: Streams cockpit folded section. `bar`: sticky Streams sub-header rail under the main starfield nav. */
export default function AutopilotCard({
  base = '', section = false, bar = false, onAir = false, meta, actions,
}: {
  base?: string; section?: boolean; bar?: boolean;
  /** A virtual stream is mode=live — red glow on the rail (not the cyan autopilot `--live` tone). */
  onAir?: boolean;
  /** Compact stream status for the rail (replaces the old Streams page-head). */
  meta?: string;
  actions?: ReactNode;
}) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const stations = useMemo(() => filterByQuery(STATIONS, q, (x) => `${x.title} ${x.id} ${x.line} ${x.kind}`), [q]);
  const load = useCallback(async () => {
    try { const r = await fetch(`${base}/api/broadcast/autopilot`); if (!r.ok) throw new Error(`${r.status}`); setV(await r.json()); setErr(''); }
    catch { setErr('The station is not answering (the autopilot lives on the dev server or a station).'); }
  }, [base]);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 4000); return () => clearInterval(t); }, [load]);
  const set = async (patch: Partial<AutopilotSettings>) => {
    setV((x) => (x ? { ...x, settings: { ...x.settings, ...patch } } : x));
    try { const r = await postJson(`${base}/api/broadcast/autopilot`, patch); if (r.ok) setV(await r.json()); } catch { void load(); }
  };
  const changeOften = async () => {
    await set({ ...CHANGE_OFTEN_AUTOPILOT });
    try {
      const r = await postJson(`${base}/api/broadcast/autopilot/engage`, {});
      if (r.ok) setV(await r.json());
    } catch { void load(); }
  };
  const take = async (who: 'you' | 'autopilot') => {
    try {
      if (who === 'autopilot') {
        if (v && !v.settings.on) await postJson(`${base}/api/broadcast/autopilot`, { on: true });
        await postJson(`${base}/api/broadcast/autopilot/engage`, {});
      } else {
        await postJson(`${base}/api/broadcast/autopilot/touch`, { from: 'starfield' });
      }
      await load();
    } catch { void load(); }
  };
  const tune = async (id: string | null) => {
    try {
      const r = await postJson(`${base}/api/broadcast/station`, { id });
      if (r.ok) setV(await r.json());
    } catch { void load(); }
  };

  if (bar) {
    const l = v ? pilotLine(v) : { tone: 'neutral' as const, badge: err ? 'not answering' : 'loading…', line: err || 'Loading…' };
    const auto = v?.steering.who === 'autopilot';
    const s = v?.settings;
    const tuned = v?.tuned?.id ?? null;
    const badgeTone = onAir ? 'error' as const : l.tone;
    const badgeText = onAir
      ? (l.badge.startsWith('Steering since') ? l.badge.replace('Steering since', 'On air since') : `On air · ${l.badge}`)
      : l.badge;
    return (
      <div className="ap-rail" id="cockpit-autopilot" data-section="autopilot" data-open={open || undefined} data-steering={auto || undefined} data-on-air={onAir || undefined}>
        <div className="ap-rail-row" role="toolbar" aria-label="Streams autopilot">
          <span className="ap-rail-brand">Streams</span>
          {meta && <span className="dim ap-rail-meta" title={meta}>{meta}</span>}
          <Badge tone={badgeTone} dot={onAir || auto}>{badgeText}</Badge>
          <div className="ap-rail-switch" role="radiogroup" aria-label="Who steers the stream">
            <Tooltip content="You steer — autopilot steps back">
              <button type="button" role="radio" aria-checked={!auto} className="ap-rail-opt" onClick={() => void take('you')}>You</button>
            </Tooltip>
            <Tooltip content="Hand steering to autopilot now">
              <button type="button" role="radio" aria-checked={auto} className="ap-rail-opt" onClick={() => void take('autopilot')}>Auto</button>
            </Tooltip>
          </div>
          {s && (
            <>
              <Tooltip content="Master switch: may take over after quiet time">
                <span className="ap-rail-toggle"><Toggle label="On" checked={s.on} onChange={(on) => void set({ on })} /></span>
              </Tooltip>
              <Tooltip content="Quiet time before autopilot takes over">
                <span className="ap-rail-step">
                  <Stepper label="After" hideLabel unit="min" value={s.afterMin} min={0.5} max={60} step={0.5} onChange={(afterMin) => void set({ afterMin })} disabled={!s.on} />
                </span>
              </Tooltip>
            </>
          )}
          <Tooltip content="Turn every option on, engage now, move about every 2 sections">
            <PillButton size="sm" onClick={() => void changeOften()}>Change often</PillButton>
          </Tooltip>
          <label className="ap-rail-find">
            <SearchField
              label="Station"
              placeholder={tuned ? `On air: ${STATIONS.find((x) => x.id === tuned)?.title ?? tuned}` : 'Find a station…'}
              value={q}
              onChange={(next) => { setQ(next); if (next.trim()) setOpen(true); }}
            />
          </label>
          {actions && <span className="ap-rail-actions">{actions}</span>}
          <Tooltip content={open ? 'Hide stations and options' : 'Stations and denser autopilot options'}>
            <button type="button" className="ap-rail-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? 'Less' : 'More'}
            </button>
          </Tooltip>
        </div>
        {open && (
          <div className="ap-rail-panel">
            <p className="dim ap-rail-line">{l.line}</p>
            {s && (
              <div className="ap-rail-toggles">
                <Toggle label="Genre blend" description="Blend within its genres, half as quick" checked={s.blend} onChange={(blend) => void set({ blend })} />
                <Toggle label="folof drift" description="Drift looks with the music" checked={s.folof} onChange={(folof) => void set({ folof })} />
                <Toggle label="Stations" description="Move to a neighbouring station" checked={s.stations} onChange={(stationsOn) => void set({ stations: stationsOn })} />
                <Toggle label="Scenes" description="Let a pinned look meld on" checked={s.scenes} onChange={(scenes) => void set({ scenes })} />
              </div>
            )}
            <div className="ap-rail-stations" role="list" aria-label="ozo fm stations">
              <button type="button" role="listitem" className="ap-rail-station" data-on={!tuned ? '' : undefined} onClick={() => void tune(null)}>Own mix</button>
              {stations.slice(0, 24).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  role="listitem"
                  className="ap-rail-station"
                  data-on={tuned === st.id ? '' : undefined}
                  title={st.line}
                  onClick={() => void tune(st.id)}
                >
                  {st.title}
                </button>
              ))}
              {q.trim() && stations.length === 0 && <p className="dim">No station matches “{q.trim()}”.</p>}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (!v) {
    return (
      <Shell section={section} meta={err ? 'not answering' : 'loading…'}>
        {!section && <h2>Autopilot</h2>}
        <p className="dim">{err || 'Loading…'}</p>
      </Shell>
    );
  }
  const l = pilotLine(v), s = v.settings;
  return (
    <Shell section={section} meta={l.badge}>
      {section ? null : <div className="ap-head"><h2>Autopilot</h2><Badge tone={l.tone} dot={v.steering.who === 'autopilot'}>{l.badge}</Badge></div>}
      <p className="dim">{l.line}</p>
      <div className="ap-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.4rem' }}>
        <PillButton size="sm" onClick={() => void changeOften()}>Change often</PillButton>
      </div>
      <Toggle label="Autopilot" description="Steers the stream when nothing has been touched for a while" checked={s.on} onChange={(on) => void set({ on })} />
      <Stepper label="Auto after" unit="min" value={s.afterMin} min={0.5} max={60} step={0.5} onChange={(afterMin) => void set({ afterMin })} disabled={!s.on} />
      <Toggle label="Genre blend" description="Plays the blend, within its genres, half as quick" checked={s.blend} onChange={(blend) => void set({ blend })} />
      <Toggle label="folof drift" description="Drifts on the music's sections, holding longer when it is quiet" checked={s.folof} onChange={(folof) => void set({ folof })} />
      <Toggle label="ozo fm stations" description="While the stream plays a station, moves to a neighbouring one every few sections" checked={s.stations} onChange={(stations) => void set({ stations })} />
      <Toggle label="Scenes" description="Lets a pinned look go, so the looks meld on by themselves" checked={s.scenes} onChange={(scenes) => void set({ scenes })} />
      <p className="dim ap-small">Change often turns everything on, engages now, and moves about every 2 sections. Overlays stay as you set them.</p>
    </Shell>
  );
}

function Shell({ section, meta, children }: { section: boolean; meta: string; children: ReactNode }) {
  return section
    ? <CockpitSection id="autopilot" title="Autopilot" meta={meta} defaultOpen><div className="ap-card ck-bare">{children}</div></CockpitSection>
    : <GlassCard variant="panel" className="ap-card">{children}</GlassCard>;
}
