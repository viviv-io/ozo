// Generate routes: the index (read) and the play log (the one write route, which refuses any path outside
// Staging/Generate/sessions). Audio itself comes through the library module's /api/audio.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { body, fail, json, type Ctx } from '../../server/http';
import { STAGING } from '../library';

/** The log file for a session id, or an error: ids are letters, digits, dash and underscore, and land only in sessions/. */
export function logPath(staging: string, session: string): string {
  if (!/^[\w-]{1,80}$/.test(session)) throw new Error('bad session id');
  const root = resolve(staging, 'Generate', 'sessions');
  const p = resolve(root, `${session}.jsonl`);
  if (!p.startsWith(root + sep)) throw new Error('outside Staging/Generate/sessions');
  return p;
}

/** Append events as JSON lines. Each event must be a plain object; at most 5000 per call. */
export function appendLog(staging: string, session: string, events: unknown): number {
  const p = logPath(staging, session);
  if (!Array.isArray(events) || events.length > 5000 || events.some((e) => !e || typeof e !== 'object' || Array.isArray(e))) throw new Error('events: a list of objects');
  mkdirSync(resolve(p, '..'), { recursive: true });
  if (events.length) appendFileSync(p, events.map((e) => JSON.stringify({ session, ...(e as object) })).join('\n') + '\n');
  return events.length;
}

export async function routes({ req, p, m }: Ctx): Promise<Response | null> {
  if (p === '/api/generate/index' && m === 'GET') {
    const f = join(STAGING, 'generate-index.json');
    if (!existsSync(f)) return fail('no index yet: run Staging/gen_index.py (tool generate_index)', 404);
    return new Response(readFileSync(f), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
  if (p === '/api/generate/log' && m === 'POST') {
    const b = await body(req);
    try { return json({ ok: true, wrote: appendLog(STAGING, String(b.session ?? ''), b.events) }); } catch (e) { return fail(e, 400); }
  }
  return null;
}
