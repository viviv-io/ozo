// The addresses a Pages project is live at (pure, so the page can use it too).
/** The addresses a project is live at, in the order the page shows them: each custom domain (a link once active, else
 *  its status), the pages.dev address, then the live deployment's own URL. */
export interface LiveLink { kind: 'domain' | 'pages' | 'deployment'; label: string; url: string | null; status: string | null }
export function liveLinks(p: { domains: Array<{ name: string; status: string }>; subdomain: string | null; live: { url: string | null } | null }): LiveLink[] {
  const out: LiveLink[] = p.domains.map((d) => ({ kind: 'domain' as const, label: d.name, url: d.status === 'active' ? `https://${d.name}` : null, status: d.status }));
  if (p.subdomain) out.push({ kind: 'pages', label: p.subdomain, url: `https://${p.subdomain}`, status: null });
  const u = p.live?.url && /^https:\/\/[a-z0-9.-]+\/?$/i.test(p.live.url) ? p.live.url.replace(/\/$/, '') : null;
  if (u && !out.some((x) => x.url === u)) out.push({ kind: 'deployment', label: u.replace(/^https:\/\//, ''), url: u, status: null });
  return out;
}
