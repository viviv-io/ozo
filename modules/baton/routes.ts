// baton routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
//   GET  /api/baton           the board: issues by state, waiting on the owner, machines, hand-offs (?fresh=1 skips the
//                             60 s cache). This Mac, or its owner on the tailnet.
//   POST /api/baton/label     { number, from, to }   open ↔ waiting-on-owner, open/waiting → done (closes), done → open (reopens)
//   POST /api/baton/comment   { number, body }       refused if it carries personal data (see privacyProblem)
//   POST /api/baton/heartbeat?issue=N   one plain-text status line (context/reporting.md), at most 300 bytes, from this
//                             Mac or the tailnet only (never Funnel, never a page on another site), rate-limited per
//                             sender. Kept in memory as the latest per issue; never written anywhere, never sent to GitHub.
// Changes come only from the page on this Mac, after the owner's click and a ChangeConfirm: loopback peer, Host and
// Origin (which must be present, as a browser sends it), plus the X-Starfield-Confirm header. The MCP server only GETs.
import { body, fail, json, type Ctx } from '../../server/http';
import { loopback } from '../mode';
import { ownerHere } from '../tailnet';
import { isTailnetHost, originHere, tailnetHost } from 'maia-ui/tailnet';
import * as baton from './index';
import { HEARTBEAT_MAX_BYTES, parseStatus, rateLimiter, rememberBeat } from './status';

const LOOP_IP = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const originLoop = (o: string | null) => { if (!o) return false; try { return loopback(new URL(o).hostname); } catch { return false; } };

const TAILNET_IP = /^(100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|fd7a:115c:a1e0:[0-9a-f:]*|::ffff:100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)$/i;

/** Who may send a heartbeat: this Mac (loopback peer and Host), a tailnet peer, or `tailscale serve` on this Mac's
 *  tailnet name; never a Funnel request, never another Host (DNS rebinding), never a page from another site. Returns
 *  the sender's key for the rate limit, or null. */
export function heartbeatSender(c: Ctx, tailnetName: string | null = tailnetHost()): string | null {
  const h = c.req.headers, ip = c.ip ?? '';
  if (h.get('tailscale-funnel-request')) return null;
  if (!originHere(h.get('origin'), tailnetName) || h.get('sec-fetch-site') === 'cross-site') return null;
  const host = c.url.hostname;
  const loopHost = loopback(host), tailHost = Boolean(tailnetName) && isTailnetHost(host, tailnetName);
  if (LOOP_IP.test(ip)) {
    if (loopHost && !h.get('tailscale-user-login')) return 'this-mac';
    if (tailHost) return `tailnet:${h.get('tailscale-user-login') ?? ''}:${(h.get('x-forwarded-for') ?? '').split(',')[0]!.trim()}`;
    return null;
  }
  if (TAILNET_IP.test(ip) && (tailHost || /^(100\.|\[?fd7a:)/i.test(host))) return `tailnet:${ip}`;
  return null;
}

export interface Deps { baton?: baton.Deps; owner?: (c: Ctx) => boolean; sender?: (c: Ctx) => string | null; limit?: (sender: string) => boolean; now?: () => number }

export function makeRoutes(d: Deps = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  const deps = d.baton ?? {};
  const sender = d.sender ?? ((c: Ctx) => heartbeatSender(c));
  const limit = d.limit ?? rateLimiter(12, 60_000);
  const now = d.now ?? Date.now;
  return async function routes(c: Ctx): Promise<Response | null> {
    const { p, m, req, url, ip } = c;
    if (p !== '/api/baton' && !p.startsWith('/api/baton/')) return null;
    if (p === '/api/baton') {
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (m !== 'GET') return fail('GET only', 405);
      try { return json(baton.live(await baton.overview(deps, c.q.get('fresh') === '1'), now())); } catch (e) { return fail(e, 500); }
    }
    if (p === '/api/baton/heartbeat') {
      if (m !== 'POST') return fail('POST only', 405);
      const who = sender(c);
      if (!who) return fail('heartbeats come from this Mac or the tailnet only', 403);
      if (!limit(who)) return fail('too many heartbeats; one every few seconds at most', 429);
      if (Number(req.headers.get('content-length') ?? 0) > HEARTBEAT_MAX_BYTES) return fail(`one line, at most ${HEARTBEAT_MAX_BYTES} bytes`, 413);
      const raw = await req.text().catch(() => '');
      if (new TextEncoder().encode(raw).length > HEARTBEAT_MAX_BYTES) return fail(`one line, at most ${HEARTBEAT_MAX_BYTES} bytes`, 413);
      let text = raw.trim();
      let issue = Number(c.q.get('issue') ?? NaN);
      const lead = /^#(\d{1,7})\s+/.exec(text);
      if (lead) { issue = Number(lead[1]); text = text.slice(lead[0].length); }
      if (!Number.isInteger(issue) || issue <= 0 || issue >= 1e7) return fail('say which issue: ?issue=N or a leading #N', 400);
      if (text.includes('\n')) return fail('one line only', 400);
      const s = parseStatus(text, new Date(now()).toISOString(), 'heartbeat');
      if (!s) return fail('not a status line (see context/reporting.md in baton)', 400);
      const priv = baton.privacyProblem(text);
      if (priv) return fail(`baton holds no personal data, and this has ${priv}`, 400);
      const known = baton.cached();
      if (known && known.data !== 'missing' && !known.issues.some((i) => i.number === issue)) return fail(`no issue #${issue} in baton`, 404);
      rememberBeat(issue, s);
      return json({ ok: true, issue, state: s.state, sub: s.sub }, 202);
    }
    if (m !== 'POST') return fail('POST only', 405);
    if (!loopback(url.hostname) || !ip || !LOOP_IP.test(ip) || !originLoop(req.headers.get('Origin'))) return fail('changes only from the page on this Mac', 403);
    if (req.headers.get('X-Starfield-Confirm') !== '1') return fail('missing X-Starfield-Confirm header', 403);
    const b = await body(req);
    try {
      let r: baton.Done | null = null;
      if (p === '/api/baton/label') r = await baton.relabel(deps, b);
      else if (p === '/api/baton/comment') r = await baton.comment(deps, b);
      if (!r) return fail('no such endpoint', 404);
      return json(r, r.done ? 200 : 409);
    } catch (e) { return fail(e, 500); }
  };
}

export const routes = makeRoutes();
