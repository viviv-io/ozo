// The rail's page list: a Pinned group on top (drag or Alt+arrows to reorder), then Start, Find, Bring back, Make,
// House and Dev, each folding from its heading. Hover a row for its pin button; right-click (or Shift+F10) for Pin,
// Unpin and Move. The width handle (RailEdge) sits on the rail's edge. Settings live in ./railPrefs (per machine).
import { useEffect, useSyncExternalStore, type KeyboardEvent } from 'react';
import { FoldGroup, PinButton, ReorderList, ResizeHandle, moveItem as move } from 'maia-ui';
import type { RouteDef } from '../routes';
import { Glyph } from './glyphs';
import { nudge } from './HoloLayer';
import { contextProps } from './contextMenu';
import { PINNED_GROUP, RAIL_BOUNDS, RAIL_WIDTH, isIcons, rail } from './railPrefs';

const useRail = () => useSyncExternalStore(rail.subscribe, rail.get, rail.get);

/** Shift+F10 or the menu key on a row opens its right-click menu beside it (the same menu, so Pin is reachable by keys). */
function menuKey(e: KeyboardEvent<HTMLElement>) {
  if (!((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu')) return;
  e.preventDefault();
  const t = e.target as HTMLElement, b = t.getBoundingClientRect();
  t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 24, clientY: b.bottom }));
}

/** The page list for the rail. `routes` is the route list, `groups` the order of the headings. */
export function RailNav({ routes, groups, path }: { routes: readonly RouteDef[]; groups: readonly string[]; path: string }) {
  const s = useRail();
  const icons = isIcons(s);
  const current = routes.find((r) => r.path === path);
  useEffect(() => { rail.openFor(current?.group); }, [path]); // the group holding the current page opens itself
  const byPath = new Map(routes.map((r) => [r.path, r]));
  const pins = s.pins.filter((p) => byPath.has(p));

  const row = (r: RouteDef, inPinned: boolean) => {
    const pinned = s.pins.includes(r.path);
    const i = pins.indexOf(r.path);
    const menu = contextProps(() => ({
      items: [
        { id: 'rail.open', label: 'Open', run: () => { location.hash = `#${r.path}`; } },
        { id: 'rail.pin', label: pinned ? 'Unpin from the rail' : 'Pin to the rail', run: () => rail.pin(r.path, !pinned) },
        ...(pinned && i > 0 ? [{ id: 'rail.up', label: 'Move up', hint: '⌥↑', run: () => rail.pins(move(pins, i, i - 1)) }] : []),
        ...(pinned && i < pins.length - 1 ? [{ id: 'rail.down', label: 'Move down', hint: '⌥↓', run: () => rail.pins(move(pins, i, i + 1)) }] : []),
      ],
    }), r.title);
    return (
      <div className={`rail-row pin-host${pinned ? ' pinned' : ''}`} {...menu} onKeyDown={menuKey}>
        <a href={`#${r.path}`} className={`rail-item ${path === r.path ? 'on' : ''}`} onMouseEnter={() => nudge('hover', 0.4)}
          aria-current={path === r.path && (inPinned || !pinned || !pins.length) ? 'page' : undefined} title={icons ? r.title : undefined}>
          <Glyph name={r.glyph} />
          <span className="rail-label">{r.title}</span>
          {r.soon && <small className="soon">{r.soon}</small>}
        </a>
        {!icons && <PinButton label={r.title} pinned={pinned} onPin={(on) => rail.pin(r.path, on)} tabIndex={-1} />}
      </div>
    );
  };

  const fold = (g: string) => ({ open: !s.folded.includes(g), onOpen: (o: boolean) => rail.fold(g, o), bare: icons });
  return (
    <>
      {pins.length > 0 && (
        <FoldGroup title={PINNED_GROUP} className="rail-group rail-pinned" meta={pins.length} {...fold(PINNED_GROUP)}>
          <ReorderList label="Pinned pages" ids={pins} onReorder={rail.pins} nameOf={(p) => byPath.get(p)?.title ?? p} render={(p) => row(byPath.get(p)!, true)} />
        </FoldGroup>
      )}
      {groups.map((g) => {
        const list = routes.filter((r) => r.group === g);
        if (!list.length) return null;
        return (
          <FoldGroup key={g} title={g} className="rail-group" {...fold(g)}>
            {list.map((r) => <div key={r.path}>{row(r, false)}</div>)}
          </FoldGroup>
        );
      })}
    </>
  );
}

/** The rail's edge: drag to set the width, under about 120 px it folds to icons; double-click or Enter resets. It writes
 *  the width on <html> (--rail-w, data-rail="icons"), so a drag re-renders only this handle, never the page. */
export function RailEdge() {
  const s = useRail();
  useEffect(() => {
    const html = document.documentElement;
    html.style.setProperty('--rail-w', `${s.width}px`);
    if (isIcons(s)) html.dataset.rail = 'icons'; else delete html.dataset.rail;
  }, [s.width]);
  return <ResizeHandle label="Sidebar" className="rail-edge" width={s.width} onWidth={rail.width} bounds={RAIL_BOUNDS} defaultWidth={RAIL_WIDTH.default}
    onDragging={(d) => { if (d) document.documentElement.dataset.railDrag = ''; else delete document.documentElement.dataset.railDrag; }} />;
}
