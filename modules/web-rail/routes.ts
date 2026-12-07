// Web stuff rail routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
// This Mac, or its owner on the tailnet (ownerHere), as the Sites page:
//   GET  /api/web-rail   the docked list (~/.config/ozo/web-rail.json), shared with starfield's floating browser
//   POST /api/web-rail   one change ({op: dock | undock | rename | step | move | reorder | fold, …}); needs the
//                        X-Web-Rail: 1 header, which a page on another site can't send without a preflight this server
//                        never answers. Answers the rail as it is after the change.
import { body, fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import * as rail from './index';

export interface Deps { path?: string; owner?: (c: Ctx) => boolean }

export function makeRoutes(d: Deps = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  return async function routes(c: Ctx): Promise<Response | null> {
    if (c.p !== '/api/web-rail') return null;
    if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
    const path = d.path ?? rail.railPath();
    if (c.m === 'GET') return json({ ...rail.read(path), path: path.replace(/^\/Users\/[^/]+/, '~') });
    if (c.m !== 'POST') return fail('GET or POST only', 405);
    if (c.req.headers.get('X-Web-Rail') !== '1') return fail('missing X-Web-Rail header', 403);
    try { return json(rail.apply((await body(c.req)) as unknown as rail.Change, path)); } catch (e) { return fail(e, 400); }
  };
}

export const routes = makeRoutes();
