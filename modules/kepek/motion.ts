// The motion bus: visual events (scene, colour, shape, intensity) that a sequencer sends in time with its notes, so a
// shader or Holo look can follow the notes and not only the audio. Portable and tiny: listeners on globalThis (one bus
// per page, kept across hot updates), plus a BroadcastChannel ('ozo-motion') so another tab or the Holo window hears
// it too. Events carry the time they should land (performance.now() ms); `onMotion(fn, { due: true })` waits for it.
// Also carried (added for folof, the shader graph): 'punch' (a punch-in move from the mess tool punup: value = amount,
// 0 ends it; `move` names it, `rate` in Hz for stutters) and 'transition' (nobon's one-knob transition position, 0..1).
export type MotionKind = 'scene' | 'colour' | 'shape' | 'intensity' | 'punch' | 'transition';

export interface MotionEvent {
  kind: MotionKind;
  /** 0..1: which scene, colour or shape along its range; or how strong for intensity. */
  value: number;
  /** When it should land, performance.now() ms. */
  due: number;
  /** Who sent it ('kepek', a lane id). */
  from: string;
  /** Musical place, for listeners that keep their own clock. */
  beat?: number;
  /** 'punch' only: the move ('stutter', 'tapestop', 'reverse', ...). */
  move?: string;
  /** 'punch' only: stutter rate in Hz. */
  rate?: number;
}

type Fn = (e: MotionEvent) => void;
const G = globalThis as unknown as { __ozoMotion?: { fns: Set<Fn>; ch: BroadcastChannel | null } };

function bus() {
  if (!G.__ozoMotion) {
    let ch: BroadcastChannel | null = null;
    try { ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ozo-motion') : null; } catch { ch = null; }
    const b = (G.__ozoMotion = { fns: new Set<Fn>(), ch });
    if (ch) ch.onmessage = (m: MessageEvent<MotionEvent>) => { for (const fn of b.fns) fn(m.data); };
  }
  return G.__ozoMotion;
}

/** Send an event to every listener on this page and in other tabs. */
export function publishMotion(e: MotionEvent): void {
  const b = bus();
  for (const fn of b.fns) fn(e);
  try { b.ch?.postMessage(e); } catch { /* closed */ }
}

/** Listen. With `due`, each event is delivered when it should land (a timer), not when it was sent. */
export function onMotion(fn: Fn, o: { due?: boolean } = {}): () => void {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const wrap: Fn = o.due ? (e) => {
    const ms = e.due - performance.now();
    if (ms <= 1) { fn(e); return; }
    const id = setTimeout(() => { timers.delete(id); fn(e); }, ms);
    timers.add(id);
  } : fn;
  bus().fns.add(wrap);
  return () => { bus().fns.delete(wrap); for (const id of timers) clearTimeout(id); };
}
