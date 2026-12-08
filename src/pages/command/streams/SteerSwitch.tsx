// Who plays the visuals on the stream: you or the autopilot, one switch (8 Dec 2026, the owner: "make it really easy for
// me to turn the autopilot controls back and take over the stream again ... its either me or autopilot, if I dont
// interact for a while we should auto enable autopilot after like 5 minutes of inactivity"). You takes the stream now
// (a touch: the autopilot steps back); Autopilot hands it over now (engage). While you steer, a countdown says when
// the autopilot takes over if nothing is touched (its "Auto after", 5 minutes by default). Reads
// /api/broadcast/autopilot every 2 s.
import { useCallback, useEffect, useRef, useState } from 'react';
import { readSound, type StreamSound } from '../../../../modules/broadcast/sound';
import { toast } from '../../../api';

interface View { settings: { on: boolean; afterMin: number }; steering: { who: 'you' | 'autopilot'; since: number; takesOverAt: number | null; lastFrom: string | null }; now: number }
const BASE = '/api/broadcast/autopilot';
const post = (path: string, body: unknown = {}) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// your mix, kept while the autopilot steers (the owner: "save what I had for when I come back if auto pilot mode took
// over"): saved as the autopilot takes over, put back when you take over with You
const MINE = 'ozo.streams.myMix';

export function SteerSwitch({ sound, replace }: { sound?: StreamSound; replace?: (s: StreamSound) => Promise<boolean> }) {
  const snd = useRef(sound); snd.current = sound;
  const was = useRef<string | null>(null);
  const [v, setV] = useState<View | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [skew, setSkew] = useState(0);
  const load = useCallback(async () => { try { const r = await fetch(BASE); if (r.ok) { const x = await r.json() as View; setV(x); setSkew(Date.now() - x.now); } } catch { /* the station is away */ } }, []);
  useEffect(() => { void load(); const a = setInterval(() => void load(), 2000), b = setInterval(() => setClock(Date.now()), 1000); return () => { clearInterval(a); clearInterval(b); }; }, [load]);
  useEffect(() => {
    const who = v?.steering.who ?? null;
    if (who === 'autopilot' && was.current === 'you' && snd.current) { try { localStorage.setItem(MINE, JSON.stringify(snd.current)); } catch { /* private mode */ } }
    was.current = who;
  }, [v?.steering.who]);
  if (!v) return <div className="steer" aria-busy="true"><span className="dim">Who plays the visuals…</span></div>;
  const auto = v.steering.who === 'autopilot';
  const take = async (who: 'you' | 'autopilot') => {
    if ((who === 'autopilot') === auto) return;
    try {
      if (who === 'autopilot') { if (!v.settings.on) await post(BASE, { on: true }); await post(`${BASE}/engage`); }
      else {
        await post(`${BASE}/touch`, { from: 'starfield' });
        let mine: StreamSound | null = null; try { const raw = localStorage.getItem(MINE); mine = raw ? readSound(JSON.parse(raw)) : null; } catch { /* none */ }
        if (mine && replace && await replace(mine)) { toast('Your mix is back'); try { localStorage.removeItem(MINE); } catch { /* private mode */ } }
      }
      await load();
    } catch { toast('The station is not answering', 'error'); }
  };
  const left = v.steering.takesOverAt != null ? v.steering.takesOverAt - (clock - skew) : null;
  const line = auto ? 'Autopilot plays the visuals. Take over, or touch any visual control, and they are yours.'
    : !v.settings.on ? 'You play the visuals. Autopilot is off.'
    : left != null ? `You play the visuals. Autopilot takes over in ${mmss(left)} if you leave them.` : 'You play the visuals.';
  return (
    <div className="steer" data-who={v.steering.who}>
      <div className="steer-switch" role="radiogroup" aria-label="Who plays the visuals on the stream">
        <button type="button" role="radio" aria-checked={!auto} className="steer-opt" onClick={() => void take('you')}>You</button>
        <button type="button" role="radio" aria-checked={auto} className="steer-opt" onClick={() => void take('autopilot')}>Autopilot</button>
      </div>
      <p className="steer-line" aria-live="polite">{line}</p>
    </div>
  );
}
