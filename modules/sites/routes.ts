// Sites routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
// This Mac or the owner over the tailnet (ownerHere in modules/tailnet). Everything is read only except one press:
//   GET  /api/sites          every site's live build, repo, gate, health dot, and the full deploy history
//   GET  /api/sites/status   the pipeline only (status.json), cheap enough to poll every few seconds
//   GET  /api/sites/nonce    a single-use nonce for the page's Approve And Go Live press (same-origin browser only)
//   POST /api/sites/approve  {site, commit, dist, nonce}: runs exactly `deploy approve ...` for that waiting row (approve.ts)
import { body, fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import * as sites from './index';
import { approveArgs, explainRefusal, checkApprove, mintNonce, runDeploy, sameOrigin, takeNonce, type Run } from './approve';

export interface Deps extends sites.Deps { owner?: (c: Ctx) => boolean; run?: Run; dryRun?: boolean }

export function makeRoutes(d: Deps = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  return async function routes(c: Ctx): Promise<Response | null> {
    const { p, m } = c;
    if (p !== '/api/sites' && !p.startsWith('/api/sites/')) return null;
    if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
    try {
      if (p === '/api/sites/approve') {
        if (m !== 'POST') return fail('POST only', 405);
        if (!sameOrigin(c.req, c.url)) return fail('only the Sites page itself can press this', 403);
        const b = await body(c.req);
        if (!takeNonce(b.nonce)) return fail('this page load is out of date: reload the page and press again', 403);
        const chk = checkApprove(sites.readStatus(d.dir ?? sites.deploysDir()), b.site, b.commit, b.dist);
        if (!chk.ok) return fail(chk.why, chk.status);
        const dry = d.dryRun ?? process.env.OZO_APPROVE_DRY_RUN === '1';
        const r = await (d.run ?? runDeploy)(approveArgs(b.site as string, b.commit as string, b.dist as string, dry));
        const message = r.out.split('\n').slice(-6).join('\n');
        // A refusal comes back as plain words in `error` (the page shows it), with the tool's own text in `message`.
        return json({ ok: r.code === 0, dryRun: dry, message, url: r.code === 0 && !dry ? chk.row.url : null, ...(r.code === 0 ? {} : { error: explainRefusal(r.out) }) }, r.code === 0 ? 200 : 502);
      }
      if (m !== 'GET') return fail('GET only', 405);
      if (p === '/api/sites/nonce') return sameOrigin(c.req, c.url) ? json({ nonce: mintNonce() }) : fail('only the Sites page itself can ask', 403);
      if (p === '/api/sites') return json(await sites.overview(d));
      if (p === '/api/sites/status') return json(sites.readStatus(d.dir ?? sites.deploysDir()));
    } catch (e) { return fail(e, 500); }
    return fail('no such endpoint', 404);
  };
}

export const routes = makeRoutes();
