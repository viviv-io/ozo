// fetef's sources in the page: what ozo already knows without the server (routes and Command center places, the
// shortcut registry's commands, the palette's page and server commands, the Instruments registry and its presets, the
// capture registry, the cheat sheets, macros), plus the server's index (sounds, captures, moments, playlists, loves,
// passes, servers), fetched only when fetef opens and only when its version changed. Docs are asked at query time.
import { get } from '../../src/api';
import { routeIndex } from '../../src/routeIndex';
import { getPageCommands } from '../../src/ui/Palette';
import type { CommandInfo } from '../palette/registry';
import { shortcuts } from '../shortcuts';
import { INSTRUMENTS } from '../instruments/registry';
import { CAPTURE_SOURCES, ROUTE_TOOL } from '../capture/sources';
import { PAGE_SHEETS } from '../cheatsheets/pages';
import { popIconForCommand } from '../pops/icons';
import { clean, macroEntry, type Entry, type Macro } from './core';

/** Command center places (sub-pages); the dev build has them, other builds skip what they lack. */
const PLACES: [string, string, string][] = [
  ['/command/fetef', 'fetef: full page', 'This search, full page, with room for the preview'],
  ['/command/health', 'Health', 'Every server, login item, repo, disk and Keychain item'],
  ['/command/streams', 'Streams', 'The virtual streams and the station flow'],
  ['/command/timeline', 'Timeline', 'The feature timeline'],
  ['/command/records', 'Records', 'Setup records (non-secret facts)'],
  ['/command/scripts', 'Scripts', 'Every script and tool, copy or run read-only checks'],
  ['/command/promo', 'Promo', 'Promo gallery, captions, post calendar'],
  ['/command/broadcast', 'Broadcast dashboard', 'The station dashboard'],
  ['/command/privacy', 'Privacy audits', "Umbra's reports"],
];

export function localEntries(macros: readonly Macro[], serverCommands: readonly CommandInfo[]): Entry[] {
  const out: Entry[] = [];
  for (const r of routeIndex.list) out.push({ id: `page:${r.path}`, kind: 'page', title: r.title, sub: r.line, area: r.group, route: r.path, words: r.path.slice(1) });
  if (__OZO_DEV__) for (const [route, title, sub] of PLACES) out.push({ id: `page:${route}`, kind: 'page', title, sub, area: 'Command center', route, words: 'command center' });
  for (const c of shortcuts.list((c) => !!c.run && !c.external && c.id !== 'fetef.open')) {
    const keys = shortcuts.keysOf(c.id);
    const glyph = popIconForCommand(c.id); // "Open the … pop": the pop's own icon (or its generated one)
    out.push({ id: `command:${c.id}`, kind: 'command', title: c.label, sub: c.description, area: c.group ?? 'Command', words: (c.keywords ?? []).join(' '), ...(keys[0] ? { chord: keys[0] } : {}), ...(glyph ? { glyph } : {}) });
  }
  for (const c of getPageCommands()) if (c.area !== 'Go to') out.push({ id: `command:page.${c.id}`, kind: 'command', title: c.title, sub: c.subtitle, area: c.area, words: (c.keywords ?? []).join(' ') });
  for (const c of serverCommands) out.push({ id: `command:server.${c.id}`, kind: 'command', title: c.title, sub: c.subtitle, area: c.area, words: (c.keywords ?? []).join(' '), facts: c.runsOn ? [['Runs on', c.runsOn]] : undefined });
  for (const i of INSTRUMENTS) {
    out.push({ id: `engine:${i.id}`, kind: 'engine', title: i.name, sub: i.subtitle, area: 'Instruments', route: `/instruments/${i.id}`, words: `${i.id} ${i.kind}`, facts: [['Kind', i.kind], ['About', i.about], ['Presets', i.featured.join(', ')]] });
    for (const p of i.featured) out.push({ id: `preset:${i.id}:${p}`, kind: 'preset', title: p, sub: `${i.name} · ${i.subtitle}`, area: 'Presets', route: `/instruments/${i.id}?preset=${encodeURIComponent(p)}`, words: `${i.name} ${i.id}` });
  }
  const toolRoute = Object.fromEntries(Object.entries(ROUTE_TOOL).map(([route, id]) => [id, route]));
  for (const c of CAPTURE_SOURCES) if (c.kind !== 'none') out.push({ id: `command:capture.${c.id}`, kind: 'command', title: `Capture: ${c.name}`, sub: `${c.kind} · ${c.status}${c.note ? ` · ${c.note}` : ''}`, area: 'Capture', words: 'record look-back keep take', ...(toolRoute[c.id] ? { route: toolRoute[c.id] } : {}) });
  for (const [id, s] of Object.entries(PAGE_SHEETS)) out.push({ id: `sheet:${id}`, kind: 'sheet', title: `Cheat sheet: ${s.title}`, sub: s.overview, area: 'Help', words: 'help learn tips' });
  for (const m of macros) out.push(macroEntry(m));
  return out.map(clean);
}

/* The server's index, kept in memory only (it holds file names and words; never in storage). */
const G = globalThis as { __ozoFetefIdx?: { v: string; entries: Entry[]; at: number } };
export function serverEntries(): Entry[] { return G.__ozoFetefIdx?.entries ?? []; }
export async function refreshServer(): Promise<boolean> {
  const v = G.__ozoFetefIdx?.v ?? '';
  try {
    const j = await get<{ version: string; same?: boolean; entries?: Entry[] }>(`/api/fetef/index?v=${encodeURIComponent(v)}`);
    if (j.same) return false;
    G.__ozoFetefIdx = { v: j.version, entries: j.entries ?? [], at: Date.now() };
    return true;
  } catch { return false; }
}

export async function docsFor(q: string): Promise<Entry[]> {
  try { return (await get<{ hits: Entry[] }>(`/api/fetef/docs?q=${encodeURIComponent(q)}`)).hits ?? []; } catch { return []; }
}
export async function serversUp(): Promise<Record<string, boolean>> {
  try { return Object.fromEntries((await get<{ servers: { id: string; up: boolean }[] }>('/api/fetef/servers')).servers.map((s) => [s.id, s.up])); } catch { return {}; }
}
export const serverCommandsNow = () => get<CommandInfo[]>('/api/palette').catch(() => [] as CommandInfo[]);
