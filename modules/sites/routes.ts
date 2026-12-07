// Sites routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
// GET only, this Mac or the owner over the tailnet (ownerHere in modules/tailnet), read only:
//   GET /api/sites         every site's live build, repo, gate, health dot, and the full deploy history
//   GET /api/sites/status  the pipeline only (status.json), cheap enough to poll every few seconds
import { fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import * as sites from './index';

export interface Deps extends sites.Deps { owner?: (c: Ctx) => boolean }

export function makeRoutes(d: Deps = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  return async function routes(c: Ctx): Promise<Response | null> {
    const { p, m } = c;
    if (p !== '/api/sites' && !p.startsWith('/api/sites/')) return null;
    if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
    if (m !== 'GET') return fail('GET only', 405);
    try {
      if (p === '/api/sites') return json(await sites.overview(d));
      if (p === '/api/sites/status') return json(sites.readStatus(d.dir ?? sites.deploysDir()));
    } catch (e) { return fail(e, 500); }
    return fail('no such endpoint', 404);
  };
}

export const routes = makeRoutes();
