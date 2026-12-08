// The 4D view: features as points of light. Three layers of depth: a far star field and floor grid (WebGL), the mid
// lanes and the worldline through the features (WebGL), and near DOM glass (the hover card, tick and lane labels) so
// text stays crisp. Scroll moves along time, Option+scroll turns W, pinch or Ctrl+scroll zooms, drag pans, the pointer
// tilts the camera a little. The loop runs only while the view is on screen and the tab is visible.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Badge, GlassCard, toneFor, VIVIV_SPECTRUM } from 'maia-ui';
import { AREAS, type Area, type Feature } from '../../../../modules/timeline/types';
import { LINE_STRIDE, POINT_STRIDE, SpaceGL } from './gl';
import {
  AREA_COLOR, STATUS_SHAPE, ease, featurePoint, hexRgb, laneY, nearest, project4, rotate4, sizeW, ticks, timeAxis, toScreen, view,
  type Camera, type View,
} from './geometry';
import { fmtWhen } from './format';
import { AREA_RGB } from './areaTheme';

const FLOOR = -7.4, SPAN = 30, STARS = 700;
const RGB = AREA_RGB; // follows the theme's clip palette (areaTheme.ts)
const ECTO = hexRgb(VIVIV_SPECTRUM.ecto);

interface Props {
  features: Feature[];
  shown: (f: Feature) => boolean;
  /** W, the 4D turn, in degrees (the dial). */
  angle: number;
  onAngle: (deg: number) => void;
  auto: boolean;
  reduced: boolean;
  selected: string | null;
  focused: string | null;
  onSelect: (id: string | null) => void;
  onFocus: (id: string | null) => void;
}

