// 2×2 live look grid: beat flips cells; strong hits / bars take one over fullscreen with a 3D flip.
import { useEffect, useMemo, useRef, useState } from 'react';
import { FeatureBus, Thumbs, list as arsenalList } from 'holo-arsenal';
import { PillButton, Select, Slider, useComfort } from 'maia-ui';
import { holoSignalNow, liveFrame } from '../../src/ui/holoSignal';
import { loseContext, OzoFeed } from '../../src/ui/arsenal';
import { drawEffected } from './compose';
import { EFFECT_KINDS, EFFECT_LINES, MIRROR_AXES, type EffectKind } from './effects';
import { emptyMosaic, mosaicCells, setCellEffect, setCellLook, stepMosaic, type MosaicCell, type MosaicState } from './mosaic';
import { pickLooks } from './inventory';

const EFFECT_OPTS = EFFECT_KINDS.map((e) => ({ value: e, label: e }));
const W = 480, H = 270;

function CellCanvas({
  thumbs, cell, focus, onSrc, onFx,
}: {
  thumbs: Thumbs | null;
  cell: MosaicCell;
  focus: boolean;
  onSrc: (id: string, cv: HTMLCanvasElement | null) => void;
  onFx: (id: string, cv: HTMLCanvasElement | null) => void;
}) {
  const srcRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = srcRef.current;
    if (!thumbs || !cv || !cell.lookId) return;
    thumbs.add(cv, cell.lookId);
    // Thumbs starts visible=false until IntersectionObserver fires; opacity:0 src can lag IO — force on.
    forceThumbVisible(thumbs, cv);
    onSrc(cell.id, cv);
    return () => {
      thumbs.remove(cv);
      onSrc(cell.id, null);
    };
  }, [thumbs, cell.lookId, cell.id, onSrc]);
  useEffect(() => {
    const fx = fxRef.current;
    onFx(cell.id, fx);
    return () => onFx(cell.id, null);
  }, [cell.id, onFx]);
  useEffect(() => {
    if (thumbs && srcRef.current && focus) {
      thumbs.focus(srcRef.current);
      return () => thumbs.focus(null);
    }
  }, [thumbs, focus]);
  useEffect(() => {
    const fx = fxRef.current;
    if (!fx) return;
    if (fx.width !== W) fx.width = W;
    if (fx.height !== H) fx.height = H;
  }, []);
  return (
    <span className="ozo-mosaic-cv-wrap" data-effect={cell.effect.kind}>
      <canvas ref={srcRef} className="ozo-mosaic-cv ozo-mosaic-cv-src" width={W} height={H} aria-hidden />
      <canvas
        ref={fxRef}
        className="ozo-mosaic-cv ozo-mosaic-cv-fx"
        width={W}
        height={H}
        data-cell={cell.id}
        aria-label={cell.label}
        role="img"
      />
    </span>
  );
}

/** Thumbs keeps `visible` private; nudge it so opacity-0 sources still get frames during play. */
function forceThumbVisible(thumbs: Thumbs, cv: HTMLCanvasElement) {
  const bag = (thumbs as unknown as { thumbs?: Map<HTMLCanvasElement, { visible: boolean }> }).thumbs;
  const t = bag?.get(cv);
  if (t) t.visible = true;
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

function paintEffects(
  cells: MosaicCell[],
  srcById: Map<string, HTMLCanvasElement>,
  fxById: Map<string, HTMLCanvasElement>,
  scratch: HTMLCanvasElement,
) {
  for (const c of cells) {
    if (c.effect.kind === 'none') continue;
    const src = srcById.get(c.id);
    const fx = fxById.get(c.id);
    if (!src || !fx) continue;
    const ctx = fx.getContext('2d');
    if (!ctx) continue;
    drawEffected(ctx, src, { w: fx.width || W, h: fx.height || H }, c.effect, scratch);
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
  const srcById = useRef(new Map<string, HTMLCanvasElement>());
  const fxById = useRef(new Map<string, HTMLCanvasElement>());
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const onSrc = useMemo(() => (id: string, cv: HTMLCanvasElement | null) => {
    if (cv) srcById.current.set(id, cv);
    else srcById.current.delete(id);
  }, []);
  const onFx = useMemo(() => (id: string, cv: HTMLCanvasElement | null) => {
    if (cv) fxById.current.set(id, cv);
    else fxById.current.delete(id);
  }, []);

  useEffect(() => {
    const next = mosaicCells(pool);
    setCells(next);
    stateRef.current = emptyMosaic(next);
    applyDom(rootRef.current, stateRef.current);
  }, [pool]);

  useEffect(() => {
    let th: Thumbs;
    try { th = new Thumbs(W, H); } catch { return; }
    th.perFrame = 4;
    setThumbs(th);
    const fb = new FeatureBus();
    const feed = new OzoFeed(fb);
    if (!scratchRef.current) scratchRef.current = document.createElement('canvas');
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      feed.step();
      const sig = holoSignalNow();
      const live = liveFrame(now);
      fb.setReduce(reduceMotion);
      fb.update(now);
      th.frame(fb.features, true);
      // Re-assert visibility each frame: 3D flips can make IntersectionObserver drop cells mid-play.
      for (const cv of srcById.current.values()) forceThumbVisible(th, cv);
      paintEffects(stateRef.current.cells, srcById.current, fxById.current, scratchRef.current!);
      if (!armed) return;
      const prev = stateRef.current;
      const next = stepMosaic(prev, {
        onset: sig.onset,
        level: sig.level,
        beat: live ? Math.floor(live.beat) : null,
        barPhase: live ? live.barPhase : null,
        dt,
        reduceMotion,
      });
      // Keep cell look/effect edits from React state — never let choreography wipe folds.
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
              <CellCanvas
                thumbs={thumbs}
                cell={c}
                focus={focus === i || (mode === 'hero' && stateRef.current.hero === i)}
                onSrc={onSrc}
                onFx={onFx}
              />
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
          {(selected.effect.kind === 'kaleido' || selected.effect.kind === 'tile') && (
            <Slider
              label={selected.effect.kind === 'tile' ? 'Repeats' : 'Wedges'}
              value={selected.effect.amount}
              min={selected.effect.kind === 'tile' ? 1 : 2}
              max={selected.effect.kind === 'tile' ? 12 : 16}
              step={1}
              onChange={(amount) => setCells((cs) => setCellEffect({ ...stateRef.current, cells: cs }, selected.id, selected.effect.kind, amount).cells)}
            />
          )}
          {selected.effect.kind === 'mirror' && (
            <Select
              label="Axis"
              value={String(selected.effect.amount) as '0' | '1' | '2'}
              options={MIRROR_AXES.map((a, i) => ({ value: String(i), label: a }))}
              onChange={(v) => setCells((cs) => setCellEffect({ ...stateRef.current, cells: cs }, selected.id, 'mirror', Number(v)).cells)}
            />
          )}
          <p className="ozo-matic-note">{EFFECT_LINES[selected.effect.kind]} · Infinite song / demo drives flips and hero — folds stay on.</p>
        </div>
      )}
    </div>
  );
}
