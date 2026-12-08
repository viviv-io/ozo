// Opens the kekek pop when a MIDI controller is plugged in (8 Dec 2026, the owner: "plug my midi controller in and have
// the keyboard pop pop up"), on the Streams cockpit and its Pop out only: the cockpit starts it while it is open. The
// hub's onConnect fires once per plug-in while MIDI is on (never for what was there already, never Push 2). The setting
// "Open kekek when a controller connects" is on by default, saved per machine (the cockpit and the MIDI preferences
// show it). While it runs it claims the connect, so gigig's own auto-open stays shut on the cockpit (kekek names the
// chord already). Opening never moves keyboard focus.
import { midiHub, type MidiHub } from '../keys/midiHub';
import { openPop } from '../pops/registry';
import { KEKEK_ID } from './pop';
import { kekekOpenSetting } from './openSetting';

export { kekekOpenSetting };

const G = globalThis as unknown as { __ozoKekekAuto?: { off: () => void; n: number }; __ozoMidiConnectClaim?: () => boolean };

/** Starts opening kekek on each controller plug-in; returns the stop (the cockpit calls it as it closes). Nested starts
 *  (the Streams page and its Pop out in one tab) share one listener. */
export function startKekekAutoOpen(open: (id: string) => void = openPop, hub: Pick<MidiHub, 'onConnect'> = midiHub()): () => void {
  const cur = G.__ozoKekekAuto;
  if (cur) { cur.n++; return once(() => release()); }
  const off = hub.onConnect(() => { if (kekekOpenSetting.get()) open(KEKEK_ID); });
  G.__ozoKekekAuto = { off, n: 1 };
  G.__ozoMidiConnectClaim = () => kekekOpenSetting.get();
  return once(() => release());
}
function release() {
  const cur = G.__ozoKekekAuto; if (!cur) return;
  if (--cur.n > 0) return;
  cur.off(); G.__ozoKekekAuto = undefined; G.__ozoMidiConnectClaim = undefined;
}
const once = (f: () => void) => { let done = false; return () => { if (!done) { done = true; f(); } }; };
