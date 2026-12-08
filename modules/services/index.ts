// The project's health list (Docs/health.json, or $OZO_HEALTH_FILE): reading it, and pinging one service on 127.0.0.1.
// ozo's fetef uses these for its servers, and starfield's Health page does too, through ozo's server kit. Read only.
import { readFileSync } from 'node:fs';
import { listening } from '../command/index';

export interface ServiceCfg { id: string; name: string; group?: string; port: number; path?: string; tcp?: boolean; optional?: boolean; login?: string; /** false: never served on the tailnet (ts-serve.sh skips it; no phone link). */ tailnet?: boolean }
export interface RepoCfg { name: string; path: string; side?: string }
export interface DiskCfg { name: string; path: string; optional?: boolean }
export interface LoginCfg { label: string; name: string }
export interface HealthCfg {
  services?: ServiceCfg[];
  designPass?: { match: string; pattern: string };
  loginItems?: LoginCfg[];
  repos?: RepoCfg[];
  disks?: DiskCfg[];
  backups?: { dir: string; warnDays?: number };
  waiting?: { file: string; column?: string; prefix?: string };
}
/** up: answered HTTP (or TCP connect when the service is not HTTP). ms: time to the answer. */
export interface ServiceState { id: string; name: string; group: string; port: number; url: string; up: boolean; ms: number | null; status?: number; how: 'http' | 'tcp'; optional: boolean; login?: string; note?: string; tailnet?: boolean }

export const DEFAULT_FILE = 'Docs/health.json';
export const PING_MS = 1500;

export function loadCfg(path: string): HealthCfg | null {
  try { return JSON.parse(readFileSync(path, 'utf8')) as HealthCfg; } catch { return null; }
}

/** One service: HTTP GET on 127.0.0.1 with a timeout; any HTTP answer counts as up. TCP-only services just connect. */
export async function ping(s: ServiceCfg, fetcher: typeof fetch = fetch, ms = PING_MS): Promise<ServiceState> {
  const path = typeof s.path === 'string' && s.path.startsWith('/') ? s.path : '/';
  const url = `http://127.0.0.1:${s.port}${path}`;
  const base = { id: s.id, name: s.name, group: s.group ?? 'other', port: s.port, url: `http://127.0.0.1:${s.port}/`, optional: Boolean(s.optional), login: s.login, ...(s.tailnet === false ? { tailnet: false } : {}) };
  const t0 = performance.now();
  if (s.tcp) {
    const up = await listening(s.port, ms);
    return { ...base, up, ms: up ? Math.round(performance.now() - t0) : null, how: 'tcp' };
  }
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(ms), redirect: 'manual' });
    void res.body?.cancel().catch(() => {});
    return { ...base, up: true, ms: Math.round(performance.now() - t0), status: res.status, how: 'http' };
  } catch (e) {
    const timedOut = (e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError';
    return { ...base, up: false, ms: null, how: 'http', note: timedOut ? `no answer in ${ms} ms` : 'not listening' };
  }
}
