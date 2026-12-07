// Review queue routes: the same listing review_server.py shows; Keep, Discard and Longer through the project plugin's review script; approve and reject through stage.py.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, basename, dirname } from 'node:path';
import { json, fail, body, type Ctx } from '../../server/http';
import * as jobs from '../runner/jobs';
import { plugin } from '../plugin';
import { APP, PYTHON, STAGING, listDir, rel, resolvePath } from '../library';
import { state } from '../library/state';
const REVIEW = join(STAGING, 'Glitch Review');

export function reviewQueue() {
  const out: { section: string; batch: string; items: Record<string, unknown>[] }[] = [];
  const listened = state().listened;
  const walk = (dir: string) => {
    for (const d of listDir(dir)) {
      if (!d.dir || d.name.startsWith('_')) continue;
      const full = join(dir, d.name);
      const bj = join(full, 'batch.json');
      if (existsSync(bj)) {
        try {
          const j = JSON.parse(readFileSync(bj, 'utf8')) as { files: Record<string, unknown>[] };
          const r = rel(full).replace(/^Staging\/Glitch Review\//, '');
          const items = j.files.filter((m) => existsSync(join(full, String(m.file)))).map((m) => {
            const p = `${r}/${m.file}`;
            return { ...m, path: p, listened: Boolean(listened[p]), mtime: statSync(join(full, String(m.file))).mtimeMs };
          });
          if (items.length) out.push({ section: r.split('/')[0], batch: r.split('/').slice(1).join('/') || r, items });
        } catch { /* half-written batch */ }
      }
      walk(full);
    }
  };
  walk(REVIEW);
  return out.sort((a, b) => Number(a.section !== 'Songs') - Number(b.section !== 'Songs') || a.batch.localeCompare(b.batch));
}

export async function routes(c: Ctx): Promise<Response | null> {
  const { req, url, p, q, m } = c; void req; void url; void q; void m;
  // review queue: list here, act through the plugin's review script (the project's own logic)
  if (p === '/api/review') return json(reviewQueue());
  const ra = /^\/api\/review\/(keep|discard|longer)$/.exec(p);
  if (ra && m === 'POST') {
    const b = await body(req);
    const r = await jobs.runOnce(`review-${ra[1]}`, `${ra[1][0].toUpperCase() + ra[1].slice(1)}: ${basename(String(b.path))}`, [PYTHON, plugin.scripts?.review ?? '', ra[1], String(b.path)], STAGING);
    const last = r.out.trim().split('\n').pop() ?? '';
    try { return r.ok ? json(JSON.parse(last)) : fail(r.out.split('\n').slice(-3).join('\n') || 'failed'); } catch { return r.ok ? json({ ok: true, out: r.out }) : fail(r.out); }
  }

  // approve / reject: only from his click, after a confirm on the page
  const sa = /^\/api\/stage\/(approve|reject)$/.exec(p);
  if (sa && m === 'POST') {
    const b = await body(req);
    if (b.confirmed !== true) return fail('needs a confirm');
    const id = String(b.id ?? '');
    if (!/^stg-\d{4}$/.test(id)) return fail('not a staging id');
    const argv = [PYTHON, 'stage.py', sa[1], id, ...(b.note ? ['--note', String(b.note)] : [])];
    const r = await jobs.runOnce(`stage-${sa[1]}`, `${sa[1] === 'approve' ? 'Approve' : 'Reject'} ${id}`, argv, STAGING);
    return r.ok ? json({ ok: true, out: r.out }) : fail(r.out || 'failed');
  }
  // Stage a sound you found (a copy goes to Staging as waiting; stage.py does the copying). Confirmed on the page.
  if (p === '/api/stage/add' && m === 'POST') {
    const b = await body(req);
    if (b.confirmed !== true) return fail('needs a confirm');
    let abs: string; try { abs = resolvePath(String(b.path ?? '')); } catch (e) { return fail(e); }
    const type = String(b.type || 'snd').replace(/[^\w-]/g, '').slice(0, 12) || 'snd';
    const argv = [PYTHON, 'stage.py', 'add', abs, '--type', type, '--origin', 'ozo', '--why', String(b.why || 'staged from ozo').slice(0, 200), ...(b.tags ? ['--tags', String(b.tags)] : [])];
    return json(jobs.start('stage-add', `Stage: ${basename(abs)}`, argv, STAGING));
  }

  return null;
}
