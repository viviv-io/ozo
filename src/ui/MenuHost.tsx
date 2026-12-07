// The right-click menu host: collects the sections every element under the pointer added (src/ui/contextMenu.ts)
// and opens maia-ui's ContextMenu at the pointer. Its find field (Glint) finds the menu's own items first, then the
// palette's commands, then offers to search the palette.
import { useCallback, useEffect, useState } from 'react';
import { ContextMenu, type ContextMenuItem } from 'maia-ui';
import { contextOf, rankContext, scopesOf, type ContextItem, type ContextSection } from './contextMenu';
import { emit } from '../api';

let more: () => ContextItem[] = () => [];
/** The palette registers its commands so Glint can find them too. */
export const setGlintPool = (f: () => ContextItem[]) => { more = f; };

const toMaia = (i: ContextItem, from?: string): ContextMenuItem => ({ id: i.id, label: i.label, icon: i.icon, sub: from ?? i.sub, hint: i.hint, danger: i.danger, disabled: i.disabled, checked: i.checked, run: i.run });

export function ContextMenuHost() {
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; sections: ContextSection[]; title: string } | null>(null);
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const sections = contextOf(e);
      if (!sections.length) return; // nothing here: leave the browser's own menu
      e.preventDefault();
      setMenu({ at: { x: e.clientX, y: e.clientY }, sections, title: scopesOf(e)[0] ?? '' });
    };
    document.addEventListener('contextmenu', onCtx);
    return () => document.removeEventListener('contextmenu', onCtx);
  }, []);
  const find = useCallback((q: string) => {
    if (!menu) return [];
    const hits = rankContext(q, [{ from: 'This menu', items: menu.sections.flatMap((s) => s.items) }, { from: 'Commands', items: more() }]);
    return [...hits.map((h) => toMaia(h.item, h.from === 'This menu' ? undefined : h.from)), { id: 'ctx:more', label: `Search fetef for “${q.trim()}”`, run: () => emit({ type: 'palette', q: q.trim() }) }];
  }, [menu]);
  if (!menu) return null;
  return <ContextMenu at={menu.at} title={menu.title} find={find} onClose={() => setMenu(null)}
    sections={menu.sections.map((s) => ({ title: s.title, items: s.items.map((i) => toMaia(i)) }))} />;
}
