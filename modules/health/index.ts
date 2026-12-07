// Health (dev build only, #/command/health, and the VS Code health view): one read-only look at everything this project
// leans on. Services by HTTP ping (TCP connect for non-HTTP ones) with a short timeout; login items from `launchctl print`
// (state, pid, last exit only); design-pass servers found among this Mac's listeners; git state per repo (branch, dirty
// count, ahead/behind, the last three subjects: never a diff or a file); free disk; Keychain *presence* for the services the
// records name (the records module's probe: exit code only, never -w or -g); the newest backup's age; the waiting-on-you count.
// What to check comes from the project's Docs/health.json (or $OZO_HEALTH_FILE). Nothing here writes, starts or stops anything.
import { existsSync, readFileSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readCsv, listening } from '../command/index';
import { records } from '../records/index';
import type { BackupState, Commit, DesignPassState, DiskState, Health, HealthCfg, KeychainState, LoginState, RepoState, ServiceCfg, ServiceState, WaitingState } from './types';

export const DEFAULT_FILE = 'Docs/health.json';
export const PING_MS = 1500;
export const SPAWN_MS = 3000;

export const expand = (p: string, home = homedir()) => (p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p);
export const tilde = (p: string, home = homedir()) => (p.startsWith(home) ? '~' + p.slice(home.length) : p);

export function loadCfg(path: string): HealthCfg | null {
  try { return JSON.parse(readFileSync(path, 'utf8')) as HealthCfg; } catch { return null; }
}

/** Runs a fixed argv (no shell) with a time limit; stdout only, stderr dropped. Never throws. */
export type Runner = (argv: string[], cwd?: string, ms?: number) => Promise<{ code: number; out: string }>;
export const run: Runner = async (argv, cwd, ms = SPAWN_MS) => {
  try {
    const p = Bun.spawn(argv, { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: homedir(), GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } });
    const timer = setTimeout(() => p.kill(), ms);
    const out = await new Response(p.stdout).text();
    const code = await p.exited;
    clearTimeout(timer);
    return { code, out };
  } catch { return { code: -1, out: '' }; }
};

/* Services ------------------------------------------------------------------------------------------------------ */

const PORT_OK = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 65536;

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

/** design-pass servers: bun processes listening on loopback whose working folder matches and whose command serves a pass. */
export async function designPass(cfg: HealthCfg['designPass'], runner: Runner = run): Promise<DesignPassState[]> {
  if (!cfg) return [];
  const ls = await runner(['lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-c', 'bun', '-Fpn']);
  const ports = new Map<number, number>(); let pid = 0;
  for (const line of ls.out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n')) { const m = /^n(?:127\.0\.0\.1|\[::1\]|localhost):(\d+)$/.exec(line); if (m && pid) ports.set(Number(m[1]), pid); }
  }
  const out: DesignPassState[] = [];
  for (const [port, p] of ports) {
    const ps = await runner(['ps', '-o', 'command=', '-p', String(p)]);
    const cmd = ps.out.trim();
    const at = cmd.indexOf(cfg.pattern);
    if (at < 0) continue;
    const cwd = await runner(['lsof', '-a', '-p', String(p), '-d', 'cwd', '-Fn']);
    if (!cwd.out.includes(cfg.match)) continue;
    const pass = cmd.slice(at + cfg.pattern.length).split(/\s/)[0].replace(/[^\w.-]/g, '').slice(0, 60);
    out.push({ port, pass, url: `http://127.0.0.1:${port}/` });
  }
  return out.sort((a, b) => a.port - b.port);
}

/* Login items --------------------------------------------------------------------------------------------------- */

const LABEL = /^[A-Za-z0-9][\w.-]{0,127}$/;
/** `launchctl print gui/<uid>/<label>`: only state, pid and last exit code are read from its answer. */
export async function loginItem(label: string, name: string, runner: Runner = run, uid = process.getuid?.() ?? 501): Promise<LoginState> {
  const base: LoginState = { label, name, loaded: false, state: 'not loaded', pid: null, lastExit: null };
  if (!LABEL.test(label)) return { ...base, state: 'bad label' };
  const r = await runner(['launchctl', 'print', `gui/${uid}/${label}`]);
  if (r.code !== 0) return base;
  const top = r.out.split('\n').filter((l) => /^\t[a-z]/.test(l));
  const field = (k: string) => top.find((l) => l.trim().startsWith(`${k} = `))?.trim().slice(k.length + 3) ?? null;
  const pid = Number(field('pid'));
  return { label, name, loaded: true, state: field('state') ?? 'unknown', pid: Number.isInteger(pid) && pid > 0 ? pid : null, lastExit: field('last exit code') };
}

/* Repos --------------------------------------------------------------------------------------------------------- */

export async function repo(name: string, path: string, side = '', runner: Runner = run): Promise<RepoState> {
  const abs = expand(path);
  const base: RepoState = { name, path: tilde(abs), side, ok: false, branch: '', dirty: 0, ahead: null, behind: null, commits: [] };
  if (!existsSync(join(abs, '.git'))) return { ...base, error: 'not a git repository' };
  const [br, st, ab, log] = await Promise.all([
    runner(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], abs),
    runner(['git', 'status', '--porcelain=v1', '--untracked-files=normal'], abs),
    runner(['git', 'rev-list', '--left-right', '--count', '@{upstream}...HEAD'], abs),
    runner(['git', 'log', '-3', '--format=%h%x09%ct%x09%s'], abs),
  ]);
  if (br.code !== 0) return { ...base, error: 'git did not answer' };
  // Only the count of changed paths leaves here, never their names.
  const dirty = st.out.split('\n').filter(Boolean).length;
  let ahead: number | null = null, behind: number | null = null;
  if (ab.code === 0) { const [b, a] = ab.out.trim().split(/\s+/).map(Number); behind = Number.isFinite(b) ? b : null; ahead = Number.isFinite(a) ? a : null; }
  const commits: Commit[] = log.out.split('\n').filter(Boolean).map((l) => { const [hash, at, ...s] = l.split('\t'); return { hash: hash.slice(0, 12), at: Number(at) * 1000, subject: s.join('\t').slice(0, 140) }; });
  return { ...base, ok: true, branch: br.out.trim().slice(0, 80), dirty, ahead, behind, commits };
}

