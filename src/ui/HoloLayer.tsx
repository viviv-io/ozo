// Holo behind every page: the engine on a fixed canvas, fed by the shared audio bus, nudged by app events.
// The background can also be Holo's library (holo-arsenal): its player walking a playlist, or one look. Only one of
// the two runs at a time, each on its own canvas, so there is one WebGL context behind ozo.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { HoloEngine, type Nudge } from '../../modules/holo/engine';
import { DEFAULT_PARAMS, type HoloParams } from '../../modules/holo/params';
import { get } from '../api';
import { ArsenalBackground, arsenal, holoSource, setArsenal, subscribeSource } from './arsenal';
import { holoSignalNow } from './holoSignal';
import { backgroundPaused, motionQuery } from './comfort';
import { subscribeComfort } from 'maia-ui';

export { setHoloSignal } from './holoSignal';

let engine: HoloEngine | null = null;
export const holo = () => engine;
const NUDGE_PULSE: Partial<Record<Nudge, number>> = { done: 0.8, error: 0.7, run: 0.5, nav: 0.3 };
export const nudge = (k: Nudge, s = 1) => { engine?.nudge(k, s); const p = NUDGE_PULSE[k]; if (p) arsenal()?.pulse(p * s); };
export type HoloMode = 'on' | 'calm' | 'off';

// Reduce motion from the comfort menu or the OS (src/ui/comfort.tsx).
const reduceQuery = motionQuery;

function IrisCanvas({ mode }: { mode: HoloMode }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const reduce = reduceQuery();
    try {
      engine = new HoloEngine(ref.current!, { reducedMotion: reduce.matches, signal: holoSignalNow });
    } catch (e) { console.error("Holo did not start:", e); setFailed(true); return; }
    get<{ params?: HoloParams }>('/api/holo').then((s) => s?.params && engine?.setParams({ ...DEFAULT_PARAMS, ...s.params }, 0.01)).catch(() => {});
    const move = (e: PointerEvent) => engine?.pointerAt(e.clientX, e.clientY);
    const leave = () => engine?.pointerLeft();
    const click = (e: MouseEvent) => engine?.click(e.clientX, e.clientY);
    const rm = () => engine?.setReducedMotion(reduce.matches);
    addEventListener('pointermove', move, { passive: true }); document.addEventListener('pointerleave', leave); addEventListener('click', click); reduce.addEventListener('change', rm);
    return () => { removeEventListener('pointermove', move); document.removeEventListener('pointerleave', leave); removeEventListener('click', click); reduce.removeEventListener('change', rm); engine?.dispose(); engine = null; };
  }, []);
  useEffect(() => { engine?.setEnabled(mode !== 'off'); engine?.setCalm(mode === 'calm'); }, [mode]);
  return <canvas ref={ref} className={`holo-canvas ${mode === 'off' || failed ? 'off' : ''}`} aria-hidden />;
}

function ArsenalCanvas({ mode }: { mode: HoloMode }) {
  // a fresh canvas for each runtime: its GPU context is freed on the way out, and a lost context can't be reused
  const host = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);
  const source = useSyncExternalStore(subscribeSource, holoSource);
  useEffect(() => {
    const reduce = reduceQuery();
    const cv = document.createElement('canvas');
    cv.className = 'holo-canvas'; cv.setAttribute('aria-hidden', 'true');
    host.current!.append(cv);
    let a: ArsenalBackground;
    try { a = new ArsenalBackground(cv, reduce.matches); } catch (e) { console.error('Holo library did not start:', e); setFailed(true); cv.remove(); return; }
    setArsenal(a); setCanvas(cv);
    let down = false;
    const at = (e: PointerEvent) => a.pointer(e.clientX / innerWidth, 1 - e.clientY / innerHeight, down);
    const pd = (e: PointerEvent) => { down = true; at(e); };
    const pu = (e: PointerEvent) => { down = false; at(e); };
    const rm = () => a.setReduce(reduce.matches);
    addEventListener('pointermove', at, { passive: true }); addEventListener('pointerdown', pd); addEventListener('pointerup', pu); reduce.addEventListener('change', rm);
    return () => { removeEventListener('pointermove', at); removeEventListener('pointerdown', pd); removeEventListener('pointerup', pu); reduce.removeEventListener('change', rm); setArsenal(null); a.dispose(); cv.remove(); setCanvas(null); };
  }, []);
  useEffect(() => { if (source.kind !== 'iris') arsenal()?.setSource(source); }, [source, canvas]);
  useEffect(() => { arsenal()?.setMode(mode); canvas?.classList.toggle('off', mode === 'off' || failed); }, [mode, canvas, failed]);
  return <div ref={host} style={{ display: 'contents' }} />;
}

export function HoloLayer({ mode: chosen }: { mode: HoloMode }) {
  const source = useSyncExternalStore(subscribeSource, holoSource);
  // Calm visuals and Performance mode (comfort menu) pause the background shader.
  const paused = useSyncExternalStore(subscribeComfort, backgroundPaused);
  const mode: HoloMode = paused ? 'off' : chosen;
  return source.kind === 'iris' ? <IrisCanvas key="iris" mode={mode} /> : <ArsenalCanvas key="arsenal" mode={mode} />;
}
