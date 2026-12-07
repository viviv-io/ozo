// The ozo logo, alive: a character with powers. It listens (the reels turn with the music's tempo and level and
// coast to a stop in silence, the tape packs breathe with the low end, the tape shimmers with the highs, a hit gives
// a soft pulse and a tiny chromatic split), it wears a thin-film holo sheen in the viviv spectrum that turns with the
// pointer and the music, and it plays: a hand on it messes with whatever is playing (powers.ts; Holo joins in through
// the page hooks). Still by default when nothing plays (hover turns the reels; an idle trick every 18-40 s).
// Cheap by design: one shared rAF (modules/bus/level), CSS variables only, no React render per frame. Under Reduce
// Motion nothing moves: the sheen is still and the level shows as a gentle change of opacity. Hidden tabs pause.
// Inlined from mark-display.svg (the brand spot's file), so replacing the logo still works.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Tooltip, comfortMotionQuery as motionQuery, comfortPerformance } from 'maia-ui';
import raw from './mark-display.svg?raw';
import { setLevelSource, subscribeLevels, type LevelInput } from '../../modules/bus/level';
import { DRAG_PX, HOLD_MS, POWERS, Powers, dragRate, keyPower, reelStep, reelTarget, type PageHooks, type PowerId, type Target } from './powers';
import './live-mark.css';

export const TRICKS = ['ff', 'rew', 'wobble'] as const;
export type Trick = (typeof TRICKS)[number];

/** How long one trick runs, in ms (matches live-mark.css). */
export const TRICK_MS = 2600;

/** Next idle gap: 18 to 40 s, so it feels alive without nagging. */
export function nextGap(rand: () => number = Math.random): number {
  return 18_000 + Math.floor(rand() * 22_000);
}

/** Pick a trick, never the same one twice in a row. */
export function pickTrick(last: Trick | null, rand: () => number = Math.random): Trick {
  const pool = TRICKS.filter(t => t !== last);
  return pool[Math.floor(rand() * pool.length)] ?? 'ff';
}

/** The empty reel turns this much faster than the full one (less tape on it). */
export const REEL_RATIO = 2.2;

/** The viviv spectrum the sheen is made of. */
export const SPECTRUM = ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a'] as const;

/** The mark's SVG with the sheen wired in: white paint becomes the thin-film gradient, the packs lose their inline
 *  scale (CSS drives it), and a scanline layer masked by the art itself rides on top. Pure (string in, string out). */
