// Privacy audit routes (dev build only: the server adds them when it runs with --dev). GET only, this Mac or its owner over the tailnet (modules/tailnet).
import { readFileSync } from 'node:fs';
import { fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import { auditFile, overview } from './index';

export async function routes({ req, p, q, m, url }: Ctx): Promise<Response | null> {
  if (p !== '/api/privacy' && p !== '/api/privacy/report') return null;
  if (m !== 'GET') return fail('read only', 405);
  if (!ownerHere(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
  if (p === '/api/privacy') return json(overview());
  const f = auditFile(q.get('name') ?? '');
  if (!f) return fail('no such audit', 404);
  const type = f.endsWith('.json') ? 'application/json' : 'text/plain';
  return new Response(readFileSync(f), { headers: { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
