// folof's event bus: musical events any shader can follow, note by note. One bus per page (on globalThis), so the
// sequencer, the pocket sequencer's motion lane, the mess tool's punch-ins and the offline renderer's MIDI all post to
// the same place, and every folof graph on the page hears them.
//
// Times are in seconds on the poster's clock (the AudioContext's currentTime for live engines, song time for offline
// renders). The bus queues future events and releases each at its time, so a scheduled note lands on its frame.
import type { SequencerEvent } from '../sequencer';

export type FolofEvent =
  | { type: 'note'; at: number; engine: string; pitch: number; velocity: number; on: boolean }
  | { type: 'plock'; at: number; engine: string; param: string; value: number }
  /** The sequencer's motion lane: a step carrying a scene, colour, shape and/or intensity. */
  | { type: 'motion'; at: number; scene?: number; colour?: number; shape?: number; intensity?: number }
  /** The mess tool's punch-in moves: a stutter makes the visual stutter too. `rate` in Hz for stutters. */
  | { type: 'punch'; at: number; kind: string; on: boolean; rate?: number; amount?: number }
  | { type: 'section'; at: number; index: number; name?: string }
  | { type: 'tempo'; at: number; bpm: number; anchor?: number };

type Listener = (e: FolofEvent) => void;
interface Bus { queue: FolofEvent[]; subs: Set<Listener> }
const G = globalThis as unknown as { __folofEvents?: Bus };
const bus = (G.__folofEvents ??= { queue: [], subs: new Set() });

/** Post an event. Events at or before `now` go out at the next drain; future ones wait for their time. */
export function postEvent(e: FolofEvent): void {
  bus.queue.push(e);
  if (bus.queue.length > 4096) bus.queue.splice(0, bus.queue.length - 4096);
}

/** Release every event due by `now` (in time order) to the listeners. The runner calls this once a frame. */
export function drainEvents(now: number): FolofEvent[] {
  if (!bus.queue.length) return [];
  bus.queue.sort((a, b) => a.at - b.at);
  let i = 0; while (i < bus.queue.length && bus.queue[i]!.at <= now) i++;
  const due = bus.queue.splice(0, i);
  for (const e of due) for (const f of bus.subs) { try { f(e); } catch (err) { console.error('[folof events]', err); } }
  return due;
}

export function onFolofEvent(f: Listener): () => void { bus.subs.add(f); return () => { bus.subs.delete(f); }; }
export function clearEvents(): void { bus.queue.length = 0; }

/** Follow a shared sequencer (modules/sequencer): its notes, tempo and start become folof events. */
export function followSequencer(seq: { on(fn: (e: SequencerEvent) => void): () => void }, engine = 'seq'): () => void {
  return seq.on((e) => {
    if (e.type === 'note') {
      const n = e.event, who = n.target ?? e.source ?? engine;
      postEvent({ type: 'note', at: n.at, engine: who, pitch: n.note, velocity: n.velocity, on: true });
      postEvent({ type: 'note', at: n.off, engine: who, pitch: n.note, velocity: 0, on: false });
    } else if (e.type === 'tempo') postEvent({ type: 'tempo', at: e.at, bpm: e.bpm });
    else if (e.type === 'start') postEvent({ type: 'tempo', at: e.at, bpm: NaN, anchor: e.at });
  });
}

/** Follow the ozo motion bus (modules/kepek/motion.ts, BroadcastChannel 'ozo-motion'): welew's motion lane (scene,
 *  colour, shape, intensity), punup's punch-ins and nobon's transition position become folof events as they land. */
export async function followMotionBus(): Promise<() => void> {
  const { onMotion } = await import('../kepek/motion');
  return onMotion((m) => {
    const at = -Infinity; // delivered when due; released at the next frame
    if (m.kind === 'scene') postEvent({ type: 'motion', at, scene: Math.round(m.value * 7) });
    else if (m.kind === 'colour') postEvent({ type: 'motion', at, colour: Math.round(m.value * 7) });
    else if (m.kind === 'shape') postEvent({ type: 'motion', at, shape: Math.round(m.value * 7) });
    else if (m.kind === 'intensity') postEvent({ type: 'motion', at, intensity: m.value });
    else if (m.kind === 'punch') postEvent({ type: 'punch', at, kind: m.move ?? 'punch', on: m.value > 0, amount: m.value, rate: m.rate });
    else if (m.kind === 'transition') postEvent({ type: 'motion', at, intensity: m.value });
  }, { due: true });
}
