// Promo routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
// Reads (the gallery, a file, the picked passes) answer this Mac and the owner over the tailnet (ownerHere in
// modules/tailnet), so hypership on his iPhone and iPad can show them. Hand ticks (status, posted, calendar)
// also take the owner over the tailnet, with an X-Promo header and an Origin on this machine. Running the promo
// command and opening Finder are this Mac only: loopback address, loopback Host, no tailnet header, loopback Origin.
import { fail, json, body, type Ctx } from '../../server/http';
import { ownerHere, ownerWrite } from '../tailnet';
import { loopback } from '../mode';
import * as promo from './index';
import { running, start } from '../runner/jobs';
import { existsSync } from 'node:fs';
import { basename, extname } from 'node:path';

const LOOP_IP = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const loopOrigin = (o: string | null) => { if (!o) return true; try { return loopback(new URL(o).hostname); } catch { return false; } };
/** Straight from this Mac: not through tailscale serve, not from a page elsewhere. */
/** A write's Origin, when it sends one, is this page's own (loopback or the same tailnet name). */
const originOk = (o: string | null, url: URL) => { if (!o) return true; try { const u = new URL(o); return loopback(u.hostname) || u.hostname === url.hostname; } catch { return false; } };
export const thisMac = ({ url, req, ip }: Ctx) => loopback(url.hostname) && Boolean(ip && LOOP_IP.test(ip)) && !req.headers.get('tailscale-user-login') && !req.headers.get('x-forwarded-for') && loopOrigin(req.headers.get('Origin'));

export interface Deps {
  dir?: string; designPass?: string;
  run?: (argv: string[], cwd: string) => { id: number };
  open?: (path: string) => void;
  owner?: (c: Ctx) => boolean;
}

export function makeRoutes(d: Deps = {}) {
  const dir = () => d.dir ?? promo.PROMO_DIR, dp = () => d.designPass ?? promo.DESIGN_PASS;
  const owner = d.owner ?? ((c: Ctx) => ownerHere(c.req, c.url));
  const writer = d.owner ?? ((c: Ctx) => ownerWrite(c.req, c.url));
  const run = d.run ?? ((argv, cwd) => start('promo', `Promo: ${argv.at(-1)}`, argv, cwd));
  const open = d.open ?? ((p: string) => { Bun.spawn(['open', p], { stdout: 'ignore', stderr: 'ignore' }); });
  return async function routes(c: Ctx): Promise<Response | null> {
    const { p, m, q, req } = c;
    if (p !== '/api/promo' && !p.startsWith('/api/promo/')) return null;
    if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
    if (m === 'GET') {
      if (p === '/api/promo') {
        const pieces = promo.listPieces(dir());
        return json({ dir: dir().replace(/^\/Users\/[^/]+/, '~'), exists: existsSync(dir()), pieces, calendar: promo.readState(dir()).calendar, passes: promo.pickedPasses(dp()), platforms: promo.PLATFORMS, here: thisMac(c) });
      }
      if (p === '/api/promo/file') {
        const abs = promo.pieceFile(q.get('piece') ?? '', q.get('file') ?? '', dir());
        if (!abs) return fail('no such file', 404);
        const headers: Record<string, string> = { 'Content-Type': promo.MIME[extname(abs).toLowerCase()]!, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
        // An SVG opened on its own runs as a page on this origin: no scripts, no outside loads, styles and inline images only.
        if (headers['Content-Type'] === 'image/svg+xml') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox";
        if (q.get('download') === '1') headers['Content-Disposition'] = `attachment; filename="${basename(abs).replace(/"/g, '')}"`;
        return new Response(Bun.file(abs), { headers });
      }
      return fail('no such endpoint', 404);
    }
    if (m !== 'POST') return fail('GET or POST', 405);
    if (req.headers.get('X-Promo') !== '1') return fail('missing X-Promo header', 403);
    if (!writer(c) || !originOk(req.headers.get('Origin'), c.url)) return fail('origin not on this machine', 403);
    const b = await body(req);
    try {
      if (p === '/api/promo/state') {
        const ids = promo.listPieces(dir()).map((x) => x.id);
        const s = promo.applyChange(promo.readState(dir()), b, ids);
        promo.writeState(s, dir());
        return json({ ok: true, calendar: s.calendar, pieces: s.pieces });
      }
      // Below: this Mac only (the iOS app shows these as "on the Mac only").
      if (!thisMac(c)) return fail('on the Mac only', 403);
      if (p === '/api/promo/make') {
        const pass = String(b.pass ?? '');
        if (!promo.pickedPasses(dp()).some((x) => x.name === pass)) return fail('pick a pass that has picks', 400);
        if (!d.run && running('promo')) return fail('a promo run is already going; one at a time', 409);
        const job = run(['bun', 'run', 'promo', pass], dp());
        return json({ ok: true, job: { id: job.id, title: `Promo: ${pass}`, status: 'running', started: Date.now(), tool: 'promo' } });
      }
      if (p === '/api/promo/open') {
        const where = b.piece ? promo.pieceDir(String(b.piece), dir()) : dir();
        if (!where) return fail('no such piece', 404);
        open(where);
        return json({ ok: true });
      }
    } catch (e) { return fail(e, 400); }
    return fail('no such endpoint', 404);
  };
}

export const routes = makeRoutes();
