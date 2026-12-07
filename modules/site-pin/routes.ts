// Site PIN routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
// Loopback only, three ways: the address the request came from, the Host it names, and its Origin when it has one.
// POSTs also need the X-Site-Pin header, which a page on another site can't send without a preflight this server
// never answers. Responses are never cached. GET shows whether there is a PIN, never the PIN; Reveal returns it.
import { fail, json, type Ctx } from '../../server/http';
import { loopback } from '../mode';
import * as pin from './index';

const LOOP_IP = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const originOk = (o: string | null) => { if (!o) return true; try { return loopback(new URL(o).hostname); } catch { return false; } };

export function makeRoutes(api: Pick<typeof pin, 'overview' | 'readPin' | 'reset' | 'push'> = pin) {
  return async function routes({ p, m, url, req, ip }: Ctx): Promise<Response | null> {
    if (p !== '/api/site-pin' && !p.startsWith('/api/site-pin/')) return null;
    if (!loopback(url.hostname) || !ip || !LOOP_IP.test(ip) || !originOk(req.headers.get('Origin'))) return fail('loopback only', 403);
    if (p === '/api/site-pin') return m === 'GET' ? json(await api.overview()) : fail('GET only', 405);
    if (m !== 'POST') return fail('POST only', 405);
    if (req.headers.get('X-Site-Pin') !== '1') return fail('missing X-Site-Pin header', 403);
    try {
      if (p === '/api/site-pin/reveal') { const v = await api.readPin(); return v ? json({ pin: v }) : fail('no PIN in the Keychain yet', 404); }
      if (p === '/api/site-pin/reveal-guest') { const v = await api.readPin(pin.exec, pin.GUEST_SERVICE); return v ? json({ pin: v }) : fail('no guest code in the Keychain', 404); }
      if (p === '/api/site-pin/reset') return json(await api.reset());
      if (p === '/api/site-pin/push') return json(await api.push());
    } catch (e) { return fail(e, 500); }
    return fail('no such endpoint', 404);
  };
}

export const routes = makeRoutes();
