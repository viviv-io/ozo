// Opens the gigig pop when a MIDI controller is plugged in while MIDI is on (the hub's onConnect: once per plug-in,
// never for what was already there, never Push). Off with the MIDI preference "Open chord watch when a controller
// connects". Opening never moves keyboard focus: the deck only shows the window. One listener per page (globalThis),
// so hot updates and page changes don't add more.
import { midiHub } from '../keys/midiHub';
import { openPop } from '../pops/registry';
import { autoOpenSetting } from './openSetting';
import { connectClaimed } from '../kekek/openSetting';

export const GIGIG_ID = 'gigig';
const G = globalThis as unknown as { __ozoGigigAuto?: { off: () => void }; __ozoGigigLast?: { name: string; at: number } };

/** The last controller that opened gigig (for the pop's line "Opened for MPK mini"). */
export const lastConnect = (): { name: string; at: number } | null => G.__ozoGigigLast ?? null;

export function startAutoOpen(open: (id: string) => void = openPop): () => void {
  G.__ozoGigigAuto?.off();
  const off = midiHub().onConnect((d) => {
    // on the stream cockpit kekek opens instead (it names the chord too): one pop per plug-in
    if (!autoOpenSetting.get() || connectClaimed()) return;
    G.__ozoGigigLast = { name: d.name, at: Date.now() };
    open(GIGIG_ID);
  });
  G.__ozoGigigAuto = { off };
  return off;
}
