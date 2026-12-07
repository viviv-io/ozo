// starfield's quick links (dev build only): every local server, read at run time from the health list
// (Docs/health.json) and `tailscale serve status --json`. The machine's tailnet name comes from the CLI, never a file.
// No values, no secrets: names, ports and the two addresses for each.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tailnetHost } from 'maia-ui/tailnet';
import { loadCfg, DEFAULT_FILE } from '../health';
import { SANDBOX } from '../library';

export interface ServeEntry { port: number; target: number | null }
export interface StationLink { id: string; name: string; group: string; port: number; local: string | null; tailnet: string | null }

/** `tailscale serve status --json` → which tailnet port proxies which local port. */
export function parseServe(json: unknown): ServeEntry[] {
  const s = json as { TCP?: Record<string, unknown>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }> };
  const out = new Map<number, number | null>();
  for (const k of Object.keys(s?.TCP ?? {})) if (/^\d+$/.test(k)) out.set(Number(k), null);
  for (const [hostPort, v] of Object.entries(s?.Web ?? {})) {
    const port = Number(hostPort.split(':').at(-1)); if (!port) continue;
    const proxy = v.Handlers?.['/']?.Proxy ?? Object.values(v.Handlers ?? {})[0]?.Proxy;
    const m = proxy ? /:(\d+)\/?$/.exec(proxy) : null;
    out.set(port, m ? Number(m[1]) : out.get(port) ?? null);
  }
  return [...out].map(([port, target]) => ({ port, target })).sort((a, b) => a.port - b.port);
}

const CLIS = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];
let cache: { at: number; serve: ServeEntry[] } | null = null;
export function serveStatus(maxAgeMs = 60_000): ServeEntry[] {
  if (cache && Date.now() - cache.at < maxAgeMs) return cache.serve;
  let serve: ServeEntry[] = [];
  try {
    const cli = process.env.TAILSCALE_CLI || CLIS.find((c) => existsSync(c)) || 'tailscale';
    const r = spawnSync(cli, ['serve', 'status', '--json'], { encoding: 'utf8', timeout: 3000, env: { ...process.env, TAILSCALE_BE_CLI: '1' } });
    if (r.status === 0) serve = parseServe(JSON.parse(r.stdout || '{}'));
  } catch { serve = []; }
  cache = { at: Date.now(), serve };
  return serve;
}

interface Svc { id: string; name: string; group?: string; port: number; tcp?: boolean; path?: string; tailnet?: boolean }
/** The health list's services joined with what tailscale serves; served ports nobody named come last as "Port n". */
export function stationLinks(services: Svc[], serve: ServeEntry[], host: string | null): StationLink[] {
  const byLocal = new Map(serve.map((e) => [e.target ?? e.port, e.port]));
  const named = services.filter((s) => !s.tcp).map((s) => {
    const tp = byLocal.get(s.port);
    return { id: s.id, name: s.name, group: s.group ?? 'other', port: s.port, local: `http://127.0.0.1:${s.port}/`, tailnet: host && tp ? `https://${host}:${tp}/` : null };
  });
  const seen = new Set(services.map((s) => s.port));
  const extra = serve.filter((e) => !seen.has(e.target ?? e.port)).map((e) => ({ id: `port-${e.port}`, name: `Port ${e.target ?? e.port}`, group: 'served', port: e.target ?? e.port, local: `http://127.0.0.1:${e.target ?? e.port}/`, tailnet: host ? `https://${host}:${e.port}/` : null }));
  return [...named, ...extra];
}

export function links(): { host: string | null; links: StationLink[] } {
  const file = process.env.OZO_HEALTH_FILE || (SANDBOX ? join(SANDBOX, DEFAULT_FILE) : '');
  const cfg = file ? loadCfg(file) : null;
  const host = tailnetHost();
  return { host, links: stationLinks((cfg?.services ?? []) as Svc[], serveStatus(), host) };
}
