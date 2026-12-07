// The Generate view: Holo on the generator's own signal, a now-bar (Play/Stop, mood, key, tempo), the steering panel
// (moods and five dials, moved while it plays, glided) and the credit ticker. Used by ozo's Generate page and by the isolated demo (demo.html). No AudioContext before Play.

import { CaptureMount } from '../capture/Mount';
import { useEffect, useRef, useState } from 'react';
import { HoloEngine } from '../holo/engine';
import type { CreditLine, GenState, Generator } from './generator';
import { generatorFor, session } from './session';
import type { GenIndex } from './genindex';
import { DIAL_NAMES, MOODS, NEUTRAL, type Dials } from './steer';
import './generate.css';
import { comfortMotionReduced, trackVar } from 'maia-ui';

/** Each role keeps one clip colour from the theme's palette (a stable hash of its name). */
const roleTrack = (role: string) => [...role].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 12;
import { VoicesPanel } from './voices/VoicesPanel';
import { MoodPanel } from './mood/MoodPanel';
import { GenerateBeats } from '../binaural/GenerateBeats';


/**
 * standalone: the isolated demo, with its own full-bleed Holo engine. Inside ozo the shell's one Holo reads the
 * generator's signal instead (`onGenerator` hands the page the generator so it can call the shell's setHoloSignal).
 */
export function GenerateView({ standalone = false, onGenerator }: { standalone?: boolean; onGenerator?: (g: Generator | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const gen = useRef<Generator | null>(null);
  const [index, setIndex] = useState<GenIndex | null>(() => session().index);
  const [error, setError] = useState('');
  const [state, setState] = useState<GenState | null>(null);
  const [ticker, setTicker] = useState<CreditLine[]>(() => [...(session().gen?.creditLines() ?? [])].reverse().slice(0, 40));
  const [dials, setDials] = useState<Dials>(() => session().gen?.mood().dials ?? { ...NEUTRAL });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (index) return;
    fetch('/api/generate/index').then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `index ${r.status}`);
      return r.json() as Promise<GenIndex>;
    }).then(setIndex, (e) => setError(String(e.message ?? e)));
  }, []);

  useEffect(() => {
    if (!index) return;
    // The generator outlives this component (session.ts): a re-render or a code reload never stops the music.
    const g = generatorFor(index);
    gen.current = g;
    setState(g.state());
    const off = g.onCredit((c) => setTicker((t) => [c, ...t].slice(0, 40)));
    onGenerator?.(g);
    let holo: HoloEngine | null = null;
    if (standalone) try { holo = new HoloEngine(canvas.current!, { signal: () => g.signal(), reducedMotion: comfortMotionReduced() }); } catch { /* no WebGL2: the music still plays */ }
    const t = setInterval(() => setState(g.state()), 250);
    return () => { clearInterval(t); off(); holo?.dispose(); gen.current = null; onGenerator?.(null); };
  }, [index]);

  const toggle = async () => {
    const g = gen.current;
    if (!g || busy) return;
    if (g.flow.isPlaying) { g.stop(); setState(g.state()); return; }
    setBusy(true);
    try { await g.play(); } finally { setBusy(false); setState(g.state()); }
  };
  const move = (k: keyof Dials, v: number) => { setDials((d) => ({ ...d, [k]: v })); gen.current?.steer({ [k]: v }, 4); };
  const mood = (id: string) => { const g = gen.current; if (!g) return; g.setMood(id); setDials(g.mood().dials); setState(g.state()); };
  const playing = state?.playing ?? false;

  return (
    <div className={`gen ${standalone ? 'gen-standalone' : ''}`}>
      {standalone && <canvas ref={canvas} className="gen-holo" aria-hidden />}
      <div className="gen-top">
        <div>
          <h1>Generate</h1>
          <p className="gen-line">Endless music from your own library: From Mars drums on Sterope's clock, in B minor, every sound credited as it plays.</p>
        </div>
        <span className="gen-badge" title="Runs on plain scripts: no model is used at play time">script</span>
      </div>
      {error && <div className="gen-card gen-error">{error}</div>}
      <section className="gen-ticker" aria-label="Credits" aria-live="polite">
        <h2>Now sounding <small>{state ? `${state.sounds} sounds credited` : ''}</small></h2>
        {!ticker.length && <p className="gen-dim">{index ? `${index.counts.playable} sounds ready. Press Play; each sound is credited the first time it plays.` : 'Loading the index…'}</p>}
        <ul>{ticker.map((c, i) => (
          <li key={c.id} className={i === 0 ? 'fresh' : ''}><span className="gen-role" style={{ color: trackVar(roleTrack(c.role)) }}>{c.role}</span>{c.line}</li>
        ))}</ul>
      </section>
      <section className="gen-steer" aria-label="Steer">
        <h2>Steer <small>moves glide over a few seconds</small></h2>
        <div className="gen-moods" role="group" aria-label="Moods">
          {MOODS.map((m) => (
            <button key={m.id} type="button" title={m.line} className={`gen-mood ${state?.mood === m.name ? 'on' : ''}`} aria-pressed={state?.mood === m.name} onClick={() => mood(m.id)} disabled={!index}>{m.name}</button>
          ))}
        </div>
        {DIAL_NAMES.map((k) => (
          <label key={k} className="gen-dial"><span>{k}</span>
            <input type="range" min={0} max={1} step={0.01} value={dials[k]} onChange={(e) => move(k, Number(e.target.value))} aria-label={k} disabled={!index} />
          </label>
        ))}
      </section>
      <div className="gen-nowbar">
        <button type="button" className="gen-play" onClick={toggle} disabled={!index || busy} aria-label={playing ? 'Stop' : 'Play'}>{busy ? '…' : playing ? 'Stop' : 'Play'}</button>
        <span className="gen-stat"><b>{state?.mood ?? 'As written'}</b></span>
        <span className="gen-stat"><b>{state?.key ?? 'B minor'}</b></span>
        <span className="gen-stat" title={state?.progression ? `Progression: ${state.progression}` : undefined}><b>{state?.chord || '–'}</b>{state?.roman ? <span className="gen-dim"> {state.roman}</span> : null}</span>
        <span className="gen-stat"><b>{state?.tempo ?? 145}</b> bpm</span>
        <span className="gen-stat">{state?.leader ?? 'Halftime'}</span>
        <span className="gen-stat gen-dim">bar {state?.bar ?? 0}</span>
        {state?.voices ? <span className="gen-stat" title="Which of our engines play which part">{state.voices}</span> : null}
      </div>
      <MoodPanel gen={gen.current} />
      <VoicesPanel gen={gen.current} />
      <GenerateBeats gen={gen.current} />
      <CaptureMount tool="generate" name="Generate" nodes={() => gen.current?.flow.analyserNode} describe={() => ({ key: state?.key ?? null, tempo: state?.tempo ?? null, genre: state?.leader ?? null })} />
    </div>
  );
}
