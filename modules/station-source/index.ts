// Station source (dev only): which ozo checkout the always-on station Mac's standby login item runs, and moving it,
// from starfield's #/command/station-source. Everything runs on the station Mac through tools/station-source.sh, sent
// over ssh on stdin (nothing to install there first). The station Mac, the checkout to run and the music project come
// from ~/.config/ozo/station-source.json, never from code:
//   { "host": "<ssh host>", "dir": "~/<folder>/ozo", "origin": "git@<host>:<owner>", "project": "~/<music project>" }
// A station Mac with no git login of its own takes "origin": "bundle" and "repos": { "ozo": "~/<this Mac's clone>", and
// the same for maia-ui, holo-arsenal, theory and push-mapper }: prepare then bundles each repo's origin/main on this Mac
// (after a fetch) and copies the bundles over ssh first.
// Reads (status) are cached 10 s. Changes run one at a time as a job the page follows:
//   prepare  clone or update ozo and its linked packages beside `dir`, install, build dist/station. Nothing restarts.
//   switch   move the login item to `dir` with `project` as OZO_PROJECT, and start it; prepares it first when it
//            isn't prepared (or changed since), so it is one press. The stream keeps going until the move itself.
//   back     move it back to the checkout it ran before the last switch.
//   restart  restart it where it is.
// switch, back and restart stop the stream manager, so every stream stops; they refuse while a stream is live unless the
// request says it saw that (`stopLive`). A live stream comes back only when the owner goes live again (core/gate.ts).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configFile } from '../legacy/names';
import { APP } from '../settings';

export interface Source { host: string; dir: string; origin: string; project: string | null; repos?: Record<string, string> }
/** ozo and the four packages it links (package.json `link:`), in the order prepare takes them. */
export const REPOS = ['ozo', 'maia-ui', 'holo-arsenal', 'theory', 'push-mapper'] as const;
/** Where bundles land on the station Mac. */
export const BUNDLES = '~/Library/Caches/ozo-station-source';
export type Action = 'prepare' | 'switch' | 'back' | 'restart';
export const ACTIONS: readonly Action[] = ['prepare', 'switch', 'back', 'restart'];
/** The ones that stop the stream manager (and so every stream). */
export const STOPS: readonly Action[] = ['switch', 'back', 'restart'];

const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PATHLIKE = /^~?[A-Za-z0-9._/ -]{1,200}$/;
const ORIGIN = /^[A-Za-z0-9._@:/~-]{3,200}$/;

/** The settings file, checked (null: missing or not usable, with why). Pure apart from the read. */
export function readSource(file = configFile('station-source.json')): { source: Source | null; why: string | null } {
  if (!existsSync(file)) return { source: null, why: 'no ~/.config/ozo/station-source.json yet' };
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch { return { source: null, why: 'station-source.json is not JSON' }; }
  return checkSource(raw);
}
export function checkSource(raw: Record<string, unknown>): { source: Source | null; why: string | null } {
  const { host, dir, origin, project, repos } = raw;
  if (typeof host !== 'string' || !HOST.test(host)) return { source: null, why: 'host must be an ssh host name' };
  if (typeof dir !== 'string' || !PATHLIKE.test(dir) || dir.includes('..')) return { source: null, why: 'dir must be a folder path' };
  if (typeof origin !== 'string' || !ORIGIN.test(origin) || origin.startsWith('-')) return { source: null, why: 'origin must be a git base (git@host:owner)' };
  if (project != null && (typeof project !== 'string' || !PATHLIKE.test(project) || project.includes('..'))) return { source: null, why: 'project must be a folder path' };
  if (origin === 'bundle') {
    const r = (repos ?? {}) as Record<string, unknown>;
    const bad = REPOS.find((n) => typeof r[n] !== 'string' || !PATHLIKE.test(r[n] as string) || (r[n] as string).includes('..'));
    if (bad) return { source: null, why: `origin "bundle" needs repos.${bad}: this Mac's clone of it` };
    return { source: { host, dir, origin, project: (project as string | null | undefined) ?? null, repos: Object.fromEntries(REPOS.map((n) => [n, r[n] as string])) }, why: null };
  }
  return { source: { host, dir, origin, project: (project as string | null | undefined) ?? null }, why: null };
}

export interface StreamRow { id: string; dest: string; mode: string | null; state: string | null }
export interface Status {
  runningDir: string; runningHash: string; loaded: boolean;
  targetDir: string; targetHash: string; targetMain: string;
  ready: string; previous: string; streams: StreamRow[]; build: string | null;
}

