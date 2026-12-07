// Station source routes (dev build only: the server adds them with --dev; built flavours never import this).
//   GET  /api/station-source              where the station Mac's standby runs, both builds, its streams, the job
//                                         (?fresh=1 skips the 10 s cache). This Mac, or its owner on the tailnet.
//   POST /api/station-source/<action>     prepare | switch | back | restart, body { stopLive?: true }
// Changes come only from the page on this Mac, after the owner's click and a ChangeConfirm: loopback peer, Host and
// Origin (which must be present, as a browser sends it), plus the X-Starfield-Confirm header.
import { body, fail, json, type Ctx } from '../../server/http';
import { loopback } from '../mode';
import { ownerHere } from '../tailnet';
import * as src from './index';

const LOOP_IP = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const originLoop = (o: string | null) => { if (!o) return false; try { return loopback(new URL(o).hostname); } catch { return false; } };

export function makeRoutes(d: src.Deps & { owner?: (c: Ctx) => boolean } = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  return async function routes(c: Ctx): Promise<Response | null> {
    const { p, m, req, url, ip } = c;
    if (p !== '/api/station-source' && !p.startsWith('/api/station-source/')) return null;
    if (p === '/api/station-source') {
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (m !== 'GET') return fail('GET only', 405);
      try { return json(await src.overview(d, c.q.get('fresh') === '1')); } catch (e) { return fail(e, 500); }
    }
    if (m !== 'POST') return fail('POST only', 405);
    if (!loopback(url.hostname) || !ip || !LOOP_IP.test(ip) || !originLoop(req.headers.get('Origin'))) return fail('changes only from the page on this Mac', 403);
    if (req.headers.get('X-Starfield-Confirm') !== '1') return fail('missing X-Starfield-Confirm header', 403);
    const a = p.slice('/api/station-source/'.length) as src.Action;
    if (!src.ACTIONS.includes(a)) return fail('no such action', 404);
    const b = (await body(req).catch(() => ({}))) as { stopLive?: unknown };
    try {
      const r = await src.start(a, { stopLive: b?.stopLive === true }, d);
      return json(r, r.job && !r.why ? 202 : 409);
    } catch (e) { return fail(e, 500); }
  };
}

export const routes = makeRoutes();
