// ozo's command palette: commands from the project's Staging/tools.json and ozo's own tools. Page navigation and context
// commands are added by the page (they need no server). Owner-only tools (access owner) never run from here.

import { PYTHON, STAGING } from '../library';
import { manifest, manifestArgv } from '../runner/manifest';
import { TOOLS, publicTools } from '../runner/tools';
import * as jobs from '../runner/jobs';
import { createPalette, type Command } from './registry';

export const palette = createPalette();

const title = (n: string) => n.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function refresh() {
  const fromManifest: Command[] = manifest().tools.map((t) => {
    const params = Object.entries(t.params ?? {});
    const enumOnly = params.length === 1 && params[0][1].enum;
    const owner = t.access === 'owner' || t.access === 'vill';
    return {
      id: `tool.${t.name}`, title: title(t.name), area: `Tools · ${t.access}`, runsOn: t.runsOn, subtitle: t.description,
      keywords: [t.name, t.argv[0]?.replace('.py', '') ?? '', ...params.map(([k]) => k)], ...(t.access === 'read' ? { reads: true as const } : {}),
      ...(owner ? { form: 'owner' } : params.length && !enumOnly ? { form: `manifest:${t.name}` } : {}),
      ...(enumOnly ? { pick: () => params[0][1].enum!.map((e) => ({ id: e, title: e })) } : {}),
      run: (choice?: string) => {
        const args = enumOnly ? { [params[0][0]]: choice } : {};
        if (jobs.running(`m:${t.name}`)) throw new Error('already running');
        return jobs.start(`m:${t.name}`, title(t.name), manifestArgv(t, args), STAGING);
      },
    };
  });
  const tiers = Object.fromEntries(publicTools().map((t) => [t.id, t.runsOn]));
  const fromApp: Command[] = TOOLS.map((t) => ({ runsOn: tiers[t.id],
    id: `app.${t.id}`, title: t.name, area: t.group, subtitle: t.what, keywords: [t.id, t.skill ?? ''], form: `tool:${t.id}`, run: () => null,
  }));
  palette.replace('tool.', fromManifest);
  palette.replace('app.', fromApp);
  void PYTHON;
}
