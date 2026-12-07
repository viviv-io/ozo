// The ozo splash, over the page while it loads and when you come back to the app. The page's own index.html carries
// the same mark as a plain still (#boot) so the first paint is never black; this takes over from it with the live
// animation, loops until the app has rendered, then resolves. Coming back (a hidden page shown again after a while, or
// restored from the back-forward cache) plays the quick resume: the formed mark is up at once and it is gone in
// RESUME_MS, so the screen is never black on a return to the iPad app. Reduce Motion (the OS setting, or maia-ui's
// Calm visuals and Performance mode) gets one still frame and a short fade. Hidden tabs pause.
import { useEffect, useRef, useState } from 'react';
import { comfortMotionQuery, comfortPerformance } from 'maia-ui';
import { GROUND, MIN_LOAD, RESUME_AFTER_MS, RESUME_MS, bootFrame, draw, resumeFrame, stillFrame } from './engine';

type Run = { kind: 'boot' | 'resume'; n: number };

export function Splash() {
  const [run, setRun] = useState<Run | null>({ kind: 'boot', n: 0 });
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const ready = useRef(false);

  // The app has rendered: this component is in the tree, so wait one paint and the window's load.
  useEffect(() => {
    const go = () => requestAnimationFrame(() => requestAnimationFrame(() => { ready.current = true; }));
    if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
  }, []);

  // Coming back to the app.
  useEffect(() => {
    let hiddenAt = 0;
    const back = () => setRun((r) => (r && r.kind === 'boot' ? r : { kind: 'resume', n: (r?.n ?? 0) + 1 }));
    const vis = () => {
      if (document.visibilityState === 'hidden') hiddenAt = performance.now();
      else if (hiddenAt && performance.now() - hiddenAt >= RESUME_AFTER_MS) back();
    };
    const show = (e: PageTransitionEvent) => { if (e.persisted) back(); };
    document.addEventListener('visibilitychange', vis);
    addEventListener('pageshow', show);
    return () => { document.removeEventListener('visibilitychange', vis); removeEventListener('pageshow', show); };
  }, []);

  useEffect(() => {
    const el = cv.current, wrap = box.current;
    if (!run || !el || !wrap) return;
    const g = el.getContext('2d');
    if (!g) return;
    const still = comfortMotionQuery().matches || comfortPerformance();
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2), w = innerWidth, h = innerHeight;
      el.width = Math.round(w * dpr); el.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      return [w, h] as const;
    };
    let [w, h] = size();
    const onResize = () => { [w, h] = size(); if (still) draw(g, w, h, stillFrame()); };
    addEventListener('resize', onResize);
    wrap.style.display = 'block';
    wrap.style.transition = 'none';
    wrap.style.opacity = '1';
    let raf = 0, done = false, painted = false;
    const finish = () => { if (done) return; done = true; cancelAnimationFrame(raf); wrap.style.display = 'none'; document.getElementById('boot')?.remove(); setRun(null); };
    const gone = () => document.getElementById('boot')?.remove();

    if (still) {
      draw(g, w, h, stillFrame()); gone();
      const t = window.setTimeout(() => { wrap.style.transition = 'opacity 200ms'; wrap.style.opacity = '0'; window.setTimeout(finish, 220); }, run.kind === 'resume' ? 60 : 400);
      return () => { clearTimeout(t); removeEventListener('resize', onResize); };
    }

    const t0 = performance.now();
    let resolveAt = Infinity;
    const tick = (now: number) => {
      if (document.hidden) { raf = requestAnimationFrame(tick); return; }
      const ms = now - t0;
      if (run.kind === 'resume') {
        const f = resumeFrame(ms);
        draw(g, w, h, f);
        wrap.style.opacity = String(1 - Math.max(0, (f.p - 0.35) / 0.65));
        if (ms >= RESUME_MS) return finish();
      } else {
        const c = ms / 1000;
        if (resolveAt === Infinity && ready.current && c >= MIN_LOAD) resolveAt = c;
        const f = bootFrame(c, resolveAt);
        draw(g, w, h, f);
        wrap.style.opacity = String(1 - Math.max(0, (f.p - 0.45) / 0.55));
        if (f.p >= 1) return finish();
      }
      if (!painted) { painted = true; gone(); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { done = true; cancelAnimationFrame(raf); removeEventListener('resize', onResize); };
  }, [run]);

  return (
    <div ref={box} aria-hidden={run?.kind === 'resume' ? true : undefined} role={run?.kind === 'boot' ? 'status' : undefined} aria-label={run?.kind === 'boot' ? 'ozo is loading' : undefined}
      style={{ position: 'fixed', inset: 0, zIndex: 2147483000, background: GROUND, pointerEvents: run?.kind === 'boot' ? 'auto' : 'none', display: run ? 'block' : 'none' }}>
      <canvas ref={cv} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}
