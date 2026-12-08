// The genre blend panel (Streams page and Broadcast dashboard): which genres the station drifts through, their
// weights, how long a genre may hold, how restless and how smooth the drift is, and how much chat may lean it.
// Every change applies to the running pages within a second (they read /api/broadcast/blend): no restart.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Checkbox, GlassCard, Meter, PillButton, Segmented, Slider, Toggle } from 'maia-ui';
import { get, steer, toast } from '../../../api';
import { GENRES_ON_AIR } from '../../../../modules/broadcast/chat/owner';
import { activeWeights, barsText, genreName, morphScale, type BlendEngine, type BlendSettings, type BlendView } from '../../../../modules/broadcast/blend';
import { FM_FAMILIES, fmGenre } from '../../../../modules/broadcast/fmGenres';
import './blend.css';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const GENRES = GENRES_ON_AIR;
const ENGINES: { value: BlendEngine; label: string }[] = [{ value: 'fm', label: `fm genres (${FM_FAMILIES.reduce((a, f) => a + f.ids.length, 0)})` }, { value: 'generate', label: `Generate (${GENRES_ON_AIR.length})` }];
type Patch = Partial<Omit<BlendSettings, 'weights' | 'fmWeights'>> & { weights?: Record<string, number>; fmWeights?: Record<string, number> };

