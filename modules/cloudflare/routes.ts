// Cloudflare routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
//   GET  /api/cloudflare           the overview (?fresh=1 skips the 30 s cache; ?demo=1 is recorded demo data, no token).
//                                  This Mac, or its owner on the tailnet.
//   GET  /api/cloudflare/analytics  ?range=24h|7d|30d (default 7d): visits, pages, vitals per viviv site and the
//                                  viviv.io zone's traffic (?fresh=1 skips the 60 s cache; ?demo=1 is made-up numbers).
//                                  This Mac, or its owner on the tailnet. Aggregates only.
//   GET  /api/cloudflare/health    the Health tab: per site the live deploy's age, build result, failed builds, commits not yet
//                                  deployed, preview against production, domains, Web Analytics state, plus zone traffic and an
//                                  attention list. Put together from the reads above and the Sites record; read only, ?demo=1 too.
//   POST /api/cloudflare/rollback  { project, to, expectLive }
//   POST /api/cloudflare/domain    { project, name }
//   POST /api/cloudflare/delete    { project, id }
//   POST /api/cloudflare/analytics-off { siteTag }
// Changes come only from the page, after the owner's click and a confirm that names the change: loopback by the peer
// address, the Host and the Origin (which must be present, as a browser sends it), plus the X-Starfield-Confirm header
// (another site's page can't send it without a preflight this server never answers). The MCP server only GETs.
import { body, fail, json, type Ctx } from '../../server/http';
import { loopback } from '../mode';
import { ownerHere } from '../tailnet';
import { analytics, isRange } from './analytics';
import { demoAnalyticsDeps, demoDeps } from './demo';
import * as cf from './index';
import { buildHealth } from './health';
import * as sitesMod from '../sites/index';

const LOOP_IP = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const originLoop = (o: string | null) => { if (!o) return false; try { return loopback(new URL(o).hostname); } catch { return false; } };

export interface Deps { sites?: () => Promise<sitesMod.Overview | null>; cf?: cf.Deps; owner?: (c: Ctx) => boolean; gql?: import('./api').Gql }

export function makeRoutes(d: Deps = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  const deps = d.cf ?? {};
  return async function routes(c: Ctx): Promise<Response | null> {
    const { p, m, req, url, ip } = c;
    if (p !== '/api/cloudflare' && !p.startsWith('/api/cloudflare/')) return null;
    if (p === '/api/cloudflare') {
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (m !== 'GET') return fail('GET only', 405);
      try {
        if (c.q.get('demo') === '1') return json({ ...(await cf.overview({ ...demoDeps(), env: deps.env }, true)), demo: true });
        return json(await cf.overview(deps, c.q.get('fresh') === '1'));
      } catch (e) { return fail(e, 500); }
    }
    if (p === '/api/cloudflare/analytics') {
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (m !== 'GET') return fail('GET only', 405);
      const r = c.q.get('range') ?? '7d';
      if (!isRange(r)) return fail('range is 24h, 7d or 30d', 400);
      try {
        if (c.q.get('demo') === '1') return json({ ...(await analytics({ ...demoAnalyticsDeps(), env: deps.env }, r)), demo: true });
        return json(await analytics({ secret: deps.secret, call: deps.call, gql: d.gql, env: deps.env, now: deps.now }, r, c.q.get('fresh') === '1'));
      } catch (e) { return fail(e, 500); }
    }
    if (p === '/api/cloudflare/health') {
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (m !== 'GET') return fail('GET only', 405);
      try {
        if (c.q.get('demo') === '1') {
          const [o, a] = await Promise.all([cf.overview({ ...demoDeps(), env: deps.env }, true), analytics({ ...demoAnalyticsDeps(), env: deps.env }, '7d')]);
          return json({ ...buildHealth(o, a, null, demoAnalyticsDeps().now?.()), ready: true, why: null, demo: true });
        }
        const fresh = c.q.get('fresh') === '1';
        const [o, a, s] = await Promise.all([
          cf.overview(deps, fresh),
          analytics({ secret: deps.secret, call: deps.call, gql: d.gql, env: deps.env, now: deps.now }, '7d', fresh),
          (d.sites ?? (() => sitesMod.overview()))().catch(() => null),
        ]);
        if (!o.setup.ready) return json({ ...buildHealth(o, null, null, deps.now?.()), ready: false, why: o.why });
        return json({ ...buildHealth(o, a, s, deps.now?.()), ready: true, why: null });
      } catch (e) { return fail(e, 500); }
    }
    if (m !== 'POST') return fail('POST only', 405);
    if (!loopback(url.hostname) || !ip || !LOOP_IP.test(ip) || !originLoop(req.headers.get('Origin'))) return fail('changes only from the page on this Mac', 403);
    if (req.headers.get('X-Starfield-Confirm') !== '1') return fail('missing X-Starfield-Confirm header', 403);
    const b = await body(req);
    try {
      let r: cf.Done | null = null;
      if (p === '/api/cloudflare/rollback') r = await cf.rollback(deps, b);
      else if (p === '/api/cloudflare/domain') r = await cf.attachDomain(deps, b);
      else if (p === '/api/cloudflare/delete') r = await cf.deleteDeployment(deps, b);
      else if (p === '/api/cloudflare/analytics-off') r = await cf.analyticsOff(deps, b);
      if (!r) return fail('no such endpoint', 404);
      return json(r, r.done ? 200 : 409);
    } catch (e) { return fail(e, 500); }
  };
}

export const routes = makeRoutes();
