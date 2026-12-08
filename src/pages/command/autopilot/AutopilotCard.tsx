// The stream's autopilot (modules/broadcast/autopilot.ts), as one card on the Station dashboard, the Streams page and
// the starfield folof dashboard: who steers now ("Autopilot on, steering since 12:04" / "You're steering"), an off
// switch, "auto after N min", and what it may steer. Changing these settings is not a steering touch; turning it off
// while it steers hands control back at once. `base` is the ozo server (the folof dashboard may point at another one).
import { useCallback, useEffect, useState } from 'react';
import { Badge, GlassCard, Stepper, Toggle } from 'maia-ui';
import type { AutopilotSettings, Steering } from '../../../../modules/broadcast/autopilot';
import './autopilot.css';
import { STEER_HEADERS } from '../../../api';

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

export default function AutopilotCard({ base = '' }: { base?: string }) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { const r = await fetch(`${base}/api/broadcast/autopilot`); if (!r.ok) throw new Error(`${r.status}`); setV(await r.json()); setErr(''); }
    catch { setErr('The station is not answering (the autopilot lives on the dev server or a station).'); }
  }, [base]);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 5000); return () => clearInterval(t); }, [load]);
  const set = async (patch: Partial<AutopilotSettings>) => {
    setV((x) => (x ? { ...x, settings: { ...x.settings, ...patch } } : x));
    try { const r = await fetch(`${base}/api/broadcast/autopilot`, { method: 'POST', headers: { 'content-type': 'application/json', ...(base ? {} : STEER_HEADERS) }, body: JSON.stringify(patch) }); if (r.ok) setV(await r.json()); } catch { void load(); }
  };
  if (!v) return <GlassCard variant="panel" className="ap-card"><h2>Autopilot</h2><p className="dim">{err || 'Loading…'}</p></GlassCard>;
  const l = pilotLine(v), s = v.settings;
  return (
    <GlassCard variant="panel" className="ap-card">
      <div className="ap-head"><h2>Autopilot</h2><Badge tone={l.tone} dot={v.steering.who === 'autopilot'}>{l.badge}</Badge></div>
      <p className="dim">{l.line}</p>
      <Toggle label="Autopilot" description="Steers the stream when nothing has been touched for a while" checked={s.on} onChange={(on) => void set({ on })} />
      <Stepper label="Auto after" unit="min" value={s.afterMin} min={0.5} max={60} step={0.5} onChange={(afterMin) => void set({ afterMin })} disabled={!s.on} />
      <Toggle label="Genre blend" description="Plays the blend, within its genres, half as quick" checked={s.blend} onChange={(blend) => void set({ blend })} />
      <Toggle label="folof drift" description="Drifts on the music's sections, holding longer when it is quiet" checked={s.folof} onChange={(folof) => void set({ folof })} />
      <Toggle label="ozo fm stations" description="While the stream plays a station, moves to a neighbouring one every few sections" checked={s.stations} onChange={(stations) => void set({ stations })} />
      <Toggle label="Scenes" description="Lets a pinned look go, so the looks meld on by themselves" checked={s.scenes} onChange={(scenes) => void set({ scenes })} />
      <p className="dim ap-small">Overlays stay as you set them: they switch at once, and the autopilot never cuts.</p>
    </GlassCard>
  );
}
