// Start voice queue routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
//   GET  /api/voice-queue         what's left in the voice queue (counts only) and the Parcel's link. This Mac, or its
//                                 owner on the tailnet.
//   POST /api/voice-queue/start   opens a Claude Code session with /voice-queue (see index.ts). The page on this Mac only,
//                                 after the owner's press: loopback peer, Host and Origin (which must be present, as a
//                                 browser sends it), plus the X-Starfield-Confirm header, the same guard as baton's and
//                                 Cloudflare's changes. Inside starfield the button asks the app instead (no server call).
import { body, fail, json, type Ctx } from '../../server/http';
import { loopback } from '../mode';
import { ownerHere } from '../tailnet';
import * as vq from './index';

const LOOP_IP = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const originLoop = (o: string | null) => { if (!o) return false; try { return loopback(new URL(o).hostname); } catch { return false; } };

/** A change from the page on this Mac: loopback peer and Host, a loopback Origin, and the confirm header. */
export function thisMacPage(c: Ctx): string | null {
  const { req, url, ip } = c;
  if (!loopback(url.hostname) || !ip || !LOOP_IP.test(ip) || !originLoop(req.headers.get('Origin'))) return 'changes only from the page on this Mac';
  if (req.headers.get('sec-fetch-site') === 'cross-site') return 'changes only from the page on this Mac';
  if (req.headers.get('X-Starfield-Confirm') !== '1') return 'missing X-Starfield-Confirm header';
  return null;
}

export interface Deps { owner?: (c: Ctx) => boolean; path?: string; launch?: typeof vq.launch }

export function makeRoutes(d: Deps = {}) {
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  const launch = d.launch ?? vq.launch;
  return async function routes(c: Ctx): Promise<Response | null> {
    const { p, m } = c;
    if (p !== '/api/voice-queue' && !p.startsWith('/api/voice-queue/')) return null;
    if (p === '/api/voice-queue') {
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (m !== 'GET') return fail('GET only', 405);
      return json({ ...vq.readCounts(d.path ?? vq.queuePath()), parcel: vq.PARCEL_URL });
    }
    if (p !== '/api/voice-queue/start') return fail('no such endpoint', 404);
    if (m !== 'POST') return fail('POST only', 405);
    const why = thisMacPage(c);
    if (why) return fail(why, 403);
    const b = await body(c.req);
    try {
      const r = await launch({ via: b.via === 'terminal' ? 'terminal' : 'auto' });
      return json(r, r.started ? 200 : 500);
    } catch (e) { return fail(e, 500); }
  };
}

export const routes = makeRoutes();
