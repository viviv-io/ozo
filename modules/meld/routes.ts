// Smear & Meld over the project's Staging/meld.py: the spec (the page builds its controls from it), quick previews
// written to a temp folder and served back, and renders into Glitch Review/Smears/<name>/ as runs with live steps.

import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { body, fail, json, type Ctx } from '../../server/http';
import { PYTHON, SANDBOX, STAGING, inSandbox, serveFile } from '../library';
import * as jobs from '../runner/jobs';

const TMP = join(tmpdir(), 'ozo-meld');
let spec: unknown = null;
const last = (out: string) => { try { return JSON.parse(out.trim().split('\n').pop() ?? ''); } catch { return null; } };
const abs = (p: string) => (p.startsWith('/') ? p : inSandbox(p));

function argv(b: Record<string, unknown>, extra: string[]) {
  const files = ((b.files as string[]) ?? []).map(abs);
  const mode = files.length > 1 ? 'meld' : 'smear';
  if (!files.length || files.length > 4) throw new Error('one sound to smear, two to four to meld');
  for (const f of files) if (!existsSync(f)) throw new Error(`not found: ${f}`);
  return [PYTHON, 'meld.py', mode, ...files, '--algo', String(b.algo), '--params', JSON.stringify(b.params ?? {}), '--seed', String(b.seed ?? 37),
    '--start', String(b.start ?? 0), ...(mode === 'meld' && b.match ? ['--match', String(b.match)] : []), ...extra];
}

export async function routes({ req, p, q, m }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/meld')) return null;
  if (!existsSync(join(STAGING, 'meld.py'))) return fail('meld.py is not in this project', 404);
  if (p === '/api/meld/spec') {
    if (!spec) { const r = Bun.spawnSync([PYTHON, 'meld.py', 'spec', '--json'], { cwd: STAGING }); spec = JSON.parse(r.stdout.toString()); }
    return json(spec);
  }
  if (p === '/api/meld/preview' && m === 'POST') {
    try {
      const b = await body(req); mkdirSync(TMP, { recursive: true });
      const out = join(TMP, `p-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.wav`);
      const r = await jobs.runOnce('meld-preview', `Preview: ${b.algo}`, argv(b, ['--out', out, '--preview', String(b.preview ?? 6)]), STAGING);
      const res = last(r.out);
      if (!r.ok || !res?.ok) return fail(res?.error ?? r.out.split('\n').slice(-3).join(' '));
      return json({ ...res, url: `/api/meld/tmp?f=${encodeURIComponent(out.slice(TMP.length + 1))}`, job: r.job.id });
    } catch (e) { return fail(e); }
  }
  if (p === '/api/meld/tmp') {
    const f = q.get('f') ?? ''; if (!/^[\w.-]+\.wav$/.test(f)) return fail('bad name');
    return serveFile(join(TMP, f), req);
  }
  if (p === '/api/meld/render' && m === 'POST') {
    try {
      const b = await body(req); const name = String(b.name ?? '').trim();
      if (!/^[\w][\w .,'()-]{0,60}$/.test(name)) return fail('give the render a short name (letters, numbers, spaces)');
      return json(jobs.start('meld-render', `Render: ${name}`, argv(b, ['--render', name]), STAGING));
    } catch (e) { return fail(e); }
  }
  if (p === '/api/meld/info' && m === 'POST') {
    const b = await body(req); const files = ((b.files as string[]) ?? []).map(abs);
    const r = Bun.spawnSync([PYTHON, 'meld.py', 'info', ...files], { cwd: STAGING });
    return json(last(r.stdout.toString()) ?? { error: r.stderr.toString() });
  }
  void SANDBOX;
  return fail('no such endpoint', 404);
}
