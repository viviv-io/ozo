// A beleb with no sound of its own: it keeps a BelebState and reports every change, for an EQ that plays somewhere
// else (the stream's master and engine strips, 8 Dec 2026). BelebEditor drives it like a real BelebNode; pair it with
// the editor's `remote` mode (no analyser, no bypass, no page keys), since there is nothing here to listen to.
import { EMPTY_STATE, type Band, type BelebState, type PhaseMode } from './design';
import type { BelebNode } from './node';

/** Apply one editor call to a state (pure; exported for tests). */
export const withBand = (s: BelebState, b: Band): BelebState =>
  ({ ...s, bands: s.bands.some((x) => x.id === b.id) ? s.bands.map((x) => (x.id === b.id ? b : x)) : [...s.bands, b] });
export const withoutBand = (s: BelebState, id: number): BelebState => ({ ...s, bands: s.bands.filter((x) => x.id !== id) });

export function createStateNode(initial: BelebState | undefined, onChange: (s: BelebState) => void): BelebNode {
  let state: BelebState = structuredClone(initial ?? { ...EMPTY_STATE, bands: [] });
  const set = (s: BelebState) => { state = s; onChange(structuredClone(s)); };
  const none = null as never;
  return {
    input: none, output: none, keyInput: none,
    ready: Promise.resolve(),
    latency: 0, tail: 0,
    load: (s) => set(structuredClone(s)),
    save: () => structuredClone(state),
    setBand: (b) => set(withBand(state, b)),
    removeBand: (id) => set(withoutBand(state, id)),
    setMode: (mode: PhaseMode) => set({ ...state, mode }),
    setAutoGain: (autoGain) => set({ ...state, autoGain }),
    setOutDb: (outDb) => set({ ...state, outDb }),
    setKey: () => {},
    setBypass: () => {},
    bypassed: false,
    setMeterRate: () => {},
    analysers: () => { throw new Error('a remote beleb has no analysers'); },
    on: () => () => {},
    dispose: () => {},
  };
}
