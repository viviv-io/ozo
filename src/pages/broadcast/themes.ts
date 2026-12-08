// The six overlay themes as data (design-pass passes/stream-overlays, 6 Dec 2026): one renderer in overlay.ts draws
// all of them from these specs, so a theme is colours, panels, type, captions and where each piece sits, never its
// own drawing code. the owner's per-theme changes (accent, opacity, corners) are applied by themed().
// Every size is in 1080p pixels.
import type { Corner, OverlaySlot, ThemeCustom, ThemeId } from '../../../modules/broadcast/layout';
import { VIVIV_SPECTRUM } from 'maia-ui';

export type RGBA = [number, number, number, number];
export const { ecto: ECTO, violet: VIO, pink: PINK, amber: AMBER } = VIVIV_SPECTRUM;
export const SANS = '"Inter", "SF Pro Display", "Helvetica Neue", system-ui, sans-serif';
export const MONO = '"JetBrains Mono", "SF Mono", Menlo, ui-monospace, monospace';

export interface PanelSpec {
  fill: RGBA;
  stroke: string | null; strokeW: number; radius: number;
  /** spectrum-top: F's 2 px spectrum edge; stripes-left: C's spine; accent-left: E's gradient bar; none. */
  edge: 'spectrum-top' | 'stripes-left' | 'accent-left' | 'none';
  /** faint horizontal scanlines inside the panel (D) */
  scan: boolean;
  shadow: boolean;
}
export interface ThemeSpec {
  id: ThemeId;
  font: 'sans' | 'mono';
  accent: string;
  /** text inside panels: ink, and the quieter second line */
  ink: string; ink2: string;
  /** the live dot */
  live: string;
  /** null: no boxes (B), text sits on the scrim */
  panel: PanelSpec | null;
  /** phosphor glow on text (D) */
  glow: boolean;
  body: number;
  title: { size: number; weight: number; upper: boolean };
  /** captions: tracked (NOW PLAYING in accent), prompt (> now_playing), tab (a filled block), plain (quiet, spaced) */
  cap: 'tracked' | 'prompt' | 'tab' | 'plain';
  corners: Record<OverlaySlot, Corner>;
  /** F: everything on one timeline rail */
  rail: boolean;
  /** a bottom scrim, its strength (0: none) */
  scrim: number;
  /** E: a bottom ticker carrying the credit, steering and up next */
  ticker: boolean;
  /** D: faint scanlines over the whole frame */
  frameScan: boolean;
  bursts: { kind: 'bars' | 'dots' | 'glyphs'; glyphs?: string[] };
  poll: { kind: 'fill' | 'blocks' | 'lines'; fill: string; win: string | 'spectrum'; edge: boolean };
  /** a small live element in now playing: A's equaliser, C's VU rows, D's scope trace */
  nowExtra: 'none' | 'eq' | 'vu' | 'scope';
  /** rounded pills for steering and up next (A) */
  pill: boolean;
  card: { prefix: string; band: boolean };
}

const T = '#f6f6f3', T2 = 'rgba(246, 246, 243, 0.82)';
const base = { glow: false, body: 500, rail: false, scrim: 0, ticker: false, frameScan: false, nowExtra: 'none', pill: false, card: { prefix: '', band: false } } as const;

