// EngineIcon: an engine's icon in the chosen treatment (Setup; C, projected hologram, by default). Idle it is a static
// SVG. `interactive` makes it a card on maia-ui's TiltCard: it leans toward the pointer with a little lift, and the holo
// negative foil (holoFoil.ts, one WebGL context for the page; a CSS foil when WebGL is missing) plays over it while
// hovered, dragged on touch or keyboard-focused. Reduce Motion: no tilt and no moving foil, a still negative-holo look.
import { useCallback, useMemo, useRef, useState, type CSSProperties, type ReactElement, type RefObject } from 'react';
import { TiltCard, useReducedMotion, type TiltState } from 'maia-ui';
import { cutFor, engineByName, engineIconUri, type Engine, type IconCut, type TreatmentId } from './index';
import { foilRenderer, FOIL_MAX_PX, type FoilTile } from './holoFoil';
import { MonoGlyph } from './MonoGlyph';
import { useIconPrefs } from './prefs';
import './engine-icons.css';

export interface EngineIconProps {
  /** Palindrome, code name or Instruments registry id. */
  engine: string | Engine;
  /** CSS px (default 48). */
  size?: number;
  /** Overrides the Setup treatment (the Setup preview uses it). */
  treatment?: TreatmentId;
  /** Force a cut; otherwise the 16 px cut up to 24 px and the full icon above. 'mono' is the flat glyph. */
  cut?: IconCut;
  /** The 3D card and holo foil on hover (when the Setup preference has it on). */
  interactive?: boolean;
  /** Keyboard focus inside this element (e.g. the card) gives the tile its gentle fixed tilt. */
  focusRoot?: RefObject<HTMLElement | null>;
  /** Accessible name; leave out when a visible name sits beside it (the icon is then decorative). */
  label?: string;
  className?: string;
  /** Tests and previews: pin Reduce Motion or the foil mode. */
  reducedMotion?: boolean;
  foil?: 'auto' | 'css';
}

export function EngineIcon({ engine, size = 48, treatment, cut, interactive = false, focusRoot, label, className, reducedMotion, foil = 'auto' }: EngineIconProps) {
  const e = typeof engine === 'string' ? engineByName(engine) : engine;
  const prefs = useIconPrefs();
  const osReduced = useReducedMotion();
  const still = reducedMotion ?? osReduced;
  const t = treatment ?? prefs.treatment;
  const c = cut ?? cutFor(size);
  if (!e) return null;
  if (c === 'mono') return <MonoGlyph engine={e} size={size} title={label} />;
  const img = (animated: boolean, extra = '') => (
    <img className={`ei-img ${extra}`} src={engineIconUri(e, t, c, !animated)} width={size} height={size} alt={label ?? ''} draggable={false}
      aria-hidden={label ? undefined : true} decoding="async" />
  );
  const tileStyle = { '--ei-size': `${size}px`, '--ei-int': prefs.intensity } as CSSProperties;
  if (!interactive || !prefs.hover || c !== 'full') {
    return <span className={`ei ei-${t} ${className ?? ''}`} style={tileStyle} data-engine={e.name} data-treatment={t}>{img(false)}</span>;
  }
  return <HoloTile e={e} t={t} size={size} still={still} label={label} className={className} style={tileStyle} focusRoot={focusRoot} img={img} intensity={prefs.intensity} cssOnly={foil === 'css'} />;
}

function HoloTile({ e, t, size, still, label, className, style, focusRoot, img, intensity, cssOnly }: {
  e: Engine; t: TreatmentId; size: number; still: boolean; label?: string; className?: string; style: CSSProperties;
  focusRoot?: RefObject<HTMLElement | null>; img: (animated: boolean, extra?: string) => ReactElement; intensity: number; cssOnly: boolean;
}) {
  const [hot, setHot] = useState(false);
  const gl = useMemo(() => (still || cssOnly ? null : foilRenderer()), [still, cssOnly]);
  const tile = useRef<FoilTile | null>(null);
  const seed = useMemo(() => (e.name.charCodeAt(0) * 7 + e.name.charCodeAt(2)) % 97, [e.name]);
  const px = Math.min(FOIL_MAX_PX, Math.round(size * (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)));

  const canvasRef = useCallback((cv: HTMLCanvasElement | null) => {
    if (!gl) return;
    if (cv) {
      cv.width = px; cv.height = px;
      tile.current = { canvas: cv, x: 0.5, y: 0.5, on: 0, intensity, seed };
      gl.attach(tile.current);
    } else if (tile.current) {
      gl.detach(tile.current);
      tile.current = null;
    }
  }, [gl, px, seed]);

  const onTilt = useCallback((s: TiltState) => {
    const live = s.active || s.on > 0.02;
    setHot((h) => (h === live ? h : live));
    const ft = tile.current;
    if (ft) { ft.x = s.x; ft.y = s.y; ft.on = s.on; ft.intensity = intensity; }
  }, [intensity]);

  return (
    <TiltCard className={`ei ei-holo ei-${t} ${hot ? 'is-hot' : ''} ${className ?? ''}`} style={style} max={14 * intensity} lift={4 + 6 * intensity}
      focusRoot={focusRoot} reducedMotion={still} onTilt={onTilt} label={label}>
      <span className="ei-stack" data-engine={e.name} data-treatment={t} data-foil={gl ? 'webgl' : 'css'}>
        {img(false, 'ei-still')}
        {hot && !still && img(true, 'ei-live')}
        {hot && (gl ? <canvas ref={canvasRef} className="ei-foil" aria-hidden /> : <span className="ei-foil ei-foil-css" aria-hidden />)}
      </span>
    </TiltCard>
  );
}
