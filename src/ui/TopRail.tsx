// The top rail (7 Dec 2026, design pass starfield-top-bar, variant A "Glyph tabs"): a floating stack of tab rows above
// the page. Level 1 the places, level 2 the current place's tabs, level 3 a tab's own views, one more row for each step
// deeper. Which tabs exist is src/railMap.ts; the drawing and its keys are maia-ui's ContextRail. The left rail stays; this
// is an addition, switched in Preferences (Look and feel). Keys: arrows inside a row, ⌘1 to ⌘9 for the places (a plain
// browser keeps ⌘1 to ⌘9 for its own tabs; use Ctrl there), Escape up a level. Draws nothing on a page with no place when
// the setting is the default.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ContextRail, railDigit, type ContextRailItem, type ContextRailLevel } from 'maia-ui';
import { RAIL_MAP, railPath, railUp, visibleTabs, type RailTab } from '../railMap';
import { navigate, useRoute } from '../router';
import { Glyph } from './glyphs';
import { showsRail, topRail } from './topRailPrefs';
import './toprail.css';

const BUILD = { dev: __OZO_DEV__, station: __OZO_STATION__ };

const item = (t: RailTab, glyph?: boolean): ContextRailItem => ({
  id: t.id, label: t.title, href: t.soon ? undefined : `#${t.to}`, disabled: !!t.soon,
  hint: t.soon ? `${t.title}: coming. ${t.soon}.` : t.title,
  icon: glyph && t.glyph ? <Glyph name={t.glyph} size={15} /> : undefined,
});

/** The rows for an address: the places, then each step of the path's tabs. Pure. */
export function railLevels(map: readonly RailTab[], here: string): { levels: ContextRailLevel[]; path: RailTab[] } {
  const path = railPath(map, here);
  const levels: ContextRailLevel[] = [{ label: 'Places', items: map.map((t) => item(t, true)), activeId: path[0]?.id }];
  for (let i = 0; i < path.length; i++) {
    const tabs = path[i].tabs;
    if (tabs?.length) levels.push({ label: path[i].title, items: tabs.map((t) => item(t)), activeId: path[i + 1]?.id });
  }
  return { levels, path };
}

export function TopRail() {
  const { path: route, sub } = useRoute();
  const mode = useSyncExternalStore(topRail.subscribe, topRail.get, topRail.get);
  const map = useMemo(() => visibleTabs(RAIL_MAP, BUILD), []);
  const here = route + sub.replace(/\/$/, '');
  const { levels, path } = useMemo(() => railLevels(map, here), [map, here]);
  const on = showsRail(mode, path.length > 0);

  // ⌘1 to ⌘9 (Ctrl+1 to 9 as well) open the places.
  useEffect(() => {
    if (!on) return;
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const it = railDigit(e.key, levels[0].items);
      const place = it && map.find((t) => t.id === it.id);
      if (place) { e.preventDefault(); navigate(place.to); }
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [on, levels, map]);

  if (!on) return null;
  const find = (li: number, id: string): RailTab | undefined => (li === 0 ? map : path[li - 1]?.tabs)?.find((t) => t.id === id);
  const up = () => {
    const to = railUp(path);
    if (to) { navigate(to); return; }
    // From the first two rows a place and its first tab share an address, so Escape moves focus up to the places instead.
    document.querySelector<HTMLElement>('.context-rail [data-rail-level="0"] [tabindex="0"]')?.focus();
  };
  return (
    <div className="top-rail">
      <ContextRail label="Places and views" levels={levels} onUp={up} onSelect={(li, id) => { const t = find(li, id); if (t && !t.soon) navigate(t.to); }} />
    </div>
  );
}