export const SPECS: Record<ThemeId, ThemeSpec> = {
  A: {
    ...base, id: 'A', font: 'sans', accent: ECTO, ink: T, ink2: T2, live: PINK,
    panel: { fill: [22, 22, 30, 0.72], stroke: 'rgba(255,255,255,0.18)', strokeW: 1.5, radius: 22, edge: 'none', scan: false, shadow: true },
    title: { size: 46, weight: 700, upper: false }, cap: 'tracked',
    corners: { ident: 'tr', nowPlaying: 'bl', credit: 'br', poll: 'tl' },
    bursts: { kind: 'dots' }, poll: { kind: 'fill', fill: 'rgba(124,243,255,0.30)', win: 'rgba(124,243,255,0.58)', edge: false },
    nowExtra: 'eq', pill: true,
  },
  B: {
    ...base, id: 'B', font: 'sans', accent: ECTO, ink: '#ffffff', ink2: 'rgba(255,255,255,0.84)', live: ECTO,
    panel: null, body: 300,
    title: { size: 46, weight: 500, upper: false }, cap: 'plain',
    corners: { ident: 'tl', nowPlaying: 'bl', credit: 'br', poll: 'br' },
    scrim: 0.78, bursts: { kind: 'glyphs', glyphs: ['+', '·'] }, poll: { kind: 'lines', fill: '#ffffff', win: ECTO, edge: false },
  },
  C: {
    ...base, id: 'C', font: 'sans', accent: ECTO, ink: '#17141d', ink2: 'rgba(23,20,29,0.75)', live: PINK,
    panel: { fill: [239, 230, 210, 1], stroke: null, strokeW: 0, radius: 6, edge: 'stripes-left', scan: false, shadow: true },
    title: { size: 40, weight: 800, upper: false }, cap: 'tracked',
    corners: { ident: 'tr', nowPlaying: 'bl', credit: 'br', poll: 'tl' },
    bursts: { kind: 'glyphs', glyphs: ['★', '♪', '★', '♫'] }, poll: { kind: 'fill', fill: 'rgba(150,70,120,0.45)', win: 'rgba(23,20,29,0.85)', edge: false },
    nowExtra: 'vu',
  },
  D: {
    ...base, id: 'D', font: 'mono', accent: ECTO, ink: ECTO, ink2: 'rgba(124,243,255,0.62)', live: ECTO,
    panel: { fill: [2, 6, 9, 0.8], stroke: 'accent-40', strokeW: 1.5, radius: 4, edge: 'none', scan: true, shadow: false },
    glow: true, body: 600,
    title: { size: 42, weight: 700, upper: false }, cap: 'prompt',
    corners: { ident: 'tr', nowPlaying: 'br', credit: 'bl', poll: 'tl' },
    frameScan: true, bursts: { kind: 'glyphs', glyphs: ['*', '+', '×', '·'] }, poll: { kind: 'blocks', fill: ECTO, win: 'accent-18', edge: false },
    nowExtra: 'scope', card: { prefix: '> ', band: false },
  },
  E: {
    ...base, id: 'E', font: 'sans', accent: ECTO, ink: T, ink2: ECTO, live: PINK,
    panel: { fill: [5, 5, 10, 0.9], stroke: null, strokeW: 0, radius: 0, edge: 'accent-left', scan: false, shadow: false },
    body: 700, title: { size: 56, weight: 900, upper: true }, cap: 'tab',
    corners: { ident: 'tr', nowPlaying: 'bl', credit: 'bl', poll: 'tl' },
    ticker: true, bursts: { kind: 'glyphs', glyphs: ['🔥', '💜', '🙌', '✨'] }, poll: { kind: 'fill', fill: 'rgba(124,243,255,0.30)', win: 'rgba(124,243,255,0.58)', edge: false },
    card: { prefix: '', band: true },
  },
  F: {
    ...base, id: 'F', font: 'sans', accent: ECTO, ink: T, ink2: T2, live: ECTO,
    panel: { fill: [7, 8, 14, 0.74], stroke: 'rgba(255,255,255,0.14)', strokeW: 1, radius: 10, edge: 'spectrum-top', scan: false, shadow: true },
    title: { size: 44, weight: 700, upper: false }, cap: 'tracked',
    corners: { ident: 'tr', nowPlaying: 'bl', credit: 'br', poll: 'tl' },
    rail: true, scrim: 0.62, bursts: { kind: 'bars' }, poll: { kind: 'fill', fill: 'rgba(169,155,255,0.34)', win: 'spectrum', edge: true },
  },
};

const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export const withAlpha = (h: string, a: number) => { const [r, g, b] = hex(h); return `rgba(${r},${g},${b},${a})`; };

/** A theme with the owner's customisation applied: the accent (D's phosphor follows it), panel opacity, corners. */
export function themed(id: ThemeId, c: ThemeCustom | undefined): ThemeSpec {
  const s = structuredClone(SPECS[id]);
  if (c?.accent) {
    const old = s.accent; s.accent = c.accent;
    if (s.ink === old) s.ink = c.accent;
    if (s.ink2.startsWith('rgba(124,243,255')) s.ink2 = withAlpha(c.accent, 0.62);
    if (s.ink2 === old) s.ink2 = c.accent;
    if (s.live === old) s.live = c.accent;
    s.poll.fill = s.poll.fill === old ? c.accent : s.poll.fill.replace('rgba(124,243,255', `rgba(${hex(c.accent).join(',')}`);
    if (s.poll.win !== 'spectrum') s.poll.win = s.poll.win.replace('rgba(124,243,255', `rgba(${hex(c.accent).join(',')}`);
  }
  if (s.panel && c?.opacity !== undefined) s.panel.fill = [s.panel.fill[0], s.panel.fill[1], s.panel.fill[2], s.panel.fill[3] * c.opacity];
  if (c?.corners) s.corners = { ...s.corners, ...c.corners };
  return s;
}
/** A colour in a spec: "accent-NN" is the accent at NN% (D's panel edge and winning row). */
export const colour = (s: ThemeSpec, v: string) => (v.startsWith('accent-') ? withAlpha(s.accent, Number(v.slice(7)) / 100) : v);