export default function BlendPanel() {
  const [v, setV] = useState<BlendView | null>(null);
  const [draft, setDraft] = useState<BlendSettings | null>(null);
  const pending = useRef<{ patch: Patch; timer: ReturnType<typeof setTimeout> | null }>({ patch: {}, timer: null });
  const load = useCallback(async () => {
    try { const x = await get<BlendView>('/api/broadcast/blend'); setV(x); if (!pending.current.timer) setDraft(x.settings); } catch { /* the station is starting */ }
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 2000); return () => clearInterval(t); }, [load]);

  /** Applies at once on screen; sent after a short pause, so a slider drag is one request, not fifty. */
  const change = (patch: Patch) => {
    // a weight of 0 takes the genre out (the server drops it); shown out at once
    const merge = (a: Record<string, number>, b?: Record<string, number>) => { if (!b) return a; const o = { ...a, ...b }; for (const k in b) if (!(b[k] > 0)) delete o[k]; return o; };
    setDraft((d) => (d ? { ...d, ...patch, weights: merge(d.weights, patch.weights), fmWeights: merge(d.fmWeights, patch.fmWeights) } : d));
    const p = pending.current;
    p.patch = { ...p.patch, ...patch, ...(patch.weights ? { weights: { ...(p.patch.weights ?? {}), ...patch.weights } } : {}), ...(patch.fmWeights ? { fmWeights: { ...(p.patch.fmWeights ?? {}), ...patch.fmWeights } } : {}) };
    if (p.timer) clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      const body = p.patch; p.patch = {}; p.timer = null;
      steer<BlendView>('/api/broadcast/blend', body).then((x) => { setV(x); if (!pending.current.timer) setDraft(x.settings); }).catch((e) => toast((e as Error).message, 'error'));
    }, 250);
  };

  if (!v || !draft) return <GlassCard variant="panel" className="bl-panel"><h2>Genre blend</h2><p className="dim">Loading…</p></GlassCard>;
  const s = draft, W = activeWeights(s), inBlend = Object.keys(W).filter((id) => W[id] > 0);
  const key = s.engine === 'fm' ? 'fmWeights' : 'weights';
  const setW = (ids: string[], w: number) => change({ [key]: Object.fromEntries(ids.map((id) => [id, w])) });
  const row = (id: string, name: string) => {
    const w = W[id] ?? 0, on = w > 0, share = v.effective[id] ?? 0, chat = v.chat[id] ?? 0;
    return (
      <div key={id} className={`bl-row${on ? '' : ' bl-out'}`}>
        <Checkbox label={name} checked={on} onChange={(c) => setW([id], c ? 0.5 : 0)} />
        <Slider label={`${name} weight`} hideLabel value={on ? w : 0} min={0.05} max={1} step={0.05} display={on ? pct(w) : 'out'} defaultValue={0.5} disabled={!on} onChange={(x) => setW([id], x)} />
        <span className="bl-share">{on ? pct(share) : ''}{chat > 0 ? <span className="bl-chat" title={`${chat.toFixed(1)} fading chat votes`}> +chat</span> : null}</span>
      </div>
    );
  };
  const votes = Object.values(v.chat).reduce((a, b) => a + b, 0);
  return (
    <GlassCard variant="panel" className="bl-panel">
      <div className="bl-head">
        <h2>Genre blend</h2>
        <Badge tone={s.on ? 'live' : 'neutral'} dot>{s.on ? `evolving · ${inBlend.length} genre${inBlend.length === 1 ? '' : 's'}` : 'off'}</Badge>
        {votes > 0 && <Badge tone="info">chat leaning · {votes.toFixed(1)} vote{votes >= 1.95 ? 's' : ''}</Badge>}
      </div>
      <div className="bl-top">
        <Toggle label="Auto-evolve" description={s.on ? 'Drifts through the blend on its own; your picks and chat lean it' : 'Off: the stream keeps the last genre picked'} checked={s.on} onChange={(on) => change({ on })} />
        <PillButton onClick={() => void steer<BlendView>('/api/broadcast/blend/next').then(setV).then(() => toast('Next genre on the next bar'))} disabled={!s.on || inBlend.length < 2} title={inBlend.length < 2 ? 'Needs two genres in the blend' : undefined}>Next genre now</PillButton>
      </div>
      {v.now.length > 0 && <ul className="bl-now">
        {v.now.map((n) => <li key={n.stream}>
          <span className="bl-stream">{n.stream}</span>
          <b>{genreName(n.genre)}</b>
          <Meter value={n.hold > 0 ? Math.min(1, n.held / n.hold) : 0} label={`${n.stream}: ${Math.floor(n.held)} of ${n.hold} bars held`} />
          <span className="dim">{Math.floor(n.held)}/{n.hold} bars · {n.by === 'blend' ? 'the blend' : n.by === 'owner' ? 'your pick' : 'start'}</span>
        </li>)}
      </ul>}

      <Segmented label="Genres from" showLabel value={s.engine} options={ENGINES} onChange={(e) => change({ engine: e })} />
      <fieldset className="bl-genres" aria-label="Genres in the blend">
        <legend>Genres <span className="dim">{s.engine === 'fm' ? 'ozo fm’s genre map, by family · ' : ''}weight · share now{s.chatPull > 0 ? ' (with chat)' : ''}</span></legend>
        {s.engine === 'fm'
          ? FM_FAMILIES.map((f) => {
              const n = f.ids.filter((id) => (W[id] ?? 0) > 0).length;
              return (
                <div key={f.name} className="bl-family">
                  <Checkbox label={<b>{f.name}</b>} description={`${n} of ${f.ids.length}`} checked={n === f.ids.length} indeterminate={n > 0 && n < f.ids.length} onChange={(c) => setW(f.ids, c ? 0.5 : 0)} />
                  {f.ids.map((id) => row(id, fmGenre(id)!.name))}
                </div>
              );
            })
          : GENRES.map((g) => row(g.id, g.name))}
      </fieldset>

      <div className="bl-sliders">
        <Slider label="Hold at least" value={s.minBars} min={4} max={256} step={4} display={barsText(s.minBars)} defaultValue={32} onChange={(x) => change({ minBars: x, ...(x > s.maxBars ? { maxBars: x } : {}) })} />
        <Slider label="Hold at most" value={s.maxBars} min={4} max={256} step={4} display={barsText(s.maxBars)} defaultValue={128} onChange={(x) => change({ maxBars: x, ...(x < s.minBars ? { minBars: x } : {}) })} />
        <Slider label="Drift" value={s.drift} min={0} max={1} step={0.05} display={s.drift < 0.34 ? 'steady' : s.drift < 0.67 ? 'moving' : 'restless'} defaultValue={0.5} onChange={(x) => change({ drift: x })} />
        <Slider label="Path" value={s.smooth} min={0} max={1} step={0.05} display={s.smooth < 0.34 ? 'jumps around' : s.smooth < 0.67 ? 'mixed' : 'neighbours'} defaultValue={0.5} onChange={(x) => change({ smooth: x })} />
        <Slider label="Chat pull" value={s.chatPull} min={0} max={1} step={0.05} display={s.chatPull === 0 ? 'ignored' : `up to ${pct(s.chatPull)}`} defaultValue={0.4} onChange={(x) => change({ chatPull: x })} />
        <Slider label="Density" value={s.density} min={0} max={1} step={0.05} display={s.density < 0.4 ? 'sparse' : s.density > 0.6 ? 'busy' : 'the genre’s own'} defaultValue={0.5} onChange={(x) => change({ density: x })} />
        <Slider label="Density drift" value={s.densityDrift} min={0} max={1} step={0.05} display={s.densityDrift === 0 ? 'held' : s.densityDrift < 0.5 ? 'wanders a little' : 'wanders a lot'} defaultValue={0.3} onChange={(x) => change({ densityDrift: x })} />
        <Slider label="Morph" value={s.morph} min={0} max={1} step={0.05} display={`melds ×${morphScale(s.morph).toFixed(2)} ${s.morph < 0.4 ? '(long)' : s.morph > 0.6 ? '(quick)' : '(their own)'}`} defaultValue={0.5} onChange={(x) => change({ morph: x })} />
        <Slider label="Chat votes fade" value={s.chatHalfLifeMin} min={0.5} max={30} step={0.5} display={`half in ${s.chatHalfLifeMin} min`} defaultValue={5} onChange={(x) => change({ chatHalfLifeMin: x })} />
      </div>
      <p className="dim bl-note">Each move lands on a bar line and crossfades; with fm genres it is fm's own meld (tempo, key and kit glide together), its length set by Morph. Density leans every genre sparser or busier, and drifts slowly if you let it. Switching Genres from crossfades into the other engine at once. A genre you pick (owner <code>!genre</code> or the stream's Genre) holds its own hold, then the blend carries on. Viewers lean it with <code>!more &lt;genre&gt;</code>: one vote each, fading, only for genres in the blend. Songs pause the clock.</p>
    </GlassCard>
  );
}
