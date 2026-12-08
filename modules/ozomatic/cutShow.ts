// Beat-driven cut show: solo advances, occasional stutter bursts, and split/dissect layouts
// that rotate and shift several on-layers (looks / folof / stills) at once.
import { setCut, type Stack } from './stack';

export type CutLayout = 'solo' | 'split2' | 'split4';
export type CutShowMode = 'idle' | 'solo' | 'stutter' | 'split';

export interface CutShowState {
  mode: CutShowMode;
  layout: CutLayout;
  /** Layer ids currently on stage (1 for solo; 2 or 4 for split). */
  slots: string[];
  /** Which slot is the "focus" cut highlight (0..slots.length-1). */
  focus: number;
  /** 0..1 rotate of the split panes (CSS rotate / order shuffle phase). */
  rotateT: number;
  /** Horizontal shift phase for dissect (0..1). */
  shiftT: number;
  /** Remaining stutter hits (rapid solo flips). */
  stutterLeft: number;
  /** Bars / beats since last layout change (for occasional split / stutter). */
  sinceLayout: number;
  armed: boolean;
}

export function emptyCutShow(): CutShowState {
  return {
    mode: 'idle', layout: 'solo', slots: [], focus: 0,
    rotateT: 0, shiftT: 0, stutterLeft: 0, sinceLayout: 0, armed: false,
  };
}

/** On-layers eligible for cuts, in strip order. */
export function cuttableIds(stack: Stack): string[] {
  return stack.layers.filter((l) => l.on).map((l) => l.id);
}

/** Start the show when play begins: arm and solo the first (or current cut) layer. */
export function armCutShow(s: CutShowState, stack: Stack): { show: CutShowState; stack: Stack } {
  const ids = cuttableIds(stack);
  if (!ids.length) return { show: { ...emptyCutShow(), armed: true }, stack };
  const cur = stack.cutId && ids.includes(stack.cutId) ? stack.cutId : ids[0]!;
  return {
    show: {
      ...emptyCutShow(),
      armed: true,
      mode: 'solo',
      layout: 'solo',
      slots: [cur],
      focus: 0,
    },
    stack: setCut(stack, cur),
  };
}

export function disarmCutShow(s: CutShowState): CutShowState {
  return { ...s, armed: false, mode: 'idle', stutterLeft: 0 };
}

export interface CutDrive {
  onset: number;
  level: number;
  playing: boolean;
  dt: number;
  reduceMotion?: boolean;
  /** 0..1 chance bias for occasional events (tests inject). */
  roll?: number;
}

function nextId(ids: string[], cur: string | null): string {
  if (!ids.length) return cur ?? '';
  const i = cur ? ids.indexOf(cur) : -1;
  return ids[(i + 1) % ids.length]!;
}

function pickSlots(ids: string[], n: number, start: string | null): string[] {
  if (!ids.length) return [];
  const i0 = start && ids.includes(start) ? ids.indexOf(start) : 0;
  const out: string[] = [];
  for (let k = 0; k < Math.min(n, ids.length); k++) out.push(ids[(i0 + k) % ids.length]!);
  // pad by cycling if fewer on-layers than panes
  while (out.length < n && ids[0]) out.push(ids[out.length % ids.length]!);
  return out;
}

function rotateSlots(slots: string[]): string[] {
  if (slots.length < 2) return slots;
  return [...slots.slice(1), slots[0]!];
}

function shiftSlots(slots: string[], dir: 1 | -1): string[] {
  if (slots.length < 2) return slots;
  if (dir < 0) return [slots[slots.length - 1]!, ...slots.slice(0, -1)];
  return rotateSlots(slots);
}

