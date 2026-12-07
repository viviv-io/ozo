// Tool cards: what the project's plugin offers, each with a form and the exact command it becomes. Nothing else runs.
// Arguments are checked by the plugin's build(); files are only changed by the project's own tools.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { settings } from '../settings';
import { plugin } from '../plugin';
import { allows } from '../mode';
import type { Tier } from '../runs-on';
import { frontMatterDescription } from '../library';

export type Field =
  | { key: string; label: string; kind: 'files'; hint?: string; required?: boolean }
  | { key: string; label: string; kind: 'file'; hint?: string; required?: boolean }
  | { key: string; label: string; kind: 'number'; min?: number; max?: number; step?: number; default?: number; hint?: string; required?: boolean }
  | { key: string; label: string; kind: 'text'; hint?: string; default?: string; required?: boolean }
  | { key: string; label: string; kind: 'flag'; hint?: string }
  | { key: string; label: string; kind: 'takes'; hint?: string; required?: boolean };

export interface Tool {
  id: string; name: string; group: string;
  skill?: string;
  what: string; writes: string; command: string; long?: boolean;
  fields: Field[];
  /** Shown in a confirm dialog before the run. */
  confirm?: (a: Args) => string | null;
  build: (a: Args) => { argv: string[]; cwd: string; env?: Record<string, string> };
}
export type Args = Record<string, string | number | boolean | string[] | undefined>;
export type CardTool = Tool & { runsOn?: Tier; runsNote?: string };

/** The plugin's tool cards that fit this mode's ceiling; the rest are not offered and cannot run. */
export const TOOLS: CardTool[] = ((plugin.tools ?? []) as CardTool[]).filter((t) => allows(t.runsOn ?? 'script'));

export interface SkillInfo { id: string; description: string; source: string }
/** What each skill the plugin names says it does, from the skill folders in settings. */
export function skills(): SkillInfo[] {
  return (plugin.skills ?? []).map((id) => {
    for (const base of settings().skillDirs) {
      const p = join(base, id, 'SKILL.md');
      if (existsSync(p)) return { id, description: frontMatterDescription(readFileSync(p, 'utf8')), source: p.replace(homedir(), '~') };
    }
    return { id, description: '', source: '' };
  });
}

export function publicTools() {
  return TOOLS.map(({ build, confirm, ...t }) => ({ ...t, confirms: Boolean(confirm), runsOn: t.runsOn ?? 'script', runsNote: t.runsNote }));
}
