// The pops panel (7 Dec 2026, the owner: a right side panel for pops; design pass ozo-pops-panel, variant C "Glyph strip"):
// a slim strip of glyph launchers always at the right edge (maia-ui GlyphStrip), and beside it, opened by its Library
// button, Option+O or any pop, the panel (maia-ui SidePanel; a bottom sheet on a phone, which has no strip). Pops dock
// INTO the panel (a maia-ui PanelDock: stacked, or as tabs), under them the library of every pop from the registry
// (pops.library()) with pins, a search, and the way into the toolbag. A pop can still be moved out (its header's Move
// menu) to any edge or floating. Open state, width, pins and where each pop sits are kept per machine.
// Opens and closes with the droplet motion (open-and-close pass, pick B), a 120 ms fade under Reduce Motion; a quiet
// pluck with it only when switched on (panelSound, off by default). Escape closes the panel and nothing else.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Chip, ChipRow, Collapsible, GlyphStrip, GlyphStripButton, GlyphStripGap, IconButton, Kbd, LauncherList, LauncherRow, PanelDock, SearchField, SidePanel, STRIP_WIDTH, pageLayout, sidePanel, useDockDeck } from 'maia-ui';
import { Glyph } from '../../src/ui/glyphs';
import { engineByName } from '../../src/brand/engine-icons';
import { shortcuts, useShortcuts } from '../shortcuts';
import { CATEGORIES_KEY, COLLAPSED_KEY, PINS_KEY, SIDE_KEY, TOOLBAG_LABEL, categoryChips, moveDockToPanel, popGlyph, popRows, popSections, readIds, readPins, toggleId, togglePin } from './library';
import { panelSound } from './panelSound';
import { POPS_DECK, pops } from './registry';

export const popsPanel = () => sidePanel(SIDE_KEY, { open: false, width: 340 });
export const POPS_PANEL_KEYS = ['Alt+o'] as const;
/** DockDeck's `library`: the ☰ in a docked zone's bar opens this panel (and gives the deck its 'panel' side). */
export const POPS_LIBRARY = { label: 'Open the pops panel', onOpen: () => popsPanel().open() } as const;

// Once per machine: pops saved somewhere else on the screen move into the panel (they can be moved out again).
const MOVED_KEY = 'ozo.pops.inPanel.v1';
export function movePopsIntoPanel(ids: readonly string[], storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): boolean {
  if (!storage || storage.getItem(MOVED_KEY)) return false;
  const next = moveDockToPanel(storage.getItem(POPS_DECK), ids);
  if (next) storage.setItem(POPS_DECK, next);
  storage.setItem(MOVED_KEY, '1');
  return !!next;
}

function usePins(): [string[], (id: string) => void] {
  const [pins, setPins] = useState<string[]>(() => (typeof localStorage === 'undefined' ? [] : readPins(localStorage.getItem(PINS_KEY))));
  const flip = (id: string) => setPins((p) => { const n = togglePin(p, id); try { localStorage.setItem(PINS_KEY, JSON.stringify(n)); } catch { /* memory only */ } return n; });
  return [pins, flip];
}

/** A list of ids kept per machine (collapsed effect groups, chosen category chips). */
function useSavedIds(key: string): [string[], (id: string) => void, () => void] {
  const [ids, setIds] = useState<string[]>(() => (typeof localStorage === 'undefined' ? [] : readIds(localStorage.getItem(key))));
  const save = (n: string[]) => { try { localStorage.setItem(key, JSON.stringify(n)); } catch { /* memory only */ } return n; };
  return [ids, (id) => setIds((p) => save(toggleId(p, id))), () => setIds(save([]))];
}

/** The strip and the panel, mounted once in the shell (inside its DockDeck). */
/** `rail: false` leaves out the glyph strip at the right edge (a page that offers the pops elsewhere: starfield's
 *  Streams page has them in its mixer console); the panel itself still opens from its key and fetef. */
