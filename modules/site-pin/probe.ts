// Is the guest state live on a site? Ask the site's gate for its public fingerprint (GET /__gate/guest-probe) and compare with
// the fingerprint of what was just written. No code is sent; the fingerprint is a one-way digest of the hash and end time.
export interface SiteHost { project: string; env: string; host: string | null }
export type Fetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
export interface Probed { project: string; env: string; host: string | null; seen: string | null; ok: boolean; note?: string }

interface Dom { name: string; status: string }
interface Dep { environment: string; url: string | null; created: string | null }
interface Proj { name: string; domains: Dom[]; live?: { url: string | null } | null; deployments: Dep[] }

/** Where to ask for each project and environment: its active custom domain (else its pages.dev name) for production, and the
 *  newest preview deployment's address for preview. */
export function hostsOf(projects: readonly Proj[], names: readonly string[], envs: readonly string[]): SiteHost[] {
  const out: SiteHost[] = [];
  for (const n of names) {
    const p = projects.find((x) => x.name === n);
    for (const env of envs) {
      let host: string | null = null;
      if (env === 'production') host = p?.domains.find((d) => d.status === 'active' && !d.name.endsWith('.pages.dev'))?.name ?? (p ? `${n}.pages.dev` : null);
      else { const d = [...(p?.deployments ?? [])].filter((x) => x.environment === 'preview' && x.url).sort((a, b) => Date.parse(b.created ?? '') - Date.parse(a.created ?? ''))[0]; host = d?.url ? d.url.replace(/^https?:\/\//, '') : null; }
      out.push({ project: n, env, host });
    }
  }
  return out;
}

export async function probeOne(h: SiteHost, want: string, f: Fetch = fetch as unknown as Fetch, timeoutMs = 4000): Promise<Probed> {
  if (!h.host) return { ...h, seen: null, ok: false, note: 'no address to ask' };
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await f(`https://${h.host}/__gate/guest-probe`, { signal: ctl.signal, headers: { 'Cache-Control': 'no-cache' } });
    if (!r.ok) return { ...h, seen: null, ok: false, note: 'the gate does not answer the probe yet (old build)' };
    const v = ((await r.json()) as { v?: unknown }).v;
    const seen = typeof v === 'string' ? v : null;
    return { ...h, seen, ok: seen === want };
  } catch { return { ...h, seen: null, ok: false, note: 'no answer' }; } finally { clearTimeout(t); }
}
export const probeAll = (hosts: readonly SiteHost[], want: string, f?: Fetch) => Promise.all(hosts.map((h) => probeOne(h, want, f)));
