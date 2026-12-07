// The page commands (go to a tool, play/pause, Holo, comfort) and the right-click find pool. ⌘K no longer opens a
// palette of its own: it opens fetef (modules/fetef), which lists everything this palette listed (the shortcut
// registry's commands, these page commands, and the server's commands from the project's Staging/tools.json and ozo's
// own tools, with pick lists, forms and the tier filter). Server search still lives in modules/palette/registry.ts.
import { useEffect } from 'react';
import { shortcuts } from '../../modules/shortcuts';
import { setGlintPool } from './MenuHost';

export interface PageCommand { id: string; title: string; area: string; subtitle?: string; keywords?: string[]; glyph?: string; run: () => void }
let pageCommands: PageCommand[] = [];
export const setPageCommands = (c: PageCommand[]) => { pageCommands = c; };
/** The page commands, for other search surfaces (fetef). */
export const getPageCommands = (): readonly PageCommand[] => pageCommands;

/** Draws nothing: keeps the right-click menu's find pool filled with every runnable command. */
export function Palette() {
  useEffect(() => { setGlintPool(() => [
    ...shortcuts.list((c) => !!c.run && !c.external).map((c) => ({ id: `cmd:${c.id}`, label: c.label, keywords: [...(c.keywords ?? [])], run: c.run! })),
    ...pageCommands.map((c) => ({ id: c.id, label: c.title, keywords: c.keywords, run: c.run })),
  ]); }, []);
  return null;
}
