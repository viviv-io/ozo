// Who may use the Streams page's routes. This Mac always; this Mac's tailnet name or address only when station.json
// says "streams": { "tailnet": true } (off by default: the owner turns it on himself). No host name is written anywhere:
// the tailnet name is read from `tailscale status --json` when the page asks. Pure (tested).

const LOOP = /^(127\.\d+\.\d+\.\d+|localhost|\[?::1\]?)$/i;
/** A tailnet address: 100.64.0.0/10 (Tailscale's range) or a MagicDNS name under ts.net. */
export function tailnetHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(h)) return true;
  const m = h.match(/^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return Boolean(m && Number(m[1]) >= 64 && Number(m[1]) <= 127 && Number(m[2]) <= 255 && Number(m[3]) <= 255);
}
export const hostAllowed = (host: string, tailnet: boolean) => LOOP.test(host) || (tailnet && tailnetHost(host));

/** A write must come from a page served by the same host (a browser always sends Origin on a cross-site write). */
export function originAllowed(origin: string | null, host: string, tailnet: boolean): boolean {
  if (!origin) return true; // not from a browser page (curl on this Mac)
  try { const o = new URL(origin); return o.hostname === host && hostAllowed(o.hostname, tailnet); } catch { return false; }
}

/** This Mac's MagicDNS name from `tailscale status --json` (null when Tailscale isn't running or has no name). */
export function tailnetName(statusJson: string): string | null {
  try {
    const s = JSON.parse(statusJson) as { BackendState?: string; Self?: { DNSName?: string } };
    if (s.BackendState && s.BackendState !== 'Running') return null;
    const n = s.Self?.DNSName?.replace(/\.$/, '') ?? '';
    return tailnetHost(n) ? n : null;
  } catch { return null; }
}

// ---------- the owner's own devices (8 Dec 2026) ----------
// With "streams": { "tailnet": true } the Streams page and its cards also answer the owner's iPad and iPhone, and only
// them: the request comes through `tailscale serve` to this Mac's own tailnet name, from the Tailscale login this Mac
// is signed in as (maia-ui/tailnet localOrOwner: another tailnet user, a shared or tagged device, or any other host is
// refused). A write over the tailnet also needs a page on this Mac's own name (Origin), no cross-site fetch, and the
// X-Starfield-Confirm header (a header a page on another site can't send without asking first). Go live stays this
// Mac only. Off by default. Pure (tested): the caller passes what it read.
export interface Asked { hostname: string; method: string; origin: string | null; fetchSite: string | null; confirm: string | null; viaTailnet: boolean }
export interface Owner { localOrOwner: boolean; originHere: boolean }
/** Why a Streams request is refused, or null to let it through. */
export function refuse(a: Asked, tailnet: boolean, o: Owner): string | null {
  const loop = LOOP.test(a.hostname) && !a.viaTailnet;
  if (loop) return a.method !== 'GET' && !originAllowed(a.origin, a.hostname, false) ? 'not from this page' : null;
  if (!tailnet) return 'this Mac only (turn on "streams": { "tailnet": true } in station.json for your own devices on the tailnet)';
  if (!o.localOrOwner) return 'this Mac or its owner on the tailnet only';
  if (a.method === 'GET') return null;
  if (!a.origin || !o.originHere || a.fetchSite === 'cross-site') return 'not from this page';
  if (a.confirm !== '1') return 'missing X-Starfield-Confirm header';
  return null;
}