export function holoSvg(src: string, id: string): string {
  const film = `${id}-film`, mask = `${id}-mask`, scan = `${id}-scan`, art = `${id}-art`;
  const stops = ['#fff', SPECTRUM[0], '#fff', SPECTRUM[1], '#fff', SPECTRUM[2], SPECTRUM[3], '#fff']
    .map((c, i, a) => `<stop offset="${(i / (a.length - 1)).toFixed(3)}" style="stop-color:${c === '#fff' ? '#fff' : `color-mix(in oklab, ${c} calc(var(--lm-tint, .2) * 100%), #fff)`}"/>`).join('');
  const open = src.match(/<svg[^>]*>/)?.[0] ?? '<svg>';
  const body = src.slice(open.length).replace(/<\/svg>\s*$/, '')
    .replace(/(stroke|fill)="#ffffff"/g, `$1="url(#${film})"`)
    .replace(/;?transform:scale\([\d.]+\)/g, '');
  const defs = `<defs>`
    + `<linearGradient id="${film}" class="lm-film" gradientUnits="userSpaceOnUse" x1="20" y1="0" x2="220" y2="80" spreadMethod="reflect">${stops}</linearGradient>`
    + `<pattern id="${scan}" width="4" height="3" patternUnits="userSpaceOnUse"><rect width="4" height="1" fill="${SPECTRUM[0]}"/><rect y="1.5" width="4" height=".6" fill="${SPECTRUM[2]}"/></pattern>`
    + `<mask id="${mask}"><use href="#${art}"/></mask></defs>`;
  const svgOpen = open.replace('<svg ', '<svg aria-hidden="true" focusable="false" ').replace(/class="[^"]*"/, '');
  return `${svgOpen}${defs}<g id="${art}" class="lm-art">${body}</g>`
    + `<g class="lm-scan" mask="url(#${mask})"><rect class="lm-scan-r" x="36" y="-70" width="168" height="220" fill="url(#${scan})"/></g></svg>`;
}

let current: Powers | null = null;
/** The mounted mark's powers (the palette's Logo commands use it), or null. */
export const markPowers = (): Pick<Powers, 'spark' | 'rewind' | 'warp' | 'summon'> | null => current;

const DISCOVERED_KEY = 'ozo.logo.powers';
const readFound = (): PowerId[] => { try { return JSON.parse(localStorage.getItem(DISCOVERED_KEY) ?? '[]'); } catch { return []; } };

export interface LiveMarkProps {
  /** Where the levels come from (Holo's signal fits). Left out: whatever source the page set (or silence). */
  signal?: () => LevelInput | null;
  /** Click or Enter with nothing playing goes here (the rail: Home). */
  home?: () => void;
  /** The page's side of the powers (the shell: Holo). */
  hooks?: PageHooks;
  /** The product's name, for the accessible label. */
  label?: string;
}

export function LiveMark({ signal, home, hooks, label = 'ozo' }: LiveMarkProps) {
  const [trick, setTrick] = useState<Trick | null>(null);
  const [found, setFound] = useState<PowerId[]>(readFound);
  const last = useRef<Trick | null>(null);
  const hovered = useRef(false);
  const live = useRef(false);
  const root = useRef<HTMLSpanElement>(null);
  const rid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const svg = useMemo(() => holoSvg(raw, `lm${rid}`), [rid]);
  const powers = useMemo(() => new Powers(hooks), []); // eslint-disable-line react-hooks/exhaustive-deps
  powers.hooks = hooks ?? {};

  // The level source, when this mark brings one.
  useEffect(() => (signal ? setLevelSource(signal) : undefined), [signal]);

  // Discovering a power lights it in the legend (and is remembered on this machine).
  useEffect(() => {
    powers.onUsed = (p) => {
      flashClass(root.current, `lm-p-${p}`);
      setFound((f) => { if (f.includes(p)) return f; const n = [...f, p]; try { localStorage.setItem(DISCOVERED_KEY, JSON.stringify(n)); } catch { /* private */ } return n; });
    };
    current = powers;
    return () => { powers.dispose(); if (current === powers) current = null; };
  }, [powers]);

  // Idle tricks, only while silent.
  useEffect(() => {
    const still = motionQuery();
    let timer: number | undefined;
    let end: number | undefined;
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (!still.matches && !comfortPerformance() && document.visibilityState === 'visible' && !hovered.current && !live.current) {
          const t = pickTrick(last.current);
          last.current = t;
          setTrick(t);
          end = window.setTimeout(() => setTrick(null), TRICK_MS);
        }
        schedule();
      }, nextGap());
    };
    schedule();
    return () => { window.clearTimeout(timer); window.clearTimeout(end); };
  }, []);

  // The one frame loop: levels in, CSS variables out.
  const angle = useRef(0);
  const drag = useRef<{ id: number; target: Target; reel: 'full' | 'empty' | null; x: number; y: number; t0: number; moved: boolean; cx: number; cy: number; ang: number; at: number; omega: number; hold?: number; shift: boolean } | null>(null);
  useEffect(() => {
    const el = root.current!;
    const rm = motionQuery();
    let speed = 0, run = 0, sheen = 0, ptr = 0;
    const vars: Record<string, string> = {};
    const put = (k: string, v: number, digits = 3) => { const s = v.toFixed(digits); if (vars[k] !== s) { vars[k] = s; el.style.setProperty(k, s); } };
    const grad = el.querySelector('linearGradient');
    let gradLast = '';
    const onPtr = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      ptr = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
    };
    addEventListener('pointermove', onPtr, { passive: true });
    let wasLive = false, split = false;
    const off = subscribeLevels((f) => {
      const dt = f.dt;
      if (powers.tick(dt)) { /* fired: the class comes from onUsed */ }
      const reduce = !!rm?.matches;
      const isLive = f.playing;
      if (isLive !== wasLive) { wasLive = isLive; live.current = isLive; el.classList.toggle('lm-live', isLive); }
      put('--lm-rms', f.rms); put('--lm-charge', Math.max(powers.overloadCharge, powers.chargeLevel()), 2);
      if (reduce) { put('--lm-tint', 0.22, 2); return; }
      // reels: the hand wins while scratching; freeze stops them; else the music sets the speed
      const d = drag.current;
      if (d && d.reel && d.moved) {
        d.omega *= Math.exp(-dt / 0.06); // a hand held still holds the tape
        powers.scratch(dragRate(d.omega, f.tempo), Math.max(1 / 120, dt));
      } else {
        const target = powers.holding === 'freeze' ? 0 : reelTarget(f);
        speed = reelStep(speed, target, dt);
        angle.current -= speed * 360 * dt;
      }
      const a1 = (angle.current %= 3600);
      put('--lm-a1', a1, 1); put('--lm-a2', (a1 * REEL_RATIO) % 360, 1);
      run -= speed * 18 * dt * REEL_RATIO;
      put('--lm-run', run % 1000, 2);
      const hi = Math.sqrt(f.high); // dark mixes carry little top: lift it so the shimmer still shows
      put('--lm-low', f.low, 2); put('--lm-hi', hi, 2); put('--lm-hit', f.onset, 2);
      put('--lm-tint', 0.16 + 0.34 * hi + (hovered.current ? 0.12 : 0) + (powers.overloading ? 0.4 : 0), 2);
      const s = f.onset > 0.35;
      if (s !== split) { split = s; el.classList.toggle('lm-split', s); }
      // the sheen: follows the pointer's angle, drifts with the music
      sheen += dt * (0.02 + hi * 0.25 + f.onset * 0.6);
      const ang = (ptr * 180) / Math.PI * 0.35 + Math.sin(sheen) * 25;
      const shift = ((sheen * 40) % 200).toFixed(1);
      const g = `rotate(${ang.toFixed(1)} 120 40) translate(${shift} 0)`;
      if (grad && g !== gradLast) { gradLast = g; grad.setAttribute('gradientTransform', g); }
    });
    return () => { off(); removeEventListener('pointermove', onPtr); };
  }, [powers]);

  // Scroll: a filter sweep (native listener: React's wheel handler is passive and can't keep the page still).
  useEffect(() => {
    const el = root.current!;
    const wheel = (e: WheelEvent) => { e.preventDefault(); powers.sweep(-e.deltaY / 700); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [powers]);

  const angleAt = (d: { cx: number; cy: number }, x: number, y: number) => Math.atan2(y - d.cy, x - d.cx);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const reelEl = (e.target as Element).closest?.('.oz-reel');
    const reel = reelEl ? (reelEl.classList.contains('oz-empty') ? 'empty' : 'full') : null;
    const r = (reelEl ?? root.current!).getBoundingClientRect();
    const d = { id: e.pointerId, target: (reel ? 'reel' : 'tape') as Target, reel, x: e.clientX, y: e.clientY, t0: performance.now(), moved: false,
      cx: r.left + r.width / 2, cy: r.top + r.height / 2, ang: 0, at: performance.now(), omega: 0, shift: e.shiftKey } as NonNullable<typeof drag.current>;
    d.ang = angleAt(d, e.clientX, e.clientY);
    d.hold = window.setTimeout(() => { if (drag.current === d && !d.moved) { if (d.target === 'reel') powers.freeze(true); else powers.charge(true); } }, HOLD_MS);
    drag.current = d;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_PX && !powers.holding) { d.moved = true; window.clearTimeout(d.hold); }
    if (!d.moved || !d.reel) return;
    const now = performance.now(), a = angleAt(d, e.clientX, e.clientY);
    let da = a - d.ang; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    const dt = Math.max(0.004, (now - d.at) / 1000);
    d.omega = 0.5 * d.omega + 0.5 * (da / dt);
    d.ang = a; d.at = now;
    // the reel under the hand turns with it (both reels: the tape joins them)
    angle.current += ((da * 180) / Math.PI) * (d.reel === 'empty' ? 1 / REEL_RATIO : 1);
  };
  const endPress = (e: React.PointerEvent, cancelled = false) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    window.clearTimeout(d.hold);
    if (powers.holding === 'freeze') { powers.freeze(false); return; }
    if (powers.holding === 'charge') { powers.charge(false); return; }
    if (powers.holding === 'scratch') { powers.scratchEnd(); return; }
    if (cancelled || d.moved) return;
    if (d.shift) { powers.summon(); return; }
    const sounded = powers.spark();
    if (!sounded && !powers.audible) home?.();
  };

  const keyRepeat = useRef<number | undefined>(undefined);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = keyPower(e.key, e.shiftKey);
    if (!k) return;
    e.preventDefault();
    switch (k.power) {
      case 'spark': if (!powers.spark() && !powers.audible) home?.(); break;
      case 'summon': powers.summon(); break;
      case 'rewind': powers.rewind(); break;
      case 'warp': powers.warp(); break;
      case 'sweep': powers.sweep((k.dir ?? 0) * 0.2); break;
      case 'scratch': {
        powers.scratch(k.dir! < 0 ? -1.4 : 1.9, 0.09);
        window.clearTimeout(keyRepeat.current);
        keyRepeat.current = window.setTimeout(() => powers.scratchEnd(), 160);
        break;
      }
      case 'freeze': if (!e.repeat) powers.freeze(true); break;
      case 'charge': if (!e.repeat) powers.charge(true); break;
    }
  };
  const onKeyUp = (e: React.KeyboardEvent) => {
    const k = keyPower(e.key, e.shiftKey);
    if (k?.power === 'freeze') powers.freeze(false);
    if (k?.power === 'charge') powers.charge(false);
  };

  const legend = (
    <span className="lm-legend">
      <b>{label} has powers</b>
      {POWERS.map((p) => {
        const known = found.includes(p.id);
        return (
          <span key={p.id} className={`lm-power ${known ? 'known' : ''}`}>
            <span className="lm-power-name">{p.secret && !known ? '???' : p.name}</span>
            <span className="lm-power-how">{p.secret && !known ? 'keep playing with it' : `${p.how}${p.keys ? ` · ${p.keys}` : ''}`}</span>
          </span>
        );
      })}
      <small>Works on whatever is playing; nothing sounds when it's quiet.</small>
    </span>
  );

  return (
    <Tooltip content={legend} side="bottom" delay={1200}>
      <span
        ref={root}
        role="button"
        tabIndex={0}
        aria-label={`${label}: a playable logo. Click for a stutter, drag a reel to scratch, hold for a tape stop or a riser, scroll for a filter sweep. Keys: Enter, arrows, R, W, F, Space, S. With nothing playing, Enter goes Home.`}
        className={`live-mark${trick ? ` live-mark--${trick}` : ''}`}
        onPointerEnter={() => { hovered.current = true; setTrick(null); }}
        onPointerLeave={() => { hovered.current = false; }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endPress(e)}
        onPointerCancel={(e) => endPress(e, true)}
        onLostPointerCapture={(e) => endPress(e, true)}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={() => powers.releaseAll()}
        onContextMenu={(e) => { if (drag.current) e.preventDefault(); }}
      >
        <span className="lm-svg" dangerouslySetInnerHTML={{ __html: svg }} />
        <span className="lm-meter" aria-hidden="true"><i /></span>
      </span>
    </Tooltip>
  );
}

/** Add a class for a moment (a power's visual), restarting it if it is already there. */
function flashClass(el: HTMLElement | null, cls: string, ms = 900) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  window.setTimeout(() => el.classList.remove(cls), ms);
}
