// ozo's hookup to maia-ui comfort (Reduce motion, Calm visuals, No flashing, Performance mode, …). The settings live in
// maia-ui (theme/comfort.ts, docs/comfort.md) and are written on <html> as data-motion, data-calm, data-flashing and
// data-performance. Every reduced-motion path in ozo reads them through motionQuery() here instead of matchMedia, so
// the rail's comfort button stops motion live, and "follow system" still follows the OS.
import { useEffect } from 'react';
import {
  comfortMotionQuery, comfortState, ExperimentalToggle, PerformanceToggle, toggleCalmVisuals,
  toggleExperimental, togglePerformanceMode, toggleReduceMotion,
} from 'maia-ui';
import './experimental';
import { addHudAction } from '../../modules/hud/slots';

/** matchMedia('(prefers-reduced-motion: reduce)') that also follows the comfort menu (maia-ui comfortMotionQuery). */
export const motionQuery = comfortMotionQuery;

/** True when background shaders should stand still: Calm visuals or Performance mode. */
export const backgroundPaused = () => { const s = comfortState(); return s.calm || s.performance; };

/** Palette commands for the comfort settings (shell adds them to the global list). */
export const COMFORT_COMMANDS = [
  { id: 'comfort.motion', title: 'Reduce motion', area: 'Comfort', subtitle: 'Turn motion off or back on', keywords: ['motion', 'animation', 'accessibility', 'still', 'vestibular'], glyph: 'holo' as const, run: () => { toggleReduceMotion(); } },
  { id: 'comfort.calm', title: 'Calm visuals', area: 'Comfort', subtitle: 'Pause background shaders and effects', keywords: ['calm', 'holo', 'background', 'shader', 'quiet'], glyph: 'holo' as const, run: () => { toggleCalmVisuals(); } },
  { id: 'comfort.performance', title: 'Performance mode', area: 'Comfort', subtitle: 'Less visual noise; meters at a low frame rate (⌥⌘P)', keywords: ['performance', 'perf', 'fast', 'noise', 'power'], glyph: 'tools' as const, run: () => { togglePerformanceMode(); } },
  { id: 'comfort.experimental', title: 'Experimental', area: 'Comfort', subtitle: 'Turn experimental visuals on or off: the folof shader graph, live feeds, the wilder looks', keywords: ['experimental', 'labs', 'shader', 'folof', 'beta'], glyph: 'holo' as const, run: () => { toggleExperimental(); } },
  { id: 'comfort.open', title: 'Comfort settings', area: 'Comfort', subtitle: 'Flashing, transparency, contrast (⌥⌘M)', keywords: ['accessibility', 'a11y', 'contrast', 'flashing', 'transparency'], glyph: 'tools' as const, run: () => { document.querySelector<HTMLButtonElement>('.rail .comfort-menu button')?.click(); } },
];

/** Puts the Performance mode toggle in the perf HUD's header slot. */
export function useComfortHud() {
  useEffect(() => addHudAction('perf-mode', () => <PerformanceToggle size="sm" shortcut={null} />), []);
  useEffect(() => addHudAction('experimental', () => <ExperimentalToggle variant="icon" size="sm" />), []);
}
