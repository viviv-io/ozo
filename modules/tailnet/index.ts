// Tailnet access for the dev server: open ozo on your own phone through `tailscale serve` (tailnet only, never Funnel).
// tailscale serve proxies https://<this Mac>.<tailnet>.ts.net:<port> to 127.0.0.1:<port>, keeping the Host and adding
// Tailscale-User-Login (Tailscale overwrites any copy a client sends). The rules, from maia-ui/tailnet:
//   - ownerHere: owner-only routes (Command center reads: health, timeline, records, privacy audits, docs counts)
//     answer a loopback request, or one to this Mac's own tailnet name from the login this Mac is signed in as.
//     Another tailnet user, a shared or tagged device, or any other Host is refused.
//   - ownerWrite: owner-only runs and writes (scripts runs, captures into Staging) also need the page's Origin to be
//     this Mac (loopback, or https on the tailnet name), so a page on another site the phone opens cannot send them.
//   - Broadcast (stream keys, chat) and the site PIN stay loopback only.
// The tailnet name is read at runtime (tailscale status, cached), never written in the repo.
import { localOrOwner, originHere, tailnetSelf } from 'maia-ui/tailnet';
import { json, type Ctx } from '../../server/http';

export const ownerHere = (req: Request, url: URL) => localOrOwner(url.hostname, req.headers);
export const ownerWrite = (req: Request, url: URL) =>
  ownerHere(req, url) && originHere(req.headers.get('origin')) && req.headers.get('sec-fetch-site') !== 'cross-site';

/** GET /api/tailnet: this Mac's tailnet name (or null), so pages can show phone links. Dev server only. */
export async function routes({ p, m }: Ctx): Promise<Response | null> {
  if (p !== '/api/tailnet' || m !== 'GET') return null;
  return json({ host: tailnetSelf()?.host ?? null });
}
