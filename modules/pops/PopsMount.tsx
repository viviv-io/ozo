// Renders every registered pop (registry.ts) as a maia-ui DockWindow, and adds their commands to the shortcut
// registry (so fetef finds them). Mount once, inside the shell's DockDeck (src/ui/Helpers.tsx, beside CaptureDock), or
// inside a demo page's own DockDeck. A pop's code loads the first time it opens; closing it (×) calls its close().
import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DockWindow, useDockDeck } from 'maia-ui';
import { useShortcuts } from '../shortcuts';
import { popCommands, pops, type PopDef, type PopModule } from './registry';
import './pops.css';

// Loaded pop modules, kept across hot updates of this file.
const G = globalThis as unknown as { __ozoPopModules?: Map<string, PopModule> };
const loaded = (G.__ozoPopModules ??= new Map<string, PopModule>());

function PopWindow({ def }: { def: PopDef }) {
  const deck = useDockDeck();
  const d = useSyncExternalStore(deck?.subscribe ?? (() => () => {}), deck?.get ?? (() => null));
  const open = !!deck && deck.item(def.id).open;
  const [mod, setMod] = useState<PopModule | null>(() => loaded.get(def.id) ?? null);
  const was = useRef(open);
  const modRef = useRef(mod); modRef.current = mod;
  useEffect(() => {
    if (!open || mod) return;
    let live = true;
    def.load().then((m) => { loaded.set(def.id, m); if (live) setMod(m); }, (e: unknown) => console.warn(`pop ${def.id} did not load`, e));
    return () => { live = false; };
  }, [open, mod, def]);
  useEffect(() => {
    if (was.current && !open) (modRef.current ?? loaded.get(def.id))?.close?.();
    if (!was.current && open && def.dockOnOpen && deck && deck.item(def.id).side !== def.dockOnOpen) deck.set(def.id, { side: def.dockOnOpen });
    was.current = open;
  }, [open, def.id, def.dockOnOpen, deck]);
  void d;
  const Strip = mod?.Strip;
  return (
    <DockWindow id={def.id} title={def.title} defaultSide={def.defaultSide ?? 'panel'} className={`pop pop-${def.id}`}
      strip={Strip ? <Strip /> : <span className="pop-strip">{def.line}</span>}>
      {mod ? <Suspense fallback={<p className="pop-dim">Loading…</p>}><mod.Body /></Suspense> : <p className="pop-dim">Loading…</p>}
    </DockWindow>
  );
}

export function PopsMount() {
  useSyncExternalStore(pops.subscribe, pops.version, pops.version);
  const reg = useShortcuts();
  const defs = pops.all();
  const key = defs.map((d) => d.id).join(',');
  useEffect(() => reg.register(popCommands(defs)), [reg, key]);
  return <>{defs.map((d) => <PopWindow key={d.id} def={d} />)}</>;
}
