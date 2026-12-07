// Site PIN routes (dev build only: the server adds them when it runs with --dev; built flavours never import this).
// Loopback only, three ways: the address the request came from, the Host it names, and its Origin when it has one.
// POSTs also need the X-Site-Pin header, which a page on another site can't send without a preflight this server
// never answers. Responses are never cached. GET shows whether there is a PIN, never the PIN; Reveal returns it.
import { fail, json, type Ctx } from '../../server/http';
import { loopback } from '../mode';
import * as pin from './index';
import { liveAll, type Dep, type SiteLive } from './liveness';
import { gateDb } from './instant';
import { hostsOf, probeAll, type Probed } from './probe';

const LOOP_IP = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const originOk = (o: string | null) => { if (!o) return true; try { return loopback(new URL(o).hostname); } catch { return false; } };

/** The deployments of each Pages project (null when Cloudflare is not connected), read only. */
export type Deployments = () => Promise<Record<string, Dep[]> | null>;
const viaCloudflare: Deployments = async () => {
  try {
    const cf = await import('../cloudflare/index');
    const o = await cf.overview();
    if (o.data === 'missing') return null;
    return Object.fromEntries(o.projects.map((p) => [p.name, p.deployments.map((d) => ({ environment: d.environment, created: d.created, stage: d.stage, status: d.status }))]));
  } catch { return null; }
};

/** Asks every site's gate for its guest fingerprint (null when Cloudflare is not connected, so there is nowhere to ask). */
export type Prober = (want: string) => Promise<Probed[] | null>;
const viaProbe: Prober = async (want) => {
  try {
    const cf = await import('../cloudflare/index');
    const o = await cf.overview();
    if (o.data === 'missing') return null;
    return await probeAll(hostsOf(o.projects, pin.PROJECTS, pin.ENVS), want);
  } catch { return null; }
};

export function makeRoutes(api: Pick<typeof pin, 'overview' | 'readPin' | 'reset' | 'push' | 'guest' | 'endGuest'> = pin, deployments: Deployments = viaCloudflare, prober: Prober = viaProbe, mark: typeof pin.markLive = pin.markLive) {
  return async function routes({ p, m, url, req, ip }: Ctx): Promise<Response | null> {
    if (p !== '/api/site-pin' && !p.startsWith('/api/site-pin/')) return null;
    if (!loopback(url.hostname) || !ip || !LOOP_IP.test(ip) || !originOk(req.headers.get('Origin'))) return fail('loopback only', 403);
    if (p === '/api/site-pin') return m === 'GET' ? json(await api.overview()) : fail('GET only', 405);
    // Whether the guest code's pushes have reached the sites: measured from deployments, never from the code.
    if (p === '/api/site-pin/status') {
      if (m !== 'GET') return fail('GET only', 405);
      const o = await api.overview();
      const last = o.state.pushes.find((x) => x.secret === 'GATE_DB');
      if (last && !last.ok) return json({ mode: 'instant', ready: true, sites: pin.PROJECTS.flatMap((project) => pin.ENVS.map((env): SiteLive => ({ project, env, state: 'failed', pushedAt: last.at, deployedAt: null, note: last.note ?? 'the write failed' }))), at: new Date().toISOString() });
      if (o.state.instant) {
        // Instant mode: measured by asking each gate for its fingerprint (no code is sent). The time to live is recorded once.
        const ins = o.state.instant;
        const seen = await prober(ins.fp);
        const ok = (seen ?? []).filter((x) => x.ok).map((x) => `${x.project}/${x.env}`);
        const st = ok.length ? mark(ok, ins.fp) : o.state;
        const liveAt = st.instant?.liveAt ?? ins.liveAt;
        const sites = (seen ?? pin.PROJECTS.flatMap((project) => pin.ENVS.map((env) => ({ project, env, host: null, seen: null, ok: false, note: 'Cloudflare is not connected, so a site cannot be asked' } as Probed)))).map((x): SiteLive => {
          const at = liveAt[`${x.project}/${x.env}`];
          return x.ok || at ? { project: x.project, env: x.env, state: 'live', pushedAt: ins.at, deployedAt: at ?? null, note: at ? `live ${Math.max(0, Math.round((Date.parse(at) - Date.parse(ins.at)) / 1000))} s after it was set` : 'live', ...(at ? { seconds: Math.max(0, Math.round((Date.parse(at) - Date.parse(ins.at)) / 1000)) } : {}) }
            : { project: x.project, env: x.env, state: x.note?.startsWith('Cloudflare') ? 'unknown' : 'waiting', pushedAt: ins.at, deployedAt: null, note: x.note ? x.note : 'asked; not showing the new code yet' };
        });
        return json({ mode: 'instant', ready: true, sites, at: new Date().toISOString() });
      }
      return json({ mode: 'secrets', ready: gateDb() !== null, sites: liveAll(pin.PROJECTS, pin.ENVS, o.state.pushes, await deployments()), at: new Date().toISOString() });
    }
    if (m !== 'POST') return fail('POST only', 405);
    if (req.headers.get('X-Site-Pin') !== '1') return fail('missing X-Site-Pin header', 403);
    try {
      if (p === '/api/site-pin/reveal') { const v = await api.readPin(); return v ? json({ pin: v }) : fail('no PIN in the Keychain yet', 404); }
      if (p === '/api/site-pin/reveal-guest') { const v = await api.readPin(pin.exec, pin.GUEST_SERVICE); return v ? json({ pin: v }) : fail('no guest code in the Keychain', 404); }
      // The code travels in this body only (never a URL), is validated by guest(), and is never echoed back or logged.
      if (p === '/api/site-pin/guest') {
        const raw = await req.text();
        if (raw.length > 200) return fail('too large', 413);
        let b: Record<string, unknown> = {};
        try { b = JSON.parse(raw) as Record<string, unknown>; } catch { return fail('send JSON: {"code":"1234","hours":4}', 400); }
        return json(await api.guest(String(b.code ?? ''), Number(b.hours)));
      }
      if (p === '/api/site-pin/guest-end') return json(await api.endGuest());
      if (p === '/api/site-pin/reset') return json(await api.reset());
      if (p === '/api/site-pin/push') return json(await api.push());
    } catch (e) { return fail(e, 500); }
    return fail('no such endpoint', 404);
  };
}

export const routes = makeRoutes();
