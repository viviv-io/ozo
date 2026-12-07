// senes's layout: one view, or Session and Arrangement split side by side or stacked (a divider, swap), plus the
// detail area (the selected track's device and clip) under them. Pure state and keys; saved per machine.
export type Pane = 'session' | 'arrangement';
export interface DawLayout {
  /** The view shown when not split. */
  view: Pane;
  split: boolean;
  orientation: 'row' | 'column';
  /** The first pane's share of the split. */
  ratio: number;
  /** Arrangement first instead of Session. */
  swapped: boolean;
  /** The detail area under the views. */
  detail: boolean;
  /** The views' share above the detail area. */
  detailRatio: number;
  /** The pane that has keyboard focus in a split (F6 moves it). */
  focus: Pane;
}

export const DEFAULT_LAYOUT: DawLayout = { view: 'session', split: false, orientation: 'column', ratio: 0.5, swapped: false, detail: false, detailRatio: 0.72, focus: 'session' };
export const LAYOUT_KEY = 'ozo.daw.layout';

const clamp = (r: unknown, lo: number, hi: number, d: number) => (typeof r === 'number' && Number.isFinite(r) ? Math.min(hi, Math.max(lo, r)) : d);

/** A saved layout, checked field by field (anything odd falls back to the default). */
export function parseLayout(json: string | null | undefined): DawLayout {
  let o: Partial<Record<keyof DawLayout, unknown>> = {};
  try { o = json ? JSON.parse(json) : {}; } catch { o = {}; }
  if (!o || typeof o !== 'object') o = {};
  const pane = (v: unknown, d: Pane): Pane => (v === 'session' || v === 'arrangement' ? v : d);
  return {
    view: pane(o.view, DEFAULT_LAYOUT.view),
    split: o.split === true,
    orientation: o.orientation === 'row' ? 'row' : 'column',
    ratio: clamp(o.ratio, 0.15, 0.85, 0.5),
    swapped: o.swapped === true,
    detail: o.detail === true,
    detailRatio: clamp(o.detailRatio, 0.3, 0.9, DEFAULT_LAYOUT.detailRatio),
    focus: pane(o.focus, 'session'),
  };
}

export type LayoutAction =
  | { t: 'view'; view: Pane }
  | { t: 'toggleSplit' }
  | { t: 'orientation' }
  | { t: 'swap' }
  | { t: 'ratio'; ratio: number }
  | { t: 'detail' }
  | { t: 'detailRatio'; ratio: number }
  | { t: 'focusNext' };

export function layoutReducer(l: DawLayout, a: LayoutAction): DawLayout {
  switch (a.t) {
    case 'view': return { ...l, view: a.view, split: false, focus: a.view };
    case 'toggleSplit': return { ...l, split: !l.split, focus: l.view };
    case 'orientation': return { ...l, orientation: l.orientation === 'row' ? 'column' : 'row' };
    case 'swap': return { ...l, swapped: !l.swapped, ratio: 1 - l.ratio };
    case 'ratio': return { ...l, ratio: clamp(a.ratio, 0.15, 0.85, l.ratio) };
    case 'detail': return { ...l, detail: !l.detail };
    case 'detailRatio': return { ...l, detailRatio: clamp(a.ratio, 0.3, 0.9, l.detailRatio) };
    case 'focusNext': return l.split ? { ...l, focus: l.focus === 'session' ? 'arrangement' : 'session' } : l;
  }
}

/** The panes in order, first to second. */
export const panesOf = (l: DawLayout): [Pane, Pane] => (l.swapped ? ['arrangement', 'session'] : ['session', 'arrangement']);

// The keys for all of this live in keys.ts (senes's keymap on ozo's shortcut registry).
