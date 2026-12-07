import { body, fail, json, type Ctx } from '../../server/http';
import { RIGHTS, credit, mark, type Rights } from './index';

export async function routes({ req, p, q, m }: Ctx): Promise<Response | null> {
  if (p === '/api/credits' && m === 'GET') { const ps = q.getAll('p'); return ps.length ? json(credit(ps)) : fail('give ?p='); }
  if (p === '/api/credits' && m === 'POST') { const b = await body(req); return json(credit((b.paths as string[]) ?? [])); }
  if (p === '/api/rights' && m === 'GET') return json({ statuses: RIGHTS });
  if (p === '/api/rights' && m === 'POST') { const b = await body(req); try { return json(mark(String(b.path), String(b.rights) as Rights)); } catch (e) { return fail(e); } }
  return null;
}
