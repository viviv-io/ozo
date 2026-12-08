// The cockpit's sections and its nav bar (#/command/streams). Each section is a maia-ui Collapsible with a storageKey
// (it remembers open or closed on this machine) inside an element with the id `cockpit-<name>`, so the nav bar, Alt+1..9
// and the Streams loupe can scroll to it and open it. The nav bar is maia-ui's ContextRail with one row, sticky at the
// top of the page; the section in view is highlighted as you scroll. Stream (the live picture) is always its first item.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Collapsible, ContextRail, PanelGridItem, collapsibleRemembered, rememberCollapsible } from 'maia-ui';
import { currentSection, jumpIndex, jumpKey, SECTIONS, sectionElementId, sectionStorageKey } from './cockpit';

// Open state per section, shared by the section and the nav (which opens one before scrolling to it).
const G = globalThis as unknown as { __ozoCockpitOpen?: { open: Map<string, boolean>; subs: Set<() => void>; v: number } };
const store = (G.__ozoCockpitOpen ??= { open: new Map(), subs: new Set(), v: 0 });
const bump = () => { store.v++; for (const f of store.subs) f(); };
const subscribe = (f: () => void) => { store.subs.add(f); return () => { store.subs.delete(f); }; };
const isOpen = (id: string, fallback: boolean) => store.open.get(id) ?? collapsibleRemembered(sectionStorageKey(id)) ?? fallback;
export function setSectionOpen(id: string, open: boolean) { store.open.set(id, open); rememberCollapsible(sectionStorageKey(id), open); bump(); }

/** Open a section if it is folded, then scroll it to the top (under the sticky nav). */
export function jumpToSection(id: string) {
  // EQ lives in the mixer console at the foot of the page now: open it on Master
  // the audio sections live in the mixer console at the foot of the page now: open it on that pane
  const pane = ({ sound: 'sound', mixer: 'strips', eq: 'eq', automation: 'automation', murum: 'murum' } as Record<string, string>)[id];
  if (pane && !document.getElementById(sectionElementId(id))) { void import('./DeviceView').then((m) => m.showConsolePane(pane)); return; }
  setSectionOpen(id, true);
  requestAnimationFrame(() => document.getElementById(sectionElementId(id))?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }));
}

export function CockpitSection({ id, title, meta, defaultOpen = false, className, children }: { id: string; title: string; meta?: ReactNode; defaultOpen?: boolean; className?: string; children: ReactNode }) {
  useSyncExternalStore(subscribe, () => store.v, () => store.v);
  const open = isOpen(id, defaultOpen);
  return (
    // a panel of the Streams page's grid (PanelGrid: moved and resized in Arrange mode); outside a grid, just the section
    <PanelGridItem id={id} label={title}>
      <section id={sectionElementId(id)} className={`ck-section${className ? ` ${className}` : ''}`} data-section={id}>
        <Collapsible title={title} meta={meta} open={open} onOpenChange={(o) => setSectionOpen(id, o)} storageKey={sectionStorageKey(id)}>
          {children}
        </Collapsible>
      </section>
    </PanelGridItem>
  );
}

/** The section the reader is in: an IntersectionObserver on every section's element, the band under the nav. */
function useCurrentSection(ids: readonly string[]): string {
  const [cur, setCur] = useState(ids[0] ?? '');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const visible = new Set<string>(), above = new Set<string>();
    const io = new IntersectionObserver((es) => {
      for (const e of es) {
        const id = (e.target as HTMLElement).dataset.section ?? '';
        if (e.isIntersecting) { visible.add(id); above.delete(id); } else { visible.delete(id); if (e.boundingClientRect.top < (e.rootBounds?.top ?? 0) + 80) above.add(id); else above.delete(id); }
      }
      setCur(currentSection(ids, visible, above));
    }, { rootMargin: '-72px 0px -55% 0px' });
    const els = ids.map((id) => document.getElementById(sectionElementId(id))).filter((x): x is HTMLElement => !!x);
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);
  return cur;
}

/** The sticky section bar: Stream, Sound, Murum, Pops, Autopilot, Genre blend, Stations, Viewer commands, Add stream.
 *  Alt+1..9 jumps too (bare digits are punup's; Mod+Alt+digit the tracker's; Mod+digit the browser's). */
export function CockpitNav({ only, actions }: { only?: readonly string[]; actions?: ReactNode }) {
  const items = SECTIONS.filter((s) => !only || only.includes(s.id));
  const [ids] = useState(() => items.map((s) => s.id));
  const cur = useCurrentSection(ids);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      const i = jumpIndex(e);
      if (i === null || !items[i]) return;
      e.preventDefault();
      jumpToSection(items[i].id);
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [items]);
  return (
    <div className="ck-nav">
      <ContextRail label="Cockpit sections" keep={1}
        levels={[{ label: 'Sections', activeId: cur, items: items.map((s, i) => ({ id: s.id, label: s.label, hint: jumpKey(i) ? `${s.label} (${jumpKey(i)})` : s.label })) }]}
        onSelect={(_, id) => jumpToSection(id)} />
      {actions ? <div className="ck-nav-actions">{actions}</div> : null}
    </div>
  );
}
