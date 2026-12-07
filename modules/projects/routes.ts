// Projects routes: songs, performance sets, lessons, sampling sets; status; new projects; Open in Live; ideas; session summary.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, basename, dirname } from 'node:path';
import { json, fail, body, type Ctx } from '../../server/http';
import * as jobs from '../runner/jobs';
import { plugin } from '../plugin';
import { APP, PYTHON, SANDBOX, inSandbox, resolvePath } from '../library';
import { STATUSES, addIdea, alsFacts, ideas, latestSession, projects, setStatus, templates } from './index';



export async function routes(c: Ctx): Promise<Response | null> {
  const { req, url, p, q, m } = c; void req; void url; void q; void m;
  // projects
  if (p === '/api/projects') return json({ projects: projects(), statuses: STATUSES, templates: templates() });
  if (p === '/api/projects/status' && m === 'POST') { const b = await body(req); try { setStatus(String(b.path), String(b.status), b.note as string | undefined); return json({ ok: true }); } catch (e) { return fail(e); } }
  if (p === '/api/projects/facts') { try { return json(alsFacts(inSandbox(q.get('p') ?? ''))); } catch (e) { return fail(e); } }
  if (p === '/api/projects/new' && m === 'POST') {
    const b = await body(req);
    const kind = String(b.kind);
    if (!['song', 'performance', 'lesson', 'sampling'].includes(kind)) return fail('unknown kind');
    if (!plugin.scripts?.newProject) return fail('this project has no new-project script');
    const argv = [PYTHON, plugin.scripts.newProject, kind, String(b.name ?? '')];
    if (b.template) argv.push('--template', String(b.template));
    if (b.sections) argv.push('--sections', String(b.sections));
    if (b.group) argv.push('--group', String(b.group));
    const r = await jobs.runOnce('new-project', `New ${kind}: ${b.name}`, argv, SANDBOX);
    const last = r.out.trim().split('\n').pop() ?? '';
    if (!r.ok) return fail(last || 'failed');
    const made = JSON.parse(last) as { set: string; folder: string };
    const key = kind === 'sampling' ? made.set : made.folder;
    setStatus(key, String(b.status || 'idea'), b.note as string | undefined, { kind: { song: 'Songs', performance: 'Performance', lesson: 'Lessons', sampling: 'Sampling' }[kind], created: new Date().toISOString().slice(0, 10) });
    return json(made);
  }
  if (p === '/api/open-live' && m === 'POST') {
    // Opens a set in Live only after the page's confirm (Live may have unsaved work).
    const b = await body(req);
    if (b.confirmed !== true) return fail('needs a confirm');
    let abs: string;
    try { abs = inSandbox(String(b.path ?? '')); } catch (e) { return fail(e); }
    if (extname(abs) !== '.als' || !existsSync(abs)) return fail('not a Live set');
    const r = Bun.spawnSync(['open', abs]);
    return r.exitCode === 0 ? json({ ok: true }) : fail(r.stderr.toString());
  }
  if (p === '/api/reveal' && m === 'POST') {
    const b = await body(req);
    try { const abs = resolvePath(String(b.path ?? '')); Bun.spawnSync(['open', '-R', abs]); return json({ ok: true }); } catch (e) { return fail(e); }
  }
  if (p === '/api/ideas') {
    if (m === 'POST') { const b = await body(req); try { return json({ line: addIdea(String(b.text ?? '')) }); } catch (e) { return fail(e); } }
    return json(ideas());
  }
  if (p === '/api/session') return json(latestSession());
  if (p === '/api/text') {
    // small markdown files in the sandbox (IDEAS.md, RESUME.md, Sessions, Handoffs)
    try { const abs = inSandbox(q.get('p') ?? ''); if (extname(abs) !== '.md') return fail('markdown only'); return json({ text: readFileSync(abs, 'utf8') }); } catch (e) { return fail(e); }
  }

  return null;
}