/** The script's key=value lines as a status. Pure (tested). */
export function parseStatus(text: string): Status {
  const kv = new Map<string, string>();
  for (const line of text.split('\n')) { const i = line.indexOf('='); if (i > 0) kv.set(line.slice(0, i), line.slice(i + 1).trim()); }
  const g = (k: string) => kv.get(k) ?? '';
  let streams: StreamRow[] = [], build: string | null = null;
  try {
    const s = JSON.parse(g('streams') || 'null') as { rows?: { spec?: { id?: string; dest?: string }; status?: { mode?: string; state?: string } | null }[]; build?: string } | null;
    streams = (s?.rows ?? []).map((r) => ({ id: String(r.spec?.id ?? '?'), dest: String(r.spec?.dest ?? ''), mode: r.status?.mode ?? null, state: r.status?.state ?? null }));
    build = s?.build ?? null;
  } catch { /* the manager isn't answering */ }
  return { runningDir: g('running_dir'), runningHash: g('running_hash'), loaded: g('loaded') === '1', targetDir: g('target_dir'), targetHash: g('target_hash'), targetMain: g('target_main'), ready: g('ready'), previous: g('previous'), streams, build };
}

/** A stream that is sending to a platform right now. */
export const isLive = (r: StreamRow): boolean => r.mode === 'live' && !!r.state && !/^(idle|stopped|failed|error|off)/.test(r.state);

/** What the page needs to say. Pure (tested). */
export function view(s: Status) {
  const onTarget = !!s.runningDir && s.runningDir === s.targetDir;
  const prepared = !!s.targetHash && s.ready === `${s.targetDir} ${s.targetHash}`;
  return {
    onTarget, prepared,
    upToDate: !!s.targetHash && s.targetHash === s.targetMain,
    live: s.streams.filter(isLive).map((r) => r.id),
    running: s.streams.filter((r) => r.state && !/^(idle|stopped)/.test(r.state)).map((r) => r.id),
    canBack: !!s.previous && s.previous !== s.runningDir,
  };
}

/** A home folder shown as ~ (the page never needs the station Mac's account name). */
export const tilde = (p: string): string => p.replace(/^\/Users\/[^/]+/, '~');