export function PopsPanel({ openSheet, sheetChord, rail = true }: { openSheet: () => void; sheetChord?: string; rail?: boolean }) {
  const panel = popsPanel();
  const deck = useDockDeck();
  const reg = useShortcuts();
  useSyncExternalStore(pops.subscribe, pops.version, pops.version);
  const d = useSyncExternalStore(deck?.subscribe ?? (() => () => {}), deck?.get ?? (() => null), deck?.get ?? (() => null));
  const p = useSyncExternalStore(panel.subscribe, panel.get, panel.get);
  const [q, setQ] = useState('');
  const [pins, flip] = usePins();
  const [collapsed, flipCollapsed] = useSavedIds(COLLAPSED_KEY);
  const [cats, flipCat, clearCats] = useSavedIds(CATEGORIES_KEY);
  const [sound, setSound] = useState(panelSound.enabled);
  const moved = useRef(false);

  useEffect(() => reg.register({
    id: 'pops.panel', label: 'Pops panel', description: 'Open or close the pops panel at the right edge: every pop with its glyph and key, pins, search, and the toolbag',
    scope: 'global', group: 'Pops', keys: POPS_PANEL_KEYS, keywords: ['pops', 'library', 'side panel', 'marketplace', 'toolbag', 'plugins', 'tools'], run: () => panel.toggle(),
  }), [reg, panel]);

  // a pop opening that lives in the panel opens the panel too (a key, fetef, or a launcher)
  const dockedOpen = deck && d ? Object.entries(pageLayout(d, deck.page()).items).filter(([, it]) => it.open && it.side === 'panel').map(([id]) => id) : [];
  const was = useRef<string[]>(dockedOpen);
  useEffect(() => {
    if (!d || d.hidden || d.clean) { was.current = dockedOpen; return; }
    if (dockedOpen.some((id) => !was.current.includes(id)) && !panel.get().open) panel.open();
    was.current = dockedOpen;
  }, [dockedOpen.join(','), d?.hidden, d?.clean]); // eslint-disable-line react-hooks/exhaustive-deps

  // saved layouts: once, move the pops into the panel
  useEffect(() => { if (!moved.current) { moved.current = true; movePopsIntoPanel(pops.library().map((x) => x.id)); } }, []);

  // the quiet sound, when switched on
  const prevOpen = useRef(p.open);
  useEffect(() => { if (prevOpen.current !== p.open) panelSound.play(p.open); prevOpen.current = p.open; }, [p.open]);

  // Escape closes the panel when focus is on the strip or nowhere (inside the panel, the SidePanel itself does it)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !panel.get().open) return;
      const a = document.activeElement;
      const onStrip = !!a?.closest?.('.glyph-strip');
      const nowhere = !a || a === document.body || a === document.documentElement;
      if (onStrip || (nowhere && !document.querySelector('[role="dialog"], [role="menu"]'))) { e.preventDefault(); panel.close(); }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [panel]);

  const all = pops.library();
  const sections = popSections(all, pins, { query: q, categories: cats });
  const chips = categoryChips(all, pins, q, cats);
  const isOpen = (id: string) => !!deck && !!d && deck.item(id).open && !d.hidden && !d.clean;
  const chordOf = (id: string, command?: string) => shortcuts.keysOf(command ?? `pop.${id}`)[0];
  const toggle = (id: string) => { if (!deck) return; if (d?.hidden || d?.clean) deck.toggleAll(); deck.toggle(pops.resolve(id)); };
  const market = () => { location.hash = '#/market'; };
  const glyphOf = (x: (typeof all)[number]) => popGlyph(x, (n) => !!engineByName(n));
  const flipSound = () => { const on = !sound; panelSound.set(on); setSound(on); if (on) panelSound.play(true); };

  return (
    <>
      {rail && <GlyphStrip label="Pops">
        {popRows(all, pins).map((x) => (
          <GlyphStripButton key={x.id} icon={<Glyph name={glyphOf(x)} size={18} />} label={x.title} chord={chordOf(x.id, x.command)} on={isOpen(x.id)} onClick={() => toggle(x.id)} />
        ))}
        <GlyphStripGap />
        <GlyphStripButton icon={<Glyph name="docs" size={18} />} label="Cheat sheet" chord={sheetChord} onClick={openSheet} />
        <GlyphStripButton icon={<Glyph name="library" size={18} />} label="Library" chord={POPS_PANEL_KEYS[0]} on={p.open} onClick={() => panel.toggle()} />
        <GlyphStripButton icon={<Glyph name="market" size={18} />} label={TOOLBAG_LABEL} onClick={market} />
      </GlyphStrip>}
      <SidePanel store={panel} label="Pops" className="pops-panel" inset={rail ? STRIP_WIDTH : 0} originY={Math.max(24, 8 + 34 * Math.max(1, all.length) + 40)}
        title={<span className="pops-panel-title"><Glyph name="pop" size={14} /> Pops</span>}
        tools={<>
          <IconButton aria-label={`Panel sounds: ${sound ? 'on' : 'off'}`} aria-pressed={sound} title={`Quiet sounds as it opens and closes (${sound ? 'on' : 'off'})`} onClick={flipSound}><Glyph name="wave" size={15} /></IconButton>
          <IconButton aria-label={`Cheat sheet${sheetChord ? ` (${sheetChord})` : ''}`} title="Cheat sheet for this page (?)" onClick={openSheet}><Glyph name="docs" size={15} /></IconButton>
          <IconButton aria-label={TOOLBAG_LABEL} title={`${TOOLBAG_LABEL}: every engine, effect and pop`} onClick={market}><Glyph name="market" size={15} /></IconButton>
        </>}>
        <PanelDock className="pops-panel-docked" />
        <div className="pops-panel-search"><SearchField value={q} onChange={setQ} placeholder="Find a pop" label="Find a pop" /></div>
        {chips.length > 1 || cats.length ? (
          <div className="pops-panel-chips" role="group" aria-label="Effect categories">
            <ChipRow>
              {chips.map((c) => <Chip key={c.id} label={c.label} count={c.count} active={c.on} onClick={() => flipCat(c.id)} />)}
              {cats.length ? <Chip label="All" onClick={clearCats} /> : null}
            </ChipRow>
          </div>
        ) : null}
        {sections.length ? sections.map((sec) => {
          const row = (x: (typeof all)[number]) => (
            <LauncherRow key={x.id} icon={<Glyph name={glyphOf(x)} size={16} />} title={x.title} line={x.line}
              chord={chordOf(x.id, x.command)} on={isOpen(x.id)} onToggle={() => toggle(x.id)} pinned={pins.includes(x.id)} onPin={() => flip(x.id)} />
          );
          return (
            <section key={sec.id} className="pops-panel-section" aria-label={sec.title}>
              <h3>{sec.title}</h3>
              {sec.groups ? sec.groups.map((g) => (
                <Collapsible key={g.id} title={g.title} meta={g.rows.length} lazy={false}
                  open={!!q.trim() || !collapsed.includes(g.id)} onOpenChange={() => { if (!q.trim()) flipCollapsed(g.id); }}>
                  <LauncherList label={g.title}>{g.rows.map(row)}</LauncherList>
                </Collapsible>
              )) : <LauncherList label={sec.title}>{sec.rows.map(row)}</LauncherList>}
            </section>
          );
        }) : <p className="pops-panel-empty">No pop matches “{q}”.</p>}
        <section className="pops-panel-market" aria-label={TOOLBAG_LABEL}>
          <h3>{TOOLBAG_LABEL}</h3>
          <LauncherList label={TOOLBAG_LABEL}>
            <LauncherRow icon={<Glyph name="market" size={16} />} title={`Browse the ${TOOLBAG_LABEL.toLowerCase()}`} line="Every engine, effect and pop: manifests, credits, licences" onToggle={market} />
          </LauncherList>
        </section>
        <p className="pops-panel-foot"><Kbd chord="h" /> hides every pop · <Kbd chord={POPS_PANEL_KEYS[0]} /> this panel · <Kbd chord="Escape" /> closes it</p>
      </SidePanel>
    </>
  );
}
