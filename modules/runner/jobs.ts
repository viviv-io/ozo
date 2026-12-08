// Runs: one process per run, output kept in memory and streamed to the page. Only commands built by tools.ts run here.
import { childEnv } from '../mode';
import { SANDBOX } from '../library';

export interface Job {
  id: number; tool: string; title: string; argv: string[]; cwd: string;
  started: number; ended?: number; code?: number | null; status: 'running' | 'done' | 'failed' | 'stopped';
  lines: string[];
}

const jobs = new Map<number, Job>();
const procs = new Map<number, ReturnType<typeof Bun.spawn>>();
const listeners = new Map<number, Set<(line: string | null) => void>>();
// Run ids count from OZO_JOB_BASE (default 1), so a second server using the kit (starfield's) never hands out an id ozo's has.
let next = Math.max(1, Number(process.env.OZO_JOB_BASE) || 1);

function push(job: Job, line: string) {
  job.lines.push(line);
  if (job.lines.length > 4000) job.lines.splice(0, job.lines.length - 4000);
  listeners.get(job.id)?.forEach((f) => f(line));
}

async function pump(job: Job, stream: ReadableStream<Uint8Array> | null | undefined, prefix = '') {
  if (!stream) return;
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of stream) {
    buf += dec.decode(chunk, { stream: true });
    const parts = buf.split(/\r?\n|\r/);
    buf = parts.pop() ?? '';
    for (const p of parts) push(job, prefix + p);
  }
  if (buf) push(job, prefix + buf);
}

export function running(tool: string): Job | undefined {
  return [...jobs.values()].find((j) => j.tool === tool && j.status === 'running');
}

export function start(tool: string, title: string, argv: string[], cwd: string, env: Record<string, string> = {}): Job {
  const job: Job = { id: next++, tool, title, argv, cwd, started: Date.now(), status: 'running', lines: [] };
  jobs.set(job.id, job);
  push(job, `$ ${argv.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
  const p = Bun.spawn(argv, { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, PYTHONUNBUFFERED: '1', OZO_PROJECT: SANDBOX, ...env, ...childEnv() } });
  procs.set(job.id, p);
  Promise.all([pump(job, p.stdout as ReadableStream<Uint8Array>), pump(job, p.stderr as ReadableStream<Uint8Array>)]).then(async () => {
    const code = await p.exited;
    job.code = code; job.ended = Date.now();
    if (job.status === 'running') job.status = code === 0 ? 'done' : 'failed';
    push(job, `[${job.status}${code !== 0 ? ` · exit ${code}` : ''} · ${((job.ended - job.started) / 1000).toFixed(1)} s]`);
    procs.delete(job.id);
    listeners.get(job.id)?.forEach((f) => f(null));
    listeners.delete(job.id);
  });
  if (jobs.size > 60) { const old = [...jobs.values()].find((j) => j.status !== 'running'); if (old) jobs.delete(old.id); }
  return job;
}

/** Run to the end and return the output (short tool calls such as keep, discard, approve). */
export async function runOnce(tool: string, title: string, argv: string[], cwd: string): Promise<{ ok: boolean; out: string; job: Job }> {
  const job = start(tool, title, argv, cwd);
  await new Promise<void>((res) => { if (job.status !== 'running') res(); else listen(job.id, (l) => { if (l === null) res(); }); });
  return { ok: job.status === 'done', out: job.lines.slice(1, -1).join('\n'), job };
}

export function stop(id: number): boolean {
  const p = procs.get(id), j = jobs.get(id);
  if (!p || !j) return false;
  j.status = 'stopped';
  p.kill('SIGTERM');
  return true;
}

export function listen(id: number, f: (line: string | null) => void): () => void {
  if (!listeners.has(id)) listeners.set(id, new Set());
  listeners.get(id)!.add(f);
  return () => listeners.get(id)?.delete(f);
}

export function get(id: number) { return jobs.get(id); }
export function all() {
  return [...jobs.values()].reverse().map(({ lines, ...j }) => ({ ...j, last: lines[lines.length - 1] ?? '', count: lines.length }));
}