export default function Space(p: Props) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const tickEls = useRef(new Map<number, HTMLSpanElement>());
  const laneEls = useRef(new Map<Area, HTMLSpanElement>());
  const todayEl = useRef<HTMLSpanElement>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [glError, setGlError] = useState('');
  const live = useRef(p); live.current = p;
  const geo = useRef({ axis: ((_t: number) => 0) as (t: number) => number, byId: new Map<string, number>(), tks: [] as ReturnType<typeof ticks> });
  const hoverRef = useRef<string | null>(null); hoverRef.current = hover;

  const axis = useMemo(() => timeAxis(p.features.map((f) => f.ts)), [p.features]);
  const tks = useMemo(() => {
    if (!p.features.length) return [];
    const t0 = p.features[0].ts, t1 = Math.max(p.features[p.features.length - 1].ts, Date.now());
    return ticks(t0 - 3600_000, t1 + 3600_000);
  }, [p.features]);
  const byId = useMemo(() => new Map(p.features.map((f, i) => [f.id, i])), [p.features]);
  const stars = useMemo(() => {
    let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    return Array.from({ length: STARS }, () => ({ x: (r() - 0.5) * 140, y: (r() - 0.35) * 48, z: -24 - r() * 70, m: 0.4 + r() * 1.4, ph: r() * 6.28 }));
  }, []);

  geo.current = { axis, byId, tks };
  // Camera state lives in refs: the loop reads and eases it; events only move targets.
  const cam = useRef<Camera>({ x: 0, y: 0, z: 0.8, dist: 15, yaw: 0, pitch: 0.18 });
  const tgt = useRef({ x: 0, zoom: 1 });
  const ptr = useRef({ x: 0, y: 0, tx: 0, ty: 0, sx: -1, sy: -1, down: null as null | { x: number; y: number; moved: number } });
  const turn = useRef({ angle: (p.angle * Math.PI) / 180, drift: 0 });
  const picks = useRef<({ x: number; y: number; depth: number; r: number } | null)[]>([]);
  const started = useRef(false);

  // Start near the newest features (or today).
  useEffect(() => {
    if (!p.features.length || started.current) return;
    started.current = true;
    const x = Math.max(axis(p.features[p.features.length - 1].ts), axis(Date.now())) - 7;
    tgt.current.x = x; cam.current.x = x;
  }, [axis, p.features]);
  // Keyboard and list selections bring the camera along.
  useEffect(() => {
    const i = p.selected ? byId.get(p.selected) : undefined;
    if (i !== undefined) tgt.current.x = axis(p.features[i].ts);
  }, [p.selected, byId, axis, p.features]);

  useEffect(() => {
    const cv = canvas.current, el = host.current;
    if (!cv || !el) return;
    let gl: SpaceGL;
    try { gl = new SpaceGL(cv); } catch (e) { setGlError((e as Error).message); return; }
    const lines = new Float32Array(24000 * LINE_STRIDE), pts = new Float32Array((STARS + 600) * POINT_STRIDE);
    let W = 1, H = 1, dpr = 1, raf = 0, last = performance.now(), visible = true, t = 0;

    const resize = () => {
      const r = el.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = Math.max(1, r.width); H = Math.max(1, r.height);
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(el);

    let nl = 0, np = 0;
    const cx = (x: number) => (x / W) * 2 - 1, cy = (y: number) => 1 - (y / H) * 2;
    const line = (a: { x: number; y: number }, b: { x: number; y: number }, c: readonly number[], al: number, c2?: readonly number[], al2?: number) => {
      if (nl + 2 > 24000 || al <= 0.002) return;
      let o = nl * LINE_STRIDE;
      lines[o++] = cx(a.x); lines[o++] = cy(a.y); lines[o++] = c[0]; lines[o++] = c[1]; lines[o++] = c[2]; lines[o++] = al;
      const d = c2 ?? c;
      lines[o++] = cx(b.x); lines[o++] = cy(b.y); lines[o++] = d[0]; lines[o++] = d[1]; lines[o++] = d[2]; lines[o++] = al2 ?? al;
      nl += 2;
    };
    const point = (x: number, y: number, size: number, c: readonly number[], a: number, shape: number) => {
      if (np >= STARS + 600 || a <= 0.002) return;
      let o = np * POINT_STRIDE;
      pts[o++] = cx(x); pts[o++] = cy(y); pts[o++] = size * dpr; pts[o++] = c[0]; pts[o++] = c[1]; pts[o++] = c[2]; pts[o++] = a; pts[o++] = shape;
      np++;
    };

    const frame = () => {
      raf = 0;
      if (!visible || document.hidden) return;
      const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
      const P = live.current, still = P.reduced, k = still ? 1e3 : 5;
      const { axis, byId, tks } = geo.current;
      const feats = P.features;
      // Pointer parallax and the slow 4D turn (none with Reduce Motion).
      const pt = ptr.current;
      pt.x = ease(pt.x, still ? 0 : pt.tx, dt, 3); pt.y = ease(pt.y, still ? 0 : pt.ty, dt, 3);
      if (P.auto && !still) turn.current.drift += dt * 0.11;
      // Ease the shortest way round, so the dial going 359° → 0° does not spin the space back a whole turn.
      const goal = (P.angle * Math.PI) / 180 + turn.current.drift, cur = turn.current.angle;
      const delta = Math.atan2(Math.sin(goal - cur), Math.cos(goal - cur));
      const angle = turn.current.angle = ease(cur, cur + delta, dt, still ? 1e3 : 4);
      const fi = P.focused ? byId.get(P.focused) : undefined;
      const ff = fi !== undefined ? feats[fi] : null;
      const c = cam.current, tg = tgt.current;
      let ty = 0, tz = 0.8;
      if (ff) {
        tg.x = axis(ff.ts);
        const q = project4(rotate4(featurePoint(ff, axis), angle), tg.x);
        ty = q.y; tz = q.z;
      }
      c.x = ease(c.x, tg.x, dt, k); c.y = ease(c.y, ty, dt, k); c.z = ease(c.z, tz, dt, k);
      c.dist = ease(c.dist, (ff ? 7 : 17) * tg.zoom, dt, still ? 1e3 : 3.2);
      c.yaw = ease(c.yaw, -0.1 + pt.x * 0.22, dt, k); c.pitch = ease(c.pitch, 0.2 - pt.y * 0.12, dt, k);
      const v: View = view(c, W, H);
      const fold = Math.abs(Math.sin(angle));
      nl = 0; np = 0;

      // Far: the stars move at a sliver of the camera's speed, so they read as very far away.
      for (const s of stars) {
        const sx = ((((s.x - c.x * 0.1) % 140) + 210) % 140) - 70 + c.x;
        const q = toScreen(v, sx, s.y, s.z);
        if (!q || q.x < -4 || q.x > W + 4 || q.y < -4 || q.y > H + 4) continue;
        point(q.x, q.y, s.m * (still ? 1 : 1 + 0.25 * Math.sin(t * 1.3 + s.ph)), [0.75, 0.86, 1], 0.35 + 0.25 * s.m / 1.8, 4);
      }
      // The floor grid: rails along time and cross lines at each tick, fading out at the ends.
      const x0 = c.x - SPAN, x1 = c.x + SPAN;
      const fade = (x: number) => Math.max(0, 1 - Math.abs(x - c.x) / SPAN);
      const seg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, col: readonly number[], al: number) => {
        const a = toScreen(v, ax, ay, az), b = toScreen(v, bx, by, bz);
        if (a && b) line(a, b, col, al * fade(ax), col, al * fade(bx));
      };
      const grid = [0.5, 0.6, 0.85];
      for (let z = -8; z <= 6; z += 2) for (let x = Math.floor(x0 / 3) * 3; x < x1; x += 3) seg(x, FLOOR, z, x + 3, FLOOR, z, grid, 0.1);
      for (const tk of tks) {
        const x = axis(tk.t);
        if (x < x0 || x > x1) continue;
        for (let z = -8; z < 6; z += 2) seg(x, FLOOR, z, x, FLOOR, z + 2, grid, tk.major ? 0.2 : 0.09);
      }
      // Today: a beam from the floor.
      const tx = axis(Date.now());
      if (tx > x0 && tx < x1) {
        for (let y = FLOOR; y < 8; y += 1.5) seg(tx, y, 0, tx, y + 1.5, 0, ECTO, 0.55 * (1 - (y - FLOOR) / 18));
        const base = toScreen(v, tx, FLOOR, 0);
        if (base) point(base.x, base.y, 26 * base.scale / 60 + 10, ECTO, 0.7, 0);
      }
      // Mid: lane rails, folding through the 4D turn.
      const P_shown = P.shown;
      const areaOn = new Set(feats.filter(P_shown).map((f) => f.area));
      for (const a of AREAS) {
        let prev: ReturnType<typeof toScreen> = null;
        const al = areaOn.has(a) ? 0.3 : 0.06;
        for (let x = Math.floor(x0); x <= x1; x += 1.2) {
          const q = project4(rotate4({ x, y: laneY(a), z: 0, w: 0 }, angle), c.x);
          const s = toScreen(v, q.x, q.y, q.z);
          if (prev && s) line(prev, s, RGB[a], al * fade(x));
          prev = s;
        }
      }
      // The features, and the worldline through the shown ones in time order.
      const pk = picks.current; pk.length = feats.length;
      let prevS: { x: number; y: number } | null = null, prevA: Area | null = null, prevX = 0;
      const hov = hoverRef.current, sel = P.selected;
      for (let i = 0; i < feats.length; i++) {
        const f = feats[i], x = axis(f.ts);
        if (x < x0 - 6 || x > x1 + 6) { pk[i] = null; continue; }
        const q = project4(rotate4(featurePoint(f, axis), angle), c.x);
        const s = toScreen(v, q.x, q.y, q.z);
        if (!s) { pk[i] = null; continue; }
        const on = P_shown(f), hot = f.id === hov || f.id === sel || f.id === P.focused;
        const world = 0.2 + 0.2 * (sizeW(f.lines) + 1.6) / 3.2;
        let px = Math.max(4, Math.min(gl.maxPoint / dpr, world * s.scale * 2 * Math.sqrt(q.s)));
        let al = on ? Math.max(0.3, Math.min(1, 1.25 - s.depth / 55)) * fade(x) + (hot ? 0.3 : 0) : 0.07;
        if (f.status === 'waiting on you' && on && !still) { const w = Math.sin(t * 2.4 + i); px *= 1 + 0.16 * w; al *= 0.82 + 0.18 * w; }
        if (hot) px *= 1.45;
        point(s.x, s.y, px, RGB[f.area], Math.min(1, al), STATUS_SHAPE[f.status]);
        if (hot && on) {
          point(s.x, s.y, px * 1.9, ECTO, 0.55, 3);
          const fl = toScreen(v, q.x, FLOOR, q.z);
          if (fl) line(s, fl, RGB[f.area], 0.35, RGB[f.area], 0.02);
        }
        pk[i] = on ? { x: s.x, y: s.y, depth: s.depth, r: px / 2 } : null;
        if (on) {
          if (prevS && prevA) line(prevS, s, RGB[prevA], 0.16 * fade(prevX), RGB[f.area], 0.16 * fade(x));
          prevS = s; prevA = f.area; prevX = x;
        }
      }
      gl.frame(cv.width, cv.height, t, pt.x, pt.y, fold, lines, nl, pts, np);

      // Near: DOM labels follow their world points.
      for (const tk of tks) {
        const e = tickEls.current.get(tk.t); if (!e) continue;
        const x = axis(tk.t), s = x > x0 && x < x1 ? toScreen(v, x, FLOOR, 6.4) : null;
        if (!s || s.x < 0 || s.x > W) { e.style.opacity = '0'; continue; }
        e.style.opacity = String(fade(x) * (tk.major ? 1 : 0.75));
        e.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, 6px)`;
      }
      const lx = c.x - Math.min(12, (W / v.focal) * c.dist * 0.42);
      for (const a of AREAS) {
        const e = laneEls.current.get(a); if (!e) continue;
        const q = project4(rotate4({ x: lx, y: laneY(a), z: 0, w: 0 }, angle), c.x);
        const s = toScreen(v, q.x, q.y, q.z);
        if (!s) { e.style.opacity = '0'; continue; }
        e.style.opacity = String((areaOn.has(a) ? 0.95 : 0.3) * Math.max(0.12, Math.abs(Math.cos(angle))));
        e.style.transform = `translate(${Math.max(8, s.x).toFixed(1)}px, ${s.y.toFixed(1)}px) translate(0, -50%)`;
      }
      if (todayEl.current) {
        const s = tx > x0 && tx < x1 ? toScreen(v, tx, 8, 0) : null;
        todayEl.current.style.opacity = s ? '1' : '0';
        if (s) todayEl.current.style.transform = `translate(${s.x.toFixed(1)}px, ${Math.max(30, s.y).toFixed(1)}px) translate(-50%, -100%)`;
      }
      const hi = hov ? byId.get(hov) : undefined, hp = hi !== undefined ? pk[hi] : null;
      if (card.current) {
        if (hp) {
          const flip = hp.x > W - 360, dx = still ? 0 : pt.x * -10, dy = still ? 0 : pt.y * -8;
          card.current.style.opacity = '1';
          card.current.style.transform = `translate(${(hp.x + (flip ? -18 : 18) + dx).toFixed(1)}px, ${(hp.y - 18 + dy).toFixed(1)}px) translate(${flip ? '-100%' : '0'}, -100%)`;
        } else card.current.style.opacity = '0';
      }
      raf = requestAnimationFrame(frame);
    };
    const kick = () => { if (!raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; kick(); });
    io.observe(el);
    const vis = () => kick();
    document.addEventListener('visibilitychange', vis);

    // Wheel: time (plain), W (Option), zoom (Ctrl or a pinch). Native and non-passive so the page does not scroll.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * unit, dy = e.deltaY * unit;
      if (e.altKey) { const P = live.current; P.onAngle(((Math.round(P.angle + (dy || dx) * 0.25) % 360) + 360) % 360); return; }
      if (e.ctrlKey) { tgt.current.zoom = Math.max(0.35, Math.min(2.4, tgt.current.zoom * Math.exp(dy * 0.006))); return; }
      if (live.current.focused) live.current.onFocus(null);
      tgt.current.x += (Math.abs(dx) > Math.abs(dy) ? dx : dy) * 0.012 * tgt.current.zoom;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    kick();
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      document.removeEventListener('visibilitychange', vis); el.removeEventListener('wheel', wheel); gl.dispose();
    };
  }, [stars]);

  const pick = (x: number, y: number) => { const i = nearest(picks.current, x, y, 16); return i >= 0 ? p.features[i]?.id ?? null : null; };
  const local = (e: { clientX: number; clientY: number }) => { const r = host.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, r }; };
  const hf = hover ? p.features[byId.get(hover) ?? -1] : null;

  if (glError) return <div className="tl-space tl-space-fallback"><p className="dim">The 4D view needs WebGL ({glError}). The list view has everything.</p></div>;
  return (
    <div ref={host} className="tl-space" data-hover={hover ? 'true' : undefined}
      onPointerMove={(e) => {
        const { x, y, r } = local(e), pt = ptr.current;
        pt.tx = (x / r.width) * 2 - 1; pt.ty = (y / r.height) * 2 - 1;
        if (pt.down) {
          const dx = e.clientX - pt.down.x; pt.down.moved += Math.abs(dx); pt.down.x = e.clientX;
          tgt.current.x -= dx * (cam.current.dist / (Math.min(r.width, r.height * 1.6) * 0.85));
          return;
        }
        const id = pick(x, y);
        if (id !== hover) setHover(id);
      }}
      onPointerLeave={() => { ptr.current.tx = 0; ptr.current.ty = 0; setHover(null); }}
      onPointerDown={(e) => { if (e.button === 0) { ptr.current.down = { x: e.clientX, y: e.clientY, moved: 0 }; e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerUp={(e) => {
        const d = ptr.current.down; ptr.current.down = null;
        if (!d || d.moved > 5) return;
        const { x, y } = local(e), id = pick(x, y);
        if (id) { p.onSelect(id); p.onFocus(id); } else p.onFocus(null);
      }}>
      <canvas ref={canvas} className="tl-canvas" aria-hidden="true" />
      <div className="tl-overlay" aria-hidden="true">
        {tks.map((tk) => <span key={tk.t} ref={(n) => { if (n) tickEls.current.set(tk.t, n); else tickEls.current.delete(tk.t); }} className={tk.major ? 'tl-tick major' : 'tl-tick'}>{tk.label}</span>)}
        {AREAS.map((a) => <span key={a} ref={(n) => { if (n) laneEls.current.set(a, n); else laneEls.current.delete(a); }} className="tl-lane" style={{ '--lane': AREA_COLOR[a] } as CSSProperties}>{a}</span>)}
        <span ref={todayEl} className="tl-today">Today</span>
        <div ref={card} className="tl-hover">
          {hf && <GlassCard variant="panel" className="tl-hover-card">
            <b className="tl-hover-title">{hf.title}</b>
            {hf.line && hf.line !== hf.title && <p className="tl-hover-line">{hf.line}</p>}
            <div className="tl-badges">
              <span className="faint mono">{fmtWhen(hf)}</span>
              <Badge color={AREA_COLOR[hf.area]} variant="outline">{hf.area}</Badge>
              <Badge tone={toneFor(hf.status)} dot>{hf.status}</Badge>
            </div>
          </GlassCard>}
        </div>
      </div>
    </div>
  );
}
