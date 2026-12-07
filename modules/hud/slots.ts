// Controls other modules put in the HUD's header (the comfort module's Performance mode toggle, first). A module calls
// addHudAction once; the HUD draws every action it has. No React state here, so any module can add without imports.
import type { ReactNode } from 'react';

const G = globalThis as { __ozoHudActions?: { list: Map<string, () => ReactNode>; subs: Set<() => void>; v: number } };
const s = G.__ozoHudActions ??= { list: new Map(), subs: new Set(), v: 0 };

/** Add (or replace) a header control by id. Returns its removal. */
export function addHudAction(id: string, render: () => ReactNode): () => void {
  s.list.set(id, render); s.v++; s.subs.forEach((f) => f());
  return () => { if (s.list.get(id) === render) { s.list.delete(id); s.v++; s.subs.forEach((f) => f()); } };
}
export const hudActions = {
  all: () => [...s.list.entries()],
  subscribe: (f: () => void) => { s.subs.add(f); return () => { s.subs.delete(f); }; },
  version: () => s.v,
};
