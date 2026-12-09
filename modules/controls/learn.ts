// MIDI learn in the browser, on the page's one MIDI input. A learned CC moves its knob while that knob is on screen.
// A pot (the MicroFreak, a MiniLab fader) sets the value. An endless encoder (a MiniLab knob in User mode) steps it,
// so the first click does not jump the control to 0 or to full.
import { midiHub } from '../keys/midiHub';
import { bindingFrom, ccDelta, ccOf, ccToValue, createKnobPrefs, nudge, type CcBinding, type KnobPrefs, type KnobSpec } from './knob';

interface Slot { spec: KnobSpec; set: (v: number) => void; get?: () => number }
interface Grab { key: string; cc: number; ch: number; device: string; values: number[] }

const KEY = 'ozo.knobs.v1';
const G = globalThis as { __ozoKnobs?: { prefs: ReturnType<typeof createKnobPrefs>; setters: Map<string, Slot>; armed: string | null; unsub: (() => void) | null; watching: boolean; onLearn: ((key: string, cc: number) => void) | null; grab: Grab | null; timer: ReturnType<typeof setTimeout> | null } };
export const knobs = G.__ozoKnobs ??= {
  prefs: createKnobPrefs({
    load: (): KnobPrefs => { try { return { locked: [], cc: {}, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { locked: [], cc: {} }; } },
    save: (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* memory only */ } },
  }),
  setters: new Map(), armed: null, unsub: null, watching: false, onLearn: null, grab: null, timer: null,
};
knobs.grab ??= null; knobs.timer ??= null; knobs.unsub ??= null; knobs.watching ??= false;

function commit(): void {
  const g = knobs.grab;
  knobs.grab = null; knobs.timer = null;
  if (!g || knobs.armed !== g.key) return;
  knobs.armed = null;
  const b = bindingFrom(g.values, g.cc, g.ch, g.device);
  knobs.prefs.learn(g.key, b);
  knobs.onLearn?.(g.key, b.cc);
}

function apply(slot: Slot, b: CcBinding, value: number): void {
  const cur = slot.get?.() ?? slot.spec.default;
  slot.set(b.mode === 'rel' ? nudge(slot.spec, cur, ccDelta(value, b.rel ?? 'center')) : ccToValue(slot.spec, value));
}

function onMessage(data: Uint8Array, input: { id: string; name: string }): void {
  const m = ccOf(data);
  if (!m) return;
  if (knobs.armed) {
    const device = input.name || 'MIDI';
    if (!knobs.grab) knobs.grab = { key: knobs.armed, cc: m.cc, ch: m.channel, device, values: [] };
    if (knobs.grab.cc !== m.cc || knobs.grab.device !== device) return;
    knobs.grab.values.push(m.value);
    if (knobs.timer) clearTimeout(knobs.timer);
    knobs.timer = setTimeout(commit, 320);
    return;
  }
  const key = knobs.prefs.keyFor(m.cc, input.name, m.channel);
  const t = key && knobs.setters.get(key);
  const b = key ? knobs.prefs.bindingFor(key) : undefined;
  if (t && b) apply(t, b, m.value);
}

/** Subscribe once MIDI is on. Does not turn MIDI on by itself: a saved map waits until the page is already listening. */
function follow(): void {
  const hook = () => {
    if (knobs.unsub || midiHub().get().state !== 'on') return;
    knobs.unsub = midiHub().listen(onMessage);
  };
  if (!knobs.watching) { knobs.watching = true; midiHub().watch(hook); }
  hook();
}

/** Arm a knob: the next control moved is mapped to it. Turns MIDI on, and resolves false when this browser has no MIDI. */
export async function arm(key: string): Promise<boolean> {
  knobs.armed = key;
  knobs.grab = null;
  if (knobs.timer) { clearTimeout(knobs.timer); knobs.timer = null; }
  follow();
  try { await midiHub().enable(); } catch { return false; }
  return midiHub().get().state === 'on';
}

/** A knob on screen: CCs mapped to it move it. `get` is its current value, so an encoder steps from there. */
export function mount(key: string, spec: KnobSpec, set: (v: number) => void, get?: () => number): () => void {
  knobs.setters.set(key, { spec, set, get });
  if (knobs.prefs.ccFor(key) !== undefined) follow();
  return () => { if (knobs.setters.get(key)?.set === set) knobs.setters.delete(key); };
}