/** Advance cut show from audio. Returns new show + stack cutId sync. */
export function stepCutShow(show: CutShowState, stack: Stack, d: CutDrive): { show: CutShowState; stack: Stack } {
  const ids = cuttableIds(stack);
  if (!d.playing || !show.armed || !ids.length) {
    return { show: d.playing ? show : disarmCutShow(show), stack };
  }

  const slow = d.reduceMotion ? 0.35 : 1;
  let next: CutShowState = {
    ...show,
    slots: show.slots.filter((id) => ids.includes(id)),
    rotateT: Math.max(0, show.rotateT - d.dt * 1.4 * slow),
    shiftT: Math.max(0, show.shiftT - d.dt * 1.2 * slow),
    sinceLayout: show.sinceLayout + d.dt * slow,
  };
  if (!next.slots.length) {
    next.slots = [ids[0]!];
    next.focus = 0;
    next.mode = 'solo';
    next.layout = 'solo';
  }

  const roll = d.roll ?? Math.random();
  const hard = d.onset > 0.72;
  const beat = d.onset > 0.38;

  // Stutter burst: rapid solo flips
  if (next.mode === 'stutter' && next.stutterLeft > 0) {
    if (beat || d.onset > 0.2) {
      const cur = next.slots[next.focus] ?? stack.cutId;
      const nid = nextId(ids, cur);
      next = {
        ...next,
        slots: [nid],
        layout: 'solo',
        focus: 0,
        stutterLeft: next.stutterLeft - 1,
        mode: next.stutterLeft - 1 <= 0 ? 'solo' : 'stutter',
      };
      return { show: next, stack: setCut(stack, nid) };
    }
    return { show: next, stack };
  }

  // Occasional stutter on a slam after some time in solo
  if (hard && next.mode === 'solo' && next.sinceLayout > 2.5 && roll < 0.28) {
    const hits = d.reduceMotion ? 2 : 4 + Math.floor(roll * 3);
    const cur = next.slots[0] ?? ids[0]!;
    const nid = nextId(ids, cur);
    next = {
      ...next,
      mode: 'stutter',
      layout: 'solo',
      slots: [nid],
      focus: 0,
      stutterLeft: hits,
      sinceLayout: 0,
    };
    return { show: next, stack: setCut(stack, nid) };
  }

  // Occasional split / dissect (multiple looks at once)
  if (hard && next.mode !== 'split' && next.sinceLayout > 4 && roll > 0.55 && roll < 0.82 && ids.length >= 2) {
    const layout: CutLayout = ids.length >= 4 && roll > 0.7 ? 'split4' : 'split2';
    const n = layout === 'split4' ? 4 : 2;
    const slots = pickSlots(ids, n, stack.cutId);
    next = {
      ...next,
      mode: 'split',
      layout,
      slots,
      focus: 0,
      rotateT: 1,
      shiftT: 0.6,
      sinceLayout: 0,
    };
    return { show: next, stack: setCut(stack, slots[0]!) };
  }

  // While split: rotate / shift panes on the beat; slam may collapse back to solo
  if (next.mode === 'split') {
    if (hard && next.sinceLayout > 3.5 && roll < 0.35) {
      const solo = next.slots[next.focus] ?? next.slots[0]!;
      next = { ...next, mode: 'solo', layout: 'solo', slots: [solo], focus: 0, sinceLayout: 0 };
      return { show: next, stack: setCut(stack, solo) };
    }
    if (beat) {
      const rotate = roll > 0.45;
      const slots = rotate ? rotateSlots(next.slots) : shiftSlots(next.slots, roll > 0.25 ? 1 : -1);
      next = {
        ...next,
        slots,
        focus: (next.focus + 1) % Math.max(1, slots.length),
        rotateT: rotate ? 1 : next.rotateT,
        shiftT: rotate ? next.shiftT : 1,
      };
      return { show: next, stack: setCut(stack, slots[next.focus]!) };
    }
    return { show: next, stack };
  }

  // Solo: advance cut on the beat
  if (beat && next.mode === 'solo') {
    const cur = next.slots[0] ?? stack.cutId;
    const nid = nextId(ids, cur);
    next = { ...next, slots: [nid], focus: 0 };
    return { show: next, stack: setCut(stack, nid) };
  }

  // Keep stack cutId aligned
  const want = next.slots[next.focus] ?? next.slots[0] ?? null;
  return { show: next, stack: want && stack.cutId !== want ? setCut(stack, want) : stack };
}

/** Pane geometry for CSS grid / transforms (pure). */
export function cutPaneStyle(
  layout: CutLayout,
  index: number,
  count: number,
  rotateT: number,
  shiftT: number,
): { gridArea?: string; transform: string; zIndex: number } {
  if (layout === 'solo' || count <= 1) {
    return { transform: 'none', zIndex: 1 };
  }
  const areas2 = ['1 / 1 / 2 / 2', '1 / 2 / 2 / 3'];
  const areas4 = ['1 / 1 / 2 / 2', '1 / 2 / 2 / 3', '2 / 1 / 3 / 2', '2 / 2 / 3 / 3'];
  const area = layout === 'split4' ? areas4[index % 4] : areas2[index % 2];
  const rot = (1 - rotateT) * 0 + rotateT * (index % 2 === 0 ? -8 : 8);
  const shift = shiftT * (index % 2 === 0 ? -6 : 6);
  return {
    gridArea: area,
    transform: `translateX(${shift}%) rotate(${rot}deg) scale(${0.96 + (1 - rotateT) * 0.04})`,
    zIndex: 1 + (index === 0 ? 1 : 0),
  };
}
