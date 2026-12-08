// 2×2 live look grid: beat flips cells; strong hits / bars take one over fullscreen with a 3D flip.
import { useEffect, useMemo, useRef, useState } from 'react';
import { FeatureBus, Thumbs, list as arsenalList } from 'holo-arsenal';
import { PillButton, Select, useComfort } from 'maia-ui';
import { holoSignalNow } from '../../src/ui/holoSignal';
import { loseContext, OzoFeed } from '../../src/ui/arsenal';
import { EFFECT_KINDS, type EffectKind } from './effects';
import { emptyMosaic, mosaicCells, setCellEffect, setCellLook, stepMosaic, type MosaicState } from './mosaic';
import { pickLooks } from './inventory';

const EFFECT_OPTS = EFFECT_KINDS.map((e) => ({ value: e, label: e }));

function CellCanvas({ thumbs, id, focus, label }: { thumbs: Thumbs | null; id: string; focus: boolean; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!thumbs || !cv || !id) return;
    thumbs.add(cv, id);
    return () => thumbs.remove(cv);
  }, [thumbs, id]);
  useEffect(() => {
    if (thumbs && ref.current && focus) {
      thumbs.focus(ref.current);
      return () => thumbs.focus(null);
    }
  }, [thumbs, focus]);
  return <canvas ref={ref} className="ozo-mosaic-cv" width={480} height={270} aria-label={label} role="img" />;
}

function applyDom(root: HTMLElement | null, s: MosaicState) {
  if (!root) return;
  const heroActive = s.mode === 'hero' && s.hero >= 0;
  const heroIn = s.heroT > 0 && s.heroT < 1 ? s.heroT : s.heroT >= 1 ? 1 : 0;
  const heroOut = s.heroT > 1.6 ? Math.min(1, (s.heroT - 1.6) / 0.6) : 0;
  root.dataset.hero = heroActive ? '' : undefined;
  root.querySelectorAll<HTMLElement>('.ozo-mosaic-cell').forEach((el, i) => {
    const focused = s.focus === i;
    const isHero = s.hero === i && heroActive;
    const flip = focused ? s.flipT : 0;
    el.dataset.focus = focused ? '' : undefined;
    el.dataset.hero = isHero ? '' : undefined;
    el.style.transform = isHero
      ? `translateZ(48px) rotateY(${(1 - heroIn) * -75}deg) scale(${0.48 + 0.52 * heroIn})`
      : `rotateY(${flip * 72}deg) scale(${focused ? 1.03 : 1})`;
    el.style.zIndex = String(isHero ? 5 : focused ? 2 : 1);
    el.style.opacity = heroActive && !isHero ? String(0.22 + 0.25 * heroOut) : '1';
  });
  const veil = root.querySelector<HTMLElement>('.ozo-mosaic-hero-veil');
  if (veil) {
    veil.style.opacity = heroActive ? String(heroIn * (1 - heroOut) * 0.55) : '0';
  }
}

export function BeatMosaic({ looks }: { looks: { id: string; name: string }[] }) {
  const { state: comfort } = useComfort();
  const reduceMotion = comfort.reduceMotion;
  const pool = useMemo(() => (looks.length ? looks : pickLooks(arsenalList().map((d) => ({ id: d.id, name: d.name })))), [looks]);
  const [cells, setCells] = useState(() => mosaicCells(pool));
  const [armed, setArmed] = useState(true);
  const [sel, setSel] = useState('m0');
  const [focus, setFocus] = useState(0);
  const [mode, setMode] = useState<'grid' | 'hero'>('grid');
  const [thumbs, setThumbs] = useState<Thumbs | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<MosaicState>(emptyMosaic(cells));

  useEffect(() => {
    const next = mosaicCells(pool);
    setCells(next);
    stateRef.current = emptyMosaic(next);
    applyDom(rootRef.current, stateRef.current);
  }, [pool]);

  useEffect(() => {
    let th: Thumbs;
    try { th = new Thumbs(480, 270); } catch { return; }
    th.perFrame = 4;
    setThumbs(th);
    const fb = new FeatureBus();
    const feed = new OzoFeed(fb);
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      feed.step();
      const sig = holoSignalNow();
      fb.setReduce(reduceMotion);
      fb.update(now);
      th.frame(fb.features, true);
      if (!armed) return;
      const prev = stateRef.current;
      const next = stepMosaic(prev, { onset: sig.onset, level: sig.level, dt, reduceMotion });
      // Keep cell look/effect edits from React state
      next.cells = stateRef.current.cells;
      stateRef.current = next;
      applyDom(rootRef.current, next);
      if (next.focus !== prev.focus) setFocus(next.focus);
      if (next.mode !== prev.mode) setMode(next.mode);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      const gl = th.gl;
      th.dispose();
      loseContext(gl);
      setThumbs(null);
    };
  }, [armed, reduceMotion]);

  // Sync cell edits into the rAF state
  useEffect(() => {
    stateRef.current = { ...stateRef.current, cells };
    applyDom(rootRef.current, stateRef.current);
  }, [cells]);

  const selected = cells.find((c) => c.id === sel) ?? cells[0];

  return (
    <div className="ozo-mosaic" ref={rootRef} data-armed={armed ? '' : undefined} data-mode={mode}>
      <div className="ozo-mosaic-head">
        <h2>Beat mosaic</h2>
        <span className="ozo-matic-note">2×2 · flip on beat · slam takes fullscreen · cell {focus + 1} lit · {mode}</span>
        <PillButton size="sm" pressed={armed} onClick={() => setArmed((a) => !a)}>{armed ? 'Auto on music' : 'Auto off'}</PillButton>
      </div>

      <div className="ozo-mosaic-stage">
        <div className="ozo-mosaic-grid" aria-label="Shader grid">
          {cells.map((c, i) => (
            <button
              key={c.id}
              type="button"
              className="ozo-mosaic-cell"
              data-effect={c.effect.kind}
              onClick={() => setSel(c.id)}
            >
              <CellCanvas thumbs={thumbs} id={c.lookId} focus={focus === i || (mode === 'hero' && stateRef.current.hero === i)} label={c.label} />
              <span className="ozo-mosaic-tag">{c.label}<small>{c.effect.kind}</small></span>
            </button>
          ))}
        </div>
        <div className="ozo-mosaic-hero-veil" aria-hidden />
      </div>

      {selected && (
        <div className="ozo-mosaic-inspector">
          <strong>{selected.label}</strong>
          <Select
            label="Look"
            value={selected.lookId}
            options={pool.map((l) => ({ value: l.id, label: l.name }))}
            onChange={(id) => {
              const hit = pool.find((l) => l.id === id);
              if (!hit) return;
              setCells((cs) => setCellLook({ ...stateRef.current, cells: cs }, selected.id, hit.id, hit.name).cells);
            }}
          />
          <Select
            label="Effect"
            value={selected.effect.kind}
            options={EFFECT_OPTS}
            onChange={(kind) => {
              setCells((cs) => setCellEffect({ ...stateRef.current, cells: cs }, selected.id, kind as EffectKind).cells);
            }}
          />
          <p className="ozo-matic-note">Start Infinite song (or a demo). Auto flips cells on the beat and pulls one full-screen on a slam.</p>
        </div>
      )}
    </div>
  );
}
