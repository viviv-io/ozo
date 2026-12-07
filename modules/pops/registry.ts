// The shared pop registry. A pop is ozo's floating, dockable tool: a maia-ui DockWindow in the shell's one DockDeck
// (storage key 'ozo.dock.v1'; H hides every pop, Shift+H is the clean view). Any module registers its pop here once;
// PopsMount (mounted once in the shell, inside the DockDeck) renders every registered pop, and each one gets a command
// in the shortcut registry, so it opens from fetef (⌘K) and from any page. A pop's code loads only when it first opens.
//
//   pops.register({ id: 'dilid', title: 'dilid', line: 'Time stretch whatever is playing', load: () => import('./x') });
//   openPop('dilid');                       // or togglePop / foldPop
//
// No React and no shell imports here, so a module can register at import time and tests run in Bun.
import type { ComponentType } from 'react';
import { dockDeck, type DockSide } from 'maia-ui';
import type { CommandDef } from '../shortcuts/registry';

/** The shell's one deck (the same key as modules/dock). */
export const POPS_DECK = 'ozo.dock.v1';

/** What a pop's module gives when it loads. */
export interface PopModule {
  /** The pop's panel. */
  Body: ComponentType;
  /** The one-line strip shown when the pop is folded. Default: the pop's line. */
  Strip?: ComponentType;
  /** Called when the pop is closed (×, or a close command): stop its sound, put the mixer back. Not called on H. */
  close?: () => void;
}

/** A group of pops in the panel (an effect family). Ids are stable; the label is what is shown. */
export interface PopCategory { id: string; label: string; order: number }

export interface PopDef {
  /** DockWindow id; also the command id `pop.<id>`. Never change it once shipped (layouts are saved by id). */
  id: string;
  /** Header title (public names: "dusud · binaural", "dilid"). */
  title: string;
  /** One line on what it does, for fetef and the folded strip. */
  line: string;
  keywords?: readonly string[];
  /** The group it sits in inside the panel's list (effects: kerek's families, modules/fx/effects FAMILIES). `order` sorts the groups. */
  category?: PopCategory;
  /** Its icon in the pops panel: a ui/glyphs name or 'engine:<name>'. Default: the engine glyph named by the title's
   *  first word, if there is one, else the pop glyph. */
  glyph?: string;
  /** Where it docks the first time. */
  defaultSide?: DockSide;
  /** Docks itself here every time it opens (a keyboard belongs at the bottom); the player can still move it while it is open. */
  dockOnOpen?: DockSide;
  /** Loads the pop's code (a dynamic import), the first time it opens. */
  load: () => Promise<PopModule>;
}

/** A pop with its own DockWindow (not rendered by PopsMount: Capture, punup, lopol) listed in the pops panel too. */
export interface PopListing {
  /** Its DockWindow id in the shell's deck. */
  id: string;
  title: string;
  line: string;
  glyph?: string;
  keywords?: readonly string[];
  category?: PopCategory;
  /** The shortcut-registry command that toggles it, for its key in the panel (default `pop.<id>`). */
  command?: string;
}

type Listener = () => void;
interface PopState { defs: Map<string, PopDef>; aliases?: Map<string, string>; listings?: Map<string, PopListing>; subs: Set<Listener>; v: number }
const G = globalThis as unknown as { __ozoPops?: PopState };
const state: PopState = (G.__ozoPops ??= { defs: new Map(), subs: new Set(), v: 0 });
const aliases = (state.aliases ??= new Map<string, string>());
const listings = (state.listings ??= new Map<string, PopListing>());
const bump = () => { state.v++; for (const f of state.subs) f(); };

export const pops = {
  /** Add (or replace, on a hot update) a pop. Returns a function that removes it. */
  register(def: PopDef): () => void {
    state.defs.set(def.id, def);
    bump();
    return () => { if (state.defs.get(def.id) === def) { state.defs.delete(def.id); bump(); } };
  },
  all(): PopDef[] { return [...state.defs.values()]; },
  get(id: string): PopDef | undefined { return state.defs.get(pops.resolve(id)); },
  /** An old pop id that now opens another pop (a pop replaced by a bigger one). Not listed in fetef. */
  alias(from: string, to: string): void { aliases.set(from, to); bump(); },
  /** The pop id an id (or an alias) opens. */
  resolve(id: string): string { let x = id; for (let i = 0; i < 8 && aliases.has(x); i++) x = aliases.get(x)!; return x; },
  /** List a pop that has its own DockWindow in the pops panel (the registry's own pops are listed already). */
  listing(l: PopListing): () => void {
    listings.set(l.id, l);
    bump();
    return () => { if (listings.get(l.id) === l) { listings.delete(l.id); bump(); } };
  },
  /** Every pop the panel lists: the registry's, then the listed ones (an id in both counts once). */
  library(): PopListing[] {
    const out = new Map<string, PopListing>();
    for (const d of state.defs.values()) out.set(d.id, { id: d.id, title: d.title, line: d.line, glyph: d.glyph, keywords: d.keywords, category: d.category });
    for (const l of listings.values()) if (!out.has(l.id)) out.set(l.id, l);
    return [...out.values()];
  },
  subscribe(f: Listener): () => void { state.subs.add(f); return () => { state.subs.delete(f); }; },
  version: (): number => state.v,
};

const deck = () => dockDeck(POPS_DECK);
export const openPop = (id: string): void => deck().open(pops.resolve(id));
export const togglePop = (id: string): void => deck().toggle(pops.resolve(id));
export const foldPop = (id: string): void => deck().fold(pops.resolve(id));

/** One palette command per pop (fetef lists the shortcut registry): "Open the <title> pop". */
export function popCommands(defs: readonly PopDef[] = pops.all(), toggle: (id: string) => void = togglePop): CommandDef[] {
  return defs.map((d) => ({
    id: `pop.${d.id}`,
    label: `Open the ${d.title} pop`,
    description: `${d.line}. Opens or closes it on any page (H hides every pop).`,
    scope: 'global',
    group: 'Pops',
    keywords: ['pop', 'plugin', 'floating', 'tool', ...(d.keywords ?? [])],
    run: () => toggle(d.id),
  }));
}
