// Project plugins: what one project brings to ozo (its catalogs, sound sources, tool cards, scripts, links and the
// optional local integrations it uses). ozo itself names no project and no personal tool; a plugin lives with the
// project (default <project>/Staging/ozo/plugin.ts, or settings.plugin) and is loaded once at start.
//
// A plugin's default export is a function of PluginCtx returning a ProjectPlugin. It imports nothing from ozo.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { settings, type Settings } from '../settings';

export interface PluginCtx { project: string; staging: string; python: string; settings: Settings }
export interface PluginSound { id: string; path: string; name: string; pool: string; source: string; kind: string; bpm: number | null; key: string; seconds: number | null; tags: string[]; status: string; added: string; note: string }
export interface PluginHelpers {
  readCatalog: (name: string) => { columns: string[]; rows: Record<string, string>[] };
  listDir: (abs: string) => { name: string; dir: boolean; size: number; mtime: number }[];
  rel: (abs: string) => string;
}
export interface ProjectPlugin {
  name?: string;
  /** Short name → CSV path relative to the project. */
  catalogs?: Record<string, string>;
  /** Sound sources for the Library: each becomes the same Sound row. */
  sources?: { id: string; label: string; read: (h: PluginHelpers) => PluginSound[] }[];
  /** Tool cards with forms (see modules/runner/tools.ts for the shape). */
  tools?: unknown[];
  /** Skill ids whose SKILL.md descriptions the Tools page shows. */
  skills?: string[];
  /** Scripts ozo calls for project actions. */
  scripts?: { newProject?: string; review?: string };
  /** Links shown on Home. */
  links?: { label: string; url: string }[];
  /** An optional file index over MCP (stdio JSON-RPC): which tools only read and which change files (always confirmed). */
  fileIndex?: { command: string[]; readOnly: string[]; actions: string[]; quick?: string[] };
  /** An optional paid batch-job runner, shown only when set up. */
  batch?: { dir: string };
}

async function load(): Promise<ProjectPlugin> {
  const s = settings();
  if (!s.project) return {};
  const path = s.plugin ?? join(s.project, 'Staging', 'ozo', 'plugin.ts');
  if (!existsSync(path)) return {};
  try {
    const mod = await import(path);
    return (mod.default as (c: PluginCtx) => ProjectPlugin)({ project: s.project, staging: join(s.project, 'Staging'), python: s.python, settings: s });
  } catch (e) { console.error(`plugin ${path} did not load:`, e); return {}; }
}
export const plugin: ProjectPlugin = await load();
