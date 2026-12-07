// MIDI learn in the browser: one listener on every MIDI input, opened only after someone asks to learn (the browser
// asks for MIDI access then). A learned CC moves its knob while that knob is on screen.
import { ccOf, ccToValue, createKnobPrefs, type KnobPrefs, type KnobSpec } from './knob';

const KEY = 'ozo.knobs.v1';
const G = globalThis as { __ozoKnobs?: { prefs: ReturnType<typeof createKnobPrefs>; setters: Map<string, { spec: KnobSpec; set: (v: number) => void }>; armed: string | null; listening: boolean; onLearn: ((key: string, cc: number) => void) | null } };
export const knobs = G.__ozoKnobs ??= {
  prefs: createKnobPrefs({
    load: (): KnobPrefs => { try { return { locked: [], cc: {}, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { locked: [], cc: {} }; } },
    save: (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* memory only */ } },
  }),
  setters: new Map(), armed: null, listening: false, onLearn: null,
};

function onMessage(e: { data: Uint8Array | null }) {
  const m = e.data && ccOf(e.data);
  if (!m) return;
  if (knobs.armed) { const k = knobs.armed; knobs.armed = null; knobs.prefs.learn(k, m.cc); knobs.onLearn?.(k, m.cc); return; }
  const key = knobs.prefs.keyForCc(m.cc);
  const t = key && knobs.setters.get(key);
  if (t) t.set(ccToValue(t.spec, m.value));
}

async function listen(): Promise<boolean> {
  if (knobs.listening) return true;
  const nav = navigator as Navigator & { requestMIDIAccess?: () => Promise<{ inputs: Map<string, { onmidimessage: unknown }>; onstatechange: unknown }> };
  if (!nav.requestMIDIAccess) return false;
  try {
    const access = await nav.requestMIDIAccess();
    const hook = () => { for (const i of access.inputs.values()) i.onmidimessage = onMessage; };
    hook(); access.onstatechange = hook;
    knobs.listening = true;
    return true;
  } catch { return false; }
}

/** Arm a knob: the next CC moved is mapped to it. Resolves false when this browser has no MIDI. */
export async function arm(key: string): Promise<boolean> { knobs.armed = key; return listen(); }
/** A knob on screen: CCs mapped to it move it. Returns the removal. Starts listening when the knob has a map. */
export function mount(key: string, spec: KnobSpec, set: (v: number) => void): () => void {
  knobs.setters.set(key, { spec, set });
  if (knobs.prefs.ccFor(key) !== undefined) void listen();
  return () => { if (knobs.setters.get(key)?.set === set) knobs.setters.delete(key); };
}
