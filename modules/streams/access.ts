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
