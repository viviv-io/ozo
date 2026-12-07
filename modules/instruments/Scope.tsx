// ozo's output scope: maia-ui's OutputScope (wave / spectrum / both / waterfall) in the Holo look, for every
// instrument's output card. The viviv spectrum (#7cf3ff, #a99bff, #ff8fd6, #ffd59a, as in src/brand/live-mark.css)
// sweeps the trace as a thin-film sheen over a near-black ground, with a soft glow, a faint perspective grid and
// scanlines. It reads the engine's own Master analyser (no new analyser), draws at most 30 fps, only while `live` and on
// screen, and follows Reduce Motion, Calm visuals and Performance mode (maia-ui's OutputScope does that part).
// Rebuilt 6 Dec 2026 from a thin white line: "holo spectral and wave graphs ... for all instruments that have one".
import { OutputScope, type ClipPalette, type ScopePalette, type ScopeView } from 'maia-ui';
import './holo-scope.css';

/** The viviv spectrum with a pale cyan core, as Holo's engine icons draw it. */
export const HOLO_SCOPE: ScopePalette = {
  stops: ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a'],
  core: '#d8fbff',
  dim: 'rgba(169, 155, 255, 0.55)',
};

/** The same spectrum for clip views (maia-ui ClipView): a sampled break, a loop, a capture. */
export const HOLO_CLIP: ClipPalette = { stops: HOLO_SCOPE.stops, core: '#d8fbff', dim: 'rgba(169, 155, 255, 0.5)' };

/** maia-ui's: follows the comfort menu as well as the OS. Kept here for older imports. */
export { useReducedMotion } from 'maia-ui';

export interface ScopeProps {
  /** The engine's analysers: main first, then a layer (drawn as a dim trace). */
  sources: () => (AnalyserNode | null | undefined)[];
  live: boolean;
  height?: number;
  /** The caption and accessible name (default "Output"). */
  label?: string;
  /** Views to offer (default all four; short cards get wave and spectrum). */
  views?: readonly ScopeView[];
  defaultView?: ScopeView;
  /** Remembers the chosen view and the dragged height per place (localStorage ozo:scope:<id> and :h). */
  id?: string;
  readout?: boolean;
  /** Show the label in the screen's corner (default: when 80 px or taller). Off where a pane title already says it. */
  caption?: boolean;
}

/** The Holo output scope. */
export function Scope({ sources, live, height = 180, label = 'Output', views, defaultView, id, readout, caption }: ScopeProps) {
  const offer = views ?? (height < 80 ? (['wave', 'spectrum'] as const) : undefined);
  return (
    <OutputScope className="holo-scope" label={label} caption={(caption ?? height >= 80) ? label : undefined} live={live} sources={sources}
      height={height} views={offer} defaultView={defaultView} palette={HOLO_SCOPE} readout={readout}
      storageKey={id ? `ozo:scope:${id}` : undefined} resizable={!!id && height >= 80} />
  );
}
