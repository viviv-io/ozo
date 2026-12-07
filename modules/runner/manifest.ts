// Staging/tools.json: the tool manifest local agents and the hub share (name, access, description, argv, params).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PYTHON, STAGING } from '../library';

import { guess, type Tier } from '../runs-on';
import { allows } from '../mode';
export interface ManifestTool { name: string; access: string; description: string; argv: string[]; params: Record<string, { type: string; description?: string; enum?: string[] }>; runs_on?: unknown; runsOn?: Tier }
export function manifest(): { tools: ManifestTool[] } {
  try {
    const m = JSON.parse(readFileSync(join(STAGING, 'tools.json'), 'utf8')) as { tools: ManifestTool[] };
    return { tools: m.tools.map((t) => ({ ...t, runsOn: guess(t.name, t.access, t.runs_on) })).filter((t) => allows(t.runsOn)) };
  } catch { return { tools: [] }; }
}
/** The command a manifest tool becomes, with its {param} slots filled. */
export function manifestArgv(t: ManifestTool, args: Record<string, unknown>): string[] {
  return [PYTHON, ...t.argv.map((a) => a.replace(/\{(\w+)\}/g, (_, k) => String(args[k] ?? '')))];
}
