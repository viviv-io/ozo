// Command center routes, in every flavour: the cheat sheet (above this build's ceiling left out), what needs you now,
// and runs. A run is only ever a Staging/tools.json tool the runner already runs, with the arguments the cheat sheet
// gives (a set name only when it is one the status table lists): never an owner's tool, never one that touches a Live set,
// and a confirm for anything that makes files.

import { json, fail, body, type Ctx } from '../../server/http';
import { SANDBOX, STAGING } from '../library';
import { settings } from '../settings';
import { NET, allows } from '../mode';
import * as jobs from '../runner/jobs';
import { manifest, manifestArgv, type ManifestTool } from '../runner/manifest';
import { CHANGE_LABEL, LEVEL_LABEL, holes, load, needs, services, shellPath, sheetPath, tierOf, withRoot, type Item, type Sheet } from './index';

const file = () => sheetPath(SANDBOX, (settings() as { commandCenter?: string | null }).commandCenter);

/** Whether ozo may run this item, and how: 'confirm' (makes files or starts something), 'direct' (looks only), or why not. */
export function runnable(i: Item, tools: ManifestTool[], filled = false): { run: 'confirm' | 'direct' | null; why?: string } {
  if (!i.tool) return { run: null };
  if (i.changes === 'live') return { run: null, why: 'touches a Live set: run it yourself' };
  const t = tools.find((x) => x.name === i.tool!.name);
  if (!t) return { run: null, why: 'not in this build' };
  if (t.access === 'owner' || t.access === 'vill') return { run: null, why: 'your decision: run it yourself' };
  if (!filled && Object.values(i.tool.args).some((a) => holes(a).length)) return { run: null, why: 'fill in the blanks and run it in Terminal' };
  return { run: t.access === 'read' && i.changes === 'read' ? 'direct' : 'confirm' };
}

/** The sheet as this build shows it: items above the ceiling (or needing the internet offline) are left out. */
export function visible(sheet: Sheet) {
  return sheet.groups.map((g) => ({ ...g, items: g.items.filter((i) => allows(tierOf(i)) && (NET || !/^https?:\/\/(?!127\.0\.0\.1|localhost)/.test(i.url ?? ''))) })).filter((g) => g.items.length);
}

export async function routes({ req, p, m }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/command')) return null;
  const sheet = load(file());
  if (!sheet) return p === '/api/command' ? json({ missing: true, file: shellPath(file()) }) : fail('no command center file in this project', 404);
  const root = shellPath(SANDBOX);
  const tools = manifest().tools;

  if (p === '/api/command') {
    return json({
      file: shellPath(file()), root, python: sheet.python ?? null, labels: { changes: CHANGE_LABEL, levels: LEVEL_LABEL },
      groups: visible(sheet).map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, cmd: withRoot(i.cmd, root), needs: i.needs && withRoot(i.needs, root), check: undefined, runsOn: tierOf(i), ...runnable(i, tools) })) })),
    });
  }

  if (p === '/api/command/needs') {
    const list = needs({ ...sheet, groups: visible(sheet) }, SANDBOX, root);
    const svc = await services(sheet.needs?.services ?? [], allows);
    const items = new Map(sheet.groups.flatMap((g) => g.items).map((i) => [i.id, i]));
    const down = svc.filter((s) => !s.up);
    if (down.length) list.push({
      id: 'services:down', tone: 'look', title: `${down.length} service${down.length > 1 ? 's' : ''} not running: ${down.map((s) => s.name).join(', ')}`,
      detail: 'Start only the ones you need; each keeps running in its Terminal window.', fixes: [],
      list: down.map((s) => { const i = items.get(s.start); return { text: `${s.name} (port ${s.port})`, fix: i ? { item: i.id, title: i.title, cmd: withRoot(i.cmd, root) } : undefined }; }),
    });
    // Mark each fix runnable or not, with the set filled in where there is one.
    const mark = (f?: { item: string; values?: Record<string, string> }) => {
      if (!f) return f;
      const i = items.get(f.item);
      return i ? { ...f, ...runnable(i, tools, Boolean(f.values)), changes: i.changes, url: i.url } : f;
    };
    return json({ made: Date.now() / 1000, services: svc, needs: list.map((n) => ({ ...n, fixes: n.fixes.map(mark), list: n.list?.map((l) => ({ ...l, fix: mark(l.fix) })) })) });
  }

  if (p === '/api/command/run' && m === 'POST') {
    const b = await body(req);
    const i = visible(sheet).flatMap((g) => g.items).find((x) => x.id === b.id);
    if (!i) return fail('unknown command');
    const values: Record<string, string> = {};
    if (typeof b.set === 'string') {
      // Only a set the status table lists may be filled in.
      let rows: { set: string }[] = [];
      try { rows = JSON.parse(await Bun.file(`${SANDBOX}/${sheet.needs?.sets?.file ?? ''}`).text()).sets ?? []; } catch { /* none */ }
      if (!rows.some((r) => r.set === b.set)) return fail('not a set in the status table', 403);
      values.set = b.set; values['set or folder'] = b.set;
    }
    const r = runnable(i, tools, Object.keys(values).length > 0);
    if (!r.run) return fail(r.why ?? 'ozo does not run this one: copy it into Terminal', 403);
    if (r.run === 'confirm' && b.confirmed !== true) return fail('needs a confirm');
    const t = tools.find((x) => x.name === i.tool!.name)!;
    const args = Object.fromEntries(Object.entries(i.tool!.args).map(([k, v]) => [k, v.replace(/<([^<>]+)>/g, (all, h: string) => values[h] ?? all)]));
    if (Object.values(args).some((a) => holes(a).length)) return fail('a blank is still empty');
    const busy = jobs.running(`manifest:${t.name}`);
    if (busy) return fail(`already running (run ${busy.id})`, 409);
    return json(jobs.start(`manifest:${t.name}`, `${i.title}${values.set ? `: ${values.set.split('/').pop()}` : ''}`, manifestArgv(t, args), STAGING));
  }
  return null;
}
