// GET /api/command-board: the Card Board's own reads (see index.ts). Dev server only; this Mac or its owner on the tailnet.
import { fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import { readBoard } from './index';

export function makeRoutes(d: { owner?: (c: Ctx) => boolean; read?: typeof readBoard } = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  const read = d.read ?? readBoard;
  return async function routes(c: Ctx): Promise<Response | null> {
    if (c.p !== '/api/command-board') return null;
    if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
    if (c.m !== 'GET') return fail('GET only', 405);
    return json(read());
  };
}
export const routes = makeRoutes();
