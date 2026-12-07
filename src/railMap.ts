// The top rail's route map (7 Dec 2026): every place and the tabs it shows, declared in one file, so a page's design pass
// only fills in tabs here and never touches the rail itself. Level 1 is the places; a place's `tabs` are level 2; a tab's
// own `tabs` are level 3, and so on as deep as a page goes. `to` is the hash address a tab opens ('/command/sites'); the
// rail marks the longest `to` that is a prefix of where you are (so /command/cloudflare/analytics is on Cloudflare's
// Analytics view, and a sub-address no tab names stays on its parent). `soon` declares a grouping that is not built:
// it shows dimmed, with that note, and is never opened. Names are Title Case. Pure: no React, no flavour flags, so tests
// can read it; `only` entries are left out by `visibleTabs` where their page is not shipped.

export interface RailTab {
  id: string;
  title: string;
  to: string;
  /** A glyph name from src/ui/glyphs. Level 1 only; deeper tabs are words. */
  glyph?: string;
  /** Declared for a later page pass, not built: the note says what it will hold. */
  soon?: string;
  /** Where its page ships: 'dev' the dev server only, 'station' the dev server and the station build; unset everywhere. */
  only?: 'dev' | 'station';
  tabs?: readonly RailTab[];
}

export const RAIL_MAP: readonly RailTab[] = [
  { id: 'command', title: 'Command Center', to: '/command', glyph: 'command', tabs: [
    { id: 'overview', title: 'Overview', to: '/command' },
    { id: 'search', title: 'Search', to: '/command/fetef', only: 'dev' },
    { id: 'marketing', title: 'Marketing', to: '/command/promo', only: 'dev' },
  ] },
  { id: 'agents', only: 'dev', title: 'Agents', to: '/command/baton', glyph: 'agent', tabs: [
    { id: 'feed', title: 'Feed', to: '/command/feed', only: 'dev' },
    { id: 'live', title: 'Live', to: '/command/baton', only: 'dev' },
    { id: 'jobs', title: 'Jobs', to: '/command/baton/jobs', only: 'dev' },
    { id: 'models', title: 'Local Models', to: '', soon: 'The models on this Mac and what they are for' },
    { id: 'handoffs', title: 'Hand-offs', to: '/command/baton/handoffs', only: 'dev' },
  ] },
  { id: 'browser', only: 'dev', title: 'Browser', to: '/command/browser', glyph: 'web' },
  { id: 'sites', only: 'dev', title: 'Sites', to: '/command/sites', glyph: 'holo', tabs: [
    { id: 'deploys', title: 'Deploys', to: '/command/sites', only: 'dev' },
    { id: 'cloudflare', title: 'Cloudflare', to: '/command/cloudflare', only: 'dev', tabs: [
      { id: 'cf-overview', title: 'Health', to: '/command/cloudflare' },
      { id: 'cf-analytics', title: 'Analytics', to: '/command/cloudflare/analytics' },
      { id: 'cf-pages', title: 'Pages', to: '/command/cloudflare/pages' },
      { id: 'cf-dns', title: 'DNS', to: '/command/cloudflare/dns' },
      { id: 'cf-web', title: 'Web Analytics Setup', to: '/command/cloudflare/web-analytics' },
      { id: 'cf-r2', title: 'R2', to: '/command/cloudflare/r2' },
    ] },
    { id: 'gate', title: 'Gate', to: '', soon: 'Who can open the private sites' },
    { id: 'health', title: 'Health', to: '/command/health', only: 'dev' },
    { id: 'preview', title: 'Preview', to: '', soon: 'Each site as a visitor sees it' },
  ] },
  { id: 'streams', title: 'Streams', to: '/command/streams', glyph: 'radio', only: 'station', tabs: [
    { id: 'virtual', title: 'Virtual Streams', to: '/command/streams', only: 'station' },
    { id: 'broadcast', title: 'Broadcast', to: '/command/broadcast', only: 'station' },
    { id: 'folof', title: 'Shaders', to: '/command/folof', only: 'dev' },
  ] },
  { id: 'dashboard', only: 'dev', title: 'Dashboard', to: '/command/dashboard', glyph: 'panel' },
  { id: 'record', only: 'dev', title: 'Record', to: '/command/timeline', glyph: 'capture', tabs: [
    { id: 'voice-queue', title: 'Voice Queue', to: '', soon: 'The voice queue and what is left for triage' },
    { id: 'timeline', title: 'Timeline', to: '/command/timeline', only: 'dev' },
    { id: 'records', title: 'Records', to: '/command/records', only: 'dev' },
  ] },
  { id: 'system', only: 'dev', title: 'System', to: '/command/privacy', glyph: 'tools', tabs: [
    { id: 'privacy', title: 'Privacy', to: '/command/privacy', only: 'dev' },
    { id: 'scripts', title: 'Scripts', to: '/command/scripts', only: 'dev' },
    { id: 'checks', title: 'Checks', to: '', soon: 'Every check and when it last passed' },
  ] },
  { id: 'setup', title: 'Setup', to: '/setup', glyph: 'setup' },
  { id: 'library', title: 'Library', to: '/library', glyph: 'library' },
];

export interface RailBuild { dev: boolean; station: boolean }

/** The tabs a build shows: pages that are not shipped are dropped, and so is a tab left with none of its own. */
export function visibleTabs(tabs: readonly RailTab[] | undefined, b: RailBuild): RailTab[] {
  const has = (t: RailTab) => !t.only || b.dev || (t.only === 'station' && b.station);
  return (tabs ?? []).filter(has).map((t) => (t.tabs ? { ...t, tabs: visibleTabs(t.tabs, b) } : t));
}

const isUnder = (here: string, to: string) => !!to && (here === to || here.startsWith(to + '/'));
/** How far into `here` a tab (or any view under it) reaches: the length of the longest address of its own that contains it, or -1. */
function reach(t: RailTab, here: string): number {
  let n = !t.soon && isUnder(here, t.to) ? t.to.length : -1;
  for (const c of t.tabs ?? []) n = Math.max(n, reach(c, here));
  return n;
}

/** The tab among `tabs` that `here` (a route path plus its sub-address, '/command/sites') is on: the one reaching furthest
 *  into it, never a `soon` one. Null when none does. */
export function tabFor(tabs: readonly RailTab[], here: string): RailTab | null {
  let best: RailTab | null = null, bestN = -1;
  for (const t of tabs) { const n = reach(t, here); if (n > bestN) { best = t; bestN = n; } }
  return best;
}

/** The path through the map for an address: [place, tab, view…]. Empty when no place owns it. */
export function railPath(map: readonly RailTab[], here: string): RailTab[] {
  const out: RailTab[] = [];
  let level: readonly RailTab[] = map;
  while (level.length) {
    const t = tabFor(level, here);
    if (!t) break;
    out.push(t);
    level = t.tabs ?? [];
  }
  return out;
}

/** Where Escape goes from a path of three or more rows: the address of the row above the deepest. Null from the first two rows
 *  (the rail then moves focus up to the places instead, since a place and its first tab share an address). */
export function railUp(path: readonly RailTab[]): string | null {
  return path.length > 2 ? path[path.length - 2].to || null : null;
}
