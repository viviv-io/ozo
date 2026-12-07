// Preview routes (dev build only), this Mac or its owner on the tailnet, as the web rail:
//   GET  /api/previews        every preview: address (local and tailnet), running or not, set up or not
//   POST /api/previews/start  { id }   runs the command the owner set in previews.json for it
//   POST /api/previews/stop   { id }   stops one this server started
// Changes need the X-Previews: 1 header, which a page on another site can't send without a preflight this server never answers.
import { body, fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import * as previews from './index';

export interface RouteDeps extends previews.Deps { owner?: (c: Ctx) => boolean }

export function makeRoutes(d: RouteDeps = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  return async function routes(c: Ctx): Promise<Response | null> {
    if (!c.p.startsWith('/api/previews')) return null;
    if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
    if (c.p === '/api/previews' && c.m === 'GET') return json({ previews: await previews.list(d), at: new Date().toISOString() });
    if (c.m !== 'POST' || (c.p !== '/api/previews/start' && c.p !== '/api/previews/stop')) return fail('not found', 404);
    if (c.req.headers.get('X-Previews') !== '1') return fail('missing X-Previews header', 403);
    const id = String(((await body(c.req)) as { id?: unknown }).id ?? '');
    return json(c.p.endsWith('/start') ? await previews.start(id, d) : previews.stop(id));
  };
}
export const routes = makeRoutes({ sites: ['viviv-site', 'ozo-site', 'ozo-fm', 'ozo-studio'] });
