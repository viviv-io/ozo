// "Open chord watch when a controller connects": on by default, saved per machine. Pure (localStorage only), so the
// MIDI preferences can show it without loading gigig.
const KEY = 'ozo.gigig.autoOpen';
type Listener = (on: boolean) => void;
const subs = new Set<Listener>();
let mem = true; // where there is no localStorage (tests, a refused store)
export const autoOpenSetting = {
  get(): boolean { try { const v = globalThis.localStorage?.getItem(KEY); return v == null ? mem : v !== 'false'; } catch { return mem; } },
  set(on: boolean): void {
    mem = on;
    try { globalThis.localStorage?.setItem(KEY, on ? 'true' : 'false'); } catch { /* private mode */ }
    for (const f of [...subs]) f(on);
  },
  subscribe(f: Listener): () => void { subs.add(f); return () => { subs.delete(f); }; },
};