/** One argument for the remote shell ssh hands the command to: single-quoted. Pure (tested). */
export const quote = (a: string): string => `'${a.replace(/'/g, `'\\''`)}'`;

/** The command line for one action. Pure (tested). */
export function argsFor(a: Action | 'status', s: Source): string[] {
  if (a === 'status') return ['status', s.dir];
  if (a === 'prepare') return ['prepare', s.dir, s.origin === 'bundle' ? BUNDLES : s.origin];
  if (a === 'switch') return s.project ? ['switch', s.dir, s.project] : ['switch', s.dir];
  return [a];
}

export type Run = (host: string, args: string[], onLine: (l: string) => void, ms: number) => Promise<{ code: number; out: string }>;
const SCRIPT = join(APP, 'tools', 'station-source.sh');
export const sshRun: Run = async (host, args, onLine, ms) => {
  const p = Bun.spawn(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '--', host, `/bin/zsh -s -- ${args.map(quote).join(' ')}`], { stdin: Bun.file(SCRIPT), stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => p.kill(), ms);
  let out = '', rest = '';
  const dec = new TextDecoder();
  for await (const chunk of p.stdout) {
    const t = dec.decode(chunk, { stream: true }); out += t; rest += t;
    let i: number; while ((i = rest.indexOf('\n')) >= 0) { onLine(rest.slice(0, i)); rest = rest.slice(i + 1); }
  }
  if (rest) onLine(rest);
  const code = await p.exited; clearTimeout(timer);
  if (code !== 0 && !/error=/.test(out)) out += `\nerror=${(await new Response(p.stderr).text()).trim().split('\n').pop() || `ssh exited ${code}`}`;
  return { code, out };
};

/** Bundle each repo's origin/main on this Mac and copy them to the station Mac (origin "bundle"). */
export type Send = (s: Source, step: (t: string) => void) => Promise<string | null>;
const home = (p: string) => p.replace(/^~(?=\/|$)/, process.env.HOME ?? '~');
export const sendBundles: Send = async (s, step) => {
  const tmp = join(process.env.TMPDIR ?? '/tmp', `ozo-station-source-${process.pid}`);
  const sh = async (cmd: string[]) => { const p = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' }); const code = await p.exited; return code === 0 ? null : (await new Response(p.stderr).text()).trim().split('\n').pop() || `${cmd[0]} exited ${code}`; };
  let e = await sh(['mkdir', '-p', tmp]); if (e) return e;
  for (const r of REPOS) {
    step(`bundle ${r}`);
    const dir = home(s.repos![r]!);
    e = await sh(['git', '-C', dir, 'fetch', '-q', 'origin']) ?? await sh(['git', '-C', dir, 'bundle', 'create', '-q', join(tmp, `${r}.bundle`), 'refs/remotes/origin/main']);
    if (e) return `${r}: ${e}`;
  }
  step('send bundles');
  e = await sh(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '--', s.host, `mkdir -p ${BUNDLES}`])
    ?? await sh(['scp', '-q', '-o', 'BatchMode=yes', ...REPOS.map((r) => join(tmp, `${r}.bundle`)), `${s.host}:${BUNDLES.replace(/^~\//, '')}/`]);
  await sh(['rm', '-rf', tmp]);
  return e;
};

export interface Job { action: Action; startedAt: number; endedAt: number | null; ok: boolean | null; step: string; result: string; error: string | null }
export interface Deps { run?: Run; send?: Send; source?: () => { source: Source | null; why: string | null }; now?: () => number }

let job: Job | null = null;
let cache: { at: number; status: Status } | null = null;
const LIMIT: Record<Action, number> = { prepare: 20 * 60_000, switch: 60_000, back: 60_000, restart: 60_000 };

export async function overview(d: Deps = {}, fresh = false) {
  const { source, why } = (d.source ?? readSource)();
  const now = (d.now ?? Date.now)();
  if (!source) return { data: 'missing' as const, why, source: null, status: null, view: null, job };
  if (fresh || !cache || now - cache.at > 10_000 || (job != null && job.endedAt == null)) {
    const r = await (d.run ?? sshRun)(source.host, argsFor('status', source), () => {}, 15_000).catch((e) => ({ code: 1, out: `error=${(e as Error).message}` }));
    const err = /^error=(.*)$/m.exec(r.out)?.[1];
    if (r.code !== 0) return { data: 'missing' as const, why: `${source.host}: ${err ?? 'not answering'}`, source: show(source), status: null, view: null, job };
    cache = { at: now, status: parseStatus(r.out) };
  }
  const s = cache.status;
  return { data: 'live' as const, why: null, source: show(source), status: { ...s, runningDir: tilde(s.runningDir), targetDir: tilde(s.targetDir), previous: tilde(s.previous), ready: tilde(s.ready) }, view: view(s), job };
}
const show = (s: Source) => ({ host: s.host, dir: s.dir, project: s.project });

/** Start one action (one job at a time). Returns the job, or why not. */
export async function start(a: Action, opts: { stopLive?: boolean }, d: Deps = {}): Promise<{ job: Job | null; why: string | null }> {
  if (job && job.endedAt == null) return { job, why: `${job.action} is still running` };
  const { source, why } = (d.source ?? readSource)();
  if (!source) return { job: null, why };
  const run = d.run ?? sshRun, now = d.now ?? Date.now;
  let chain: Action[] = [a];
  if (STOPS.includes(a)) {
    const r = await run(source.host, argsFor('status', source), () => {}, 15_000);
    if (r.code !== 0) return { job: null, why: `${source.host} is not answering` };
    const s = parseStatus(r.out), v = view(s);
    if (v.live.length && !opts.stopLive) return { job: null, why: `live now: ${v.live.join(', ')}. Confirm that this stops it.` };
    if (a === 'switch' && v.onTarget) return { job: null, why: 'the station already runs this checkout' };
    // one press: an unprepared (or changed) checkout is prepared first; the stream keeps going until the switch itself
    if (a === 'switch' && !v.prepared) chain = ['prepare', 'switch'];
    if (a === 'back' && !v.canBack) return { job: null, why: 'no earlier checkout recorded' };
  }
  const j: Job = { action: a, startedAt: now(), endedAt: null, ok: null, step: 'starting', result: '', error: null };
  job = j; cache = null;
  const steps = async () => {
    let out = '', code = 0;
    for (const x of chain) {
      if (chain.length > 1) j.step = x === 'switch' ? 'switching' : 'preparing';
      if (x === 'prepare' && source.origin === 'bundle') {
        const e = await (d.send ?? sendBundles)(source, (t) => { j.step = t; });
        if (e) return { code: 1, out: `error=${e}` };
      }
      const r = await run(source.host, argsFor(x, source), (l) => { if (l.startsWith('step=')) j.step = l.slice(5); }, LIMIT[x]);
      out += `${r.out}\n`; code = r.code;
      if (r.code !== 0 || /^error=/m.test(r.out)) break;
    }
    return { code, out };
  };
  void steps()
    .then((r) => {
      j.error = /^error=(.*)$/m.exec(r.out)?.[1] ?? (r.code === 0 ? null : `exited ${r.code}`);
      j.result = tilde([...r.out.matchAll(/^(prepared|switched|restarted)=(.*)$/gm)].at(-1)?.[0] ?? '');
      j.ok = r.code === 0 && !j.error;
    }, (e) => { j.ok = false; j.error = (e as Error).message; })
    .finally(() => { j.endedAt = now(); j.step = j.ok ? 'done' : 'failed'; cache = null; });
  return { job: j, why: null };
}

/** For tests: forget the job and the cache. */
export function reset(): void { job = null; cache = null; }