/* Disks, backups, waiting --------------------------------------------------------------------------------------- */

export function disk(name: string, path: string): DiskState {
  const abs = expand(path);
  try {
    const s = statfsSync(abs);
    const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
    const gb = (n: number) => Math.round((n / 1e9) * 10) / 10;
    return { name, path: tilde(abs), ok: true, freeGB: gb(free), totalGB: gb(total), usedPct: total ? Math.round((1 - free / total) * 100) : 0 };
  } catch { return { name, path: tilde(abs), ok: false, freeGB: 0, totalGB: 0, usedPct: 0, error: 'not mounted or not found' }; }
}

export function backup(cfg: HealthCfg['backups'], now = Date.now()): BackupState | null {
  if (!cfg) return null;
  const dir = expand(cfg.dir), warnDays = cfg.warnDays ?? 7;
  let latest: string | null = null, mtime = 0;
  try {
    for (const n of readdirSync(dir)) {
      if (n.startsWith('.') || n.endsWith('.hmac')) continue;
      const m = statSync(join(dir, n)).mtimeMs;
      if (m > mtime) { mtime = m; latest = n; }
    }
  } catch { /* no folder: reported as no backup */ }
  const ageHours = latest ? Math.round(((now - mtime) / 3.6e6) * 10) / 10 : null;
  return { dir: tilde(dir), ok: ageHours !== null && ageHours < warnDays * 24, latest, ageHours, warnDays };
}

export function waiting(cfg: HealthCfg['waiting']): WaitingState | null {
  if (!cfg) return null;
  const file = expand(cfg.file), col = cfg.column ?? 'status', prefix = (cfg.prefix ?? 'waiting').toLowerCase();
  try {
    const rows = readCsv(readFileSync(file, 'utf8'));
    return { ok: true, count: rows.filter((r) => (r[col] ?? '').trim().toLowerCase().startsWith(prefix)).length, file: tilde(file) };
  } catch { return { ok: false, count: 0, file: tilde(file) }; }
}

/** Keychain presence for every secret the records name (service names only; the records module never reads a value). */
export function keychain(read: typeof records = records): KeychainState[] {
  const seen = new Map<string, KeychainState>();
  for (const r of read().records) for (const s of r.secrets) if (!seen.has(s.service)) seen.set(s.service, { what: s.what, service: s.service, present: s.present });
  return [...seen.values()];
}

/* All ----------------------------------------------------------------------------------------------------------- */

export interface Deps { fetcher?: typeof fetch; runner?: Runner; records?: typeof records; now?: number; pingMs?: number }

export async function health(cfgPath: string, deps: Deps = {}): Promise<Health> {
  const cfg = loadCfg(cfgPath) ?? {};
  const runner = deps.runner ?? run;
  const services = (cfg.services ?? []).filter((s) => s && typeof s.id === 'string' && PORT_OK(s.port));
  // Pings first and on their own, so the git and launchctl work below does not inflate their latency.
  const svc = await Promise.all(services.map((s) => ping(s, deps.fetcher ?? fetch, deps.pingMs ?? PING_MS)));
  const [dp, logins, repos] = await Promise.all([
    designPass(cfg.designPass, runner).catch(() => []),
    Promise.all((cfg.loginItems ?? []).map((l) => loginItem(l.label, l.name, runner))),
    Promise.all((cfg.repos ?? []).map((r) => repo(r.name, r.path, r.side ?? '', runner))),
  ]);
  const disks = (cfg.disks ?? []).map((d) => ({ ...disk(d.name, d.path), optional: Boolean(d.optional) }));
  let kc: KeychainState[] = [];
  try { kc = keychain(deps.records ?? records); } catch { kc = []; }
  const b = backup(cfg.backups, deps.now);
  const w = waiting(cfg.waiting);
  const problems: string[] = [];
  for (const s of svc) if (!s.up && !s.optional) problems.push(`${s.name} is down (port ${s.port})`);
  for (const l of logins) if (!l.loaded) problems.push(`login item ${l.name} is not loaded`); else if (l.state !== 'running') problems.push(`login item ${l.name} is ${l.state}`);
  for (const r of repos) if (!r.ok) problems.push(`${r.name}: ${r.error}`);
  for (const d of disks) if (!d.ok && !d.optional) problems.push(`${d.name}: ${d.error}`); else if (d.ok && d.freeGB < 20) problems.push(`${d.name}: only ${d.freeGB} GB free`);
  for (const k of kc) if (k.present === false) problems.push(`Keychain item ${k.service} is missing`);
  if (b && !b.ok) problems.push(b.latest ? `last backup is ${Math.round((b.ageHours ?? 0) / 24)} days old` : 'no backup found');
  return {
    at: deps.now ?? Date.now(), ok: problems.length === 0, problems, config: tilde(cfgPath),
    services: svc, designPass: dp, loginItems: logins, repos, disks: disks.map(({ optional: _o, ...d }) => d), keychain: kc, backup: b, waiting: w,
  };
}
