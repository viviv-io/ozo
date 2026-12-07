import { fail, json, type Ctx } from '../../server/http';
import { list, merges, read, search } from './index';

export async function routes({ p, q }: Ctx): Promise<Response | null> {
  if (p === '/api/docs') return json(list());
  if (p === '/api/docs/read') { try { return json(read(q.get('slug') ?? '')); } catch (e) { return fail(e, 404); } }
  if (p === '/api/docs/search') return json(search(q.get('q') ?? ''));
  if (p === '/api/docs/history') return json(merges(Number(q.get('n') ?? 60)));
  return null;
}
