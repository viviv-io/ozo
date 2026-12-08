// Approve inbox routes (dev build only).
//   GET  /api/inbox          every row waiting for the owner's yes (this Mac, or its owner on the tailnet)
//   POST /api/inbox/ask      an agent posts a decision or a pull request to approve (this Mac only; it adds a row, presses nothing)
//   POST /api/inbox/decide   {id, choice, nonce}   the owner's pick for a decision; written to the records file for the agent
//   POST /api/inbox/merge    {id, hash, nonce}     fast-forward merge of a pull request through Umbra
//   POST /api/inbox/promote  {repo, hash, nonce, dry}   Promote dev: fast-forward main to dev's tip through Umbra. This Mac's
//                            own page only (loopback and X-Starfield-Confirm, besides the checks every press gets); dry: checks only
// Deploys use /api/sites/approve and the station uses /api/station-source/<action>: the same presses as their own pages.
// decide and merge come only from the page itself: owner, same-origin browser request, single-use nonce (sites/approve.ts).
import { body, fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import { loopback } from '../mode';
import { mintNonce, sameOrigin, takeNonce } from '../sites/approve';
import * as inb from './index';

const LOOP_IP = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;

export function makeRoutes(d: inb.Deps & { owner?: (c: Ctx) => boolean } = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  return async function routes(c: Ctx): Promise<Response | null> {
    const { p, m, req, url, ip } = c;
    if (p !== '/api/inbox' && !p.startsWith('/api/inbox/')) return null;
    try {
      if (p === '/api/inbox') {
        if (m !== 'GET') return fail('GET only', 405);
        if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
        return json(await inb.inbox(d));
      }
      if (m !== 'POST') return fail('POST only', 405);
      if (p === '/api/inbox/ask') {
        if (!loopback(url.hostname) || !ip || !LOOP_IP.test(ip)) return fail('agents post from this Mac only', 403);
        const r = inb.checkAsk(await body(req));
        if (!r.ask) return fail(r.why ?? 'not valid', 400);
        if (inb.readRecords(d.file ?? inb.inboxFile()).asks.some((a) => a.id === r.ask!.id)) return fail('that id is already posted', 409);
        inb.append(r.ask as unknown as Record<string, unknown>, d.file ?? inb.inboxFile());
        return json({ ok: true, id: r.ask.id }, 201);
      }
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (!sameOrigin(req, url)) return fail('only the Approve inbox itself can press this', 403);
      const b = await body(req);
      if (p === '/api/inbox/promote') {
        if (!loopback(url.hostname) || !ip || !LOOP_IP.test(ip)) return fail('Promote dev works only from this Mac', 403);
        if (req.headers.get('X-Starfield-Confirm') !== '1') return fail('missing X-Starfield-Confirm header', 403);
        if (!takeNonce(b.nonce)) return fail('this page load is out of date: reload the page and press again', 403);
        if (typeof b.repo !== 'string' || typeof b.hash !== 'string') return fail('a repository and dev\'s commit are needed', 400);
        const r = await inb.promoteDev(b.repo, b.hash, d.run, b.dry === true);
        return json(r, r.ok ? 200 : 409);
      }
      if (!takeNonce(b.nonce)) return fail('this page load is out of date: reload the page and press again', 403);
      const file = d.file ?? inb.inboxFile();
      const rec = inb.readRecords(file);
      const ask = rec.asks.find((a) => a.id === b.id);
      if (!ask || rec.answers[ask.id]) return fail('that row is not waiting any more', 409);
      if (p === '/api/inbox/decide') {
        const ch = ask.choices.find((x) => x.id === b.choice);
        if (ask.kind !== 'decision' || !ch) return fail('no such choice', 400);
        inb.append({ answer: true, id: ask.id, choice: ch.id, at: new Date().toISOString() }, file);
        return json({ ok: true, choice: ch.id, label: ch.label });
      }
      if (p === '/api/inbox/merge') {
        if (ask.kind !== 'pr' || typeof b.hash !== 'string' || !/^[0-9a-f]{7,40}$/.test(b.hash)) return fail('a pull request and its commit are needed', 400);
        const r = await inb.mergePr(ask, b.hash, d.run);
        if (r.ok) inb.append({ answer: true, id: ask.id, choice: 'merged', at: new Date().toISOString() }, file);
        inb.resetCache();
        return json(r, r.ok ? 200 : 409);
      }
    } catch (e) { return fail(e, 500); }
    return fail('no such endpoint', 404);
  };
}
export const routes = makeRoutes();
export { mintNonce };
