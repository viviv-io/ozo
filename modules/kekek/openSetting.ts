// "Open kekek when a controller connects": on by default, saved per machine. Pure (localStorage only), so the MIDI
// preferences and gigig can read it without loading kekek. connectClaimed: a cockpit's kekek auto-open is taking
// controller connects now (autoOpen.ts sets it), so gigig's own auto-open steps aside there.
const KEY = 'ozo.kekek.autoOpen';
type Listener = (on: boolean) => void;
const subs = new Set<Listener>();
let mem = true; // where there is no localStorage (tests, a refused store)
export const kekekOpenSetting = {
  get(): boolean { try { const v = globalThis.localStorage?.getItem(KEY); return v == null ? mem : v !== 'false'; } catch { return mem; } },
  set(on: boolean): void {
    mem = on;
    try { globalThis.localStorage?.setItem(KEY, on ? 'true' : 'false'); } catch { /* private mode */ }
    for (const f of [...subs]) f(on);
  },
  subscribe(f: Listener): () => void { subs.add(f); return () => { subs.delete(f); }; },
};

const G = globalThis as unknown as { __ozoMidiConnectClaim?: () => boolean };
export const connectClaimed = (): boolean => G.__ozoMidiConnectClaim?.() ?? false;
