// The stream's autopilot (modules/broadcast/autopilot.ts), as one card on the Station dashboard, the Streams page and
// the starfield folof dashboard: who steers now ("Autopilot on, steering since 12:04" / "You're steering"), an off
// switch, "auto after N min", and what it may steer. Changing these settings is not a steering touch; turning it off
// while it steers hands control back at once. `base` is the ozo server (the folof dashboard may point at another one).
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Badge, GlassCard, PillButton, Stepper, Toggle } from 'maia-ui';
import type { AutopilotSettings, Steering } from '../../../../modules/broadcast/autopilot';
import { CHANGE_OFTEN_AUTOPILOT } from '../../../../modules/ozomatic/visualPilot';
import './autopilot.css';
import { CockpitSection } from '../streams/Section';

interface View { settings: AutopilotSettings; steering: Steering; now: number }
const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** The status line, from the server's view. Pure (tested). */
export function pilotLine(v: Pick<View, 'settings' | 'steering' | 'now'>, at: (t: number) => string = hm): { tone: 'live' | 'info' | 'neutral'; badge: string; line: string } {
  const s = v.steering;
  if (s.who === 'autopilot') return { tone: 'live', badge: `Autopilot on, steering since ${at(s.since)}`, line: 'Any touch on a steering control hands it straight back to you.' };
  const last = s.lastFrom ? `Last touch: ${s.lastFrom}, ${at(s.since)}.` : '';
  if (!v.settings.on || s.takesOverAt == null) return { tone: 'neutral', badge: "You're steering", line: `Autopilot is off. ${last}`.trim() };
  const mins = Math.max(0, Math.ceil((s.takesOverAt - v.now) / 60_000));
  return { tone: 'info', badge: "You're steering", line: `The autopilot takes over at ${at(s.takesOverAt)} (in ${mins} min) if nothing is touched. ${last}`.trim() };
}

/** `section`: drawn as the Streams cockpit's Autopilot section (open by default; its badge in the fold's line). */
export default function AutopilotCard({ base = '', section = false }: { base?: string; section?: boolean }) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { const r = await fetch(`${base}/api/broadcast/autopilot`); if (!r.ok) throw new Error(`${r.status}`); setV(await r.json()); setErr(''); }
    catch { setErr('The station is not answering (the autopilot lives on the dev server or a station).'); }
  }, [base]);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 5000); return () => clearInterval(t); }, [load]);
  const set = async (patch: Partial<AutopilotSettings>) => {
    setV((x) => (x ? { ...x, settings: { ...x.settings, ...patch } } : x));
    try { const r = await fetch(`${base}/api/broadcast/autopilot`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }); if (r.ok) setV(await r.json()); } catch { void load(); }
  };
  const changeOften = async () => {
    await set({ ...CHANGE_OFTEN_AUTOPILOT });
    try {
      const r = await fetch(`${base}/api/broadcast/autopilot/engage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (r.ok) setV(await r.json());
    } catch { void load(); }
  };
  if (!v) return <Shell section={section} meta={err ? 'not answering' : 'loading…'}>{!section && <h2>Autopilot</h2>}<p className="dim">{err || 'Loading…'}</p></Shell>;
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

/** The card, or (on the Streams cockpit) its folded section with the summary in the fold's line. */
function Shell({ section, meta, children }: { section: boolean; meta: string; children: ReactNode }) {
  return section
    ? <CockpitSection id="autopilot" title="Autopilot" meta={meta} defaultOpen><div className="ap-card ck-bare">{children}</div></CockpitSection>
    : <GlassCard variant="panel" className="ap-card">{children}</GlassCard>;
}
