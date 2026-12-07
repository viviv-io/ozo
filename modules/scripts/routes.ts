// Scripts routes (dev build only: the server imports them only with --dev, and routesFor(false) answers nothing).
// Loopback only. GET /api/scripts is the registry, read only. POST /api/scripts/run runs one exact read-only command
// from the registry and streams its output as NDJSON ({"line"} events, then one {"end"}).
import { join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { DEV, loopback } from '../mode';
import { ownerWrite } from '../tailnet';
import { SANDBOX } from '../library';
import { settings } from '../settings';
import { cleanEnv, expand, load, pick, redact, resolve, view } from './index';
import type { RunEvent } from './types';

export const registryFile = () =>
  process.env.OZO_SCRIPTS_REGISTRY || expand((settings() as { scriptsRegistry?: string | null }).scriptsRegistry || join(SANDBOX, 'Tools', 'scripts.json'));

const LIMIT_MS = 150_000;
const MAX_AT_ONCE = 3;
const running = new Set<string>();

/** A request from a page on another site must not reach this: the Origin, when sent, has to be this Mac too. */
function sameMachine(req: Request): boolean {
  const o = req.headers.get('origin');
  if (!o) return true;
  try { const u = new URL(o); return (u.protocol === 'http:' || u.protocol === 'https:') && loopback(u.hostname); } catch { return false; }
}

export type Spawn = (argv: string[], opts: { cwd: string; env: Record<string, string> }) => {
  stdout: ReadableStream<Uint8Array>; stderr: ReadableStream<Uint8Array>; exited: Promise<number>; kill: () => void;
};
const bunSpawn: Spawn = (argv, { cwd, env }) => {
  const p = Bun.spawn(argv, { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  return { stdout: p.stdout, stderr: p.stderr, exited: p.exited, kill: () => p.kill() };
};

function stream(argv: string[], cwd: string, key: string, spawn: Spawn): Response {
  const enc = new TextEncoder();
  const started = Date.now();
  const withheld = { n: 0 };
  let proc: ReturnType<Spawn> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (e: RunEvent) => { try { c.enqueue(enc.encode(`${JSON.stringify(e)}\n`)); } catch { /* the page left */ } };
      let timedOut = false;
      try {
        proc = spawn(argv, { cwd, env: cleanEnv() });
        timer = setTimeout(() => { timedOut = true; proc?.kill(); }, LIMIT_MS);
        const pump = async (s: ReadableStream<Uint8Array>) => {
          const dec = new TextDecoder();
          let rest = '';
          for await (const chunk of s as unknown as AsyncIterable<Uint8Array>) {
            rest += dec.decode(chunk, { stream: true });
            const lines = rest.split(/\r?\n|\r(?!\n)/);
            rest = lines.pop() ?? '';
            for (const l of lines) send({ line: redact(l, withheld) });
          }
          if (rest) send({ line: redact(rest, withheld) });
        };
        await Promise.all([pump(proc.stdout), pump(proc.stderr)]);
        const code = await proc.exited;
        send({ end: timedOut ? null : code, ms: Date.now() - started, ...(timedOut ? { timedOut: true } : {}), ...(withheld.n ? { withheld: withheld.n } : {}) });
      } catch (e) {
        send({ line: redact(`could not start it: ${e instanceof Error ? e.message : String(e)}`, withheld) });
        send({ end: null, ms: Date.now() - started });
      } finally {
        clearTimeout(timer);
        running.delete(key);
        try { c.close(); } catch { /* already closed */ }
      }
    },
    cancel() { clearTimeout(timer); proc?.kill(); running.delete(key); },
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

export function routesFor(dev: boolean, spawn: Spawn = bunSpawn) {
  return async function routes({ req, p, m, url }: Ctx): Promise<Response | null> {
    if (!dev) return null;
    if (p !== '/api/scripts' && p !== '/api/scripts/run') return null;
    if (!(loopback(url.hostname) && sameMachine(req)) && !ownerWrite(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
    const file = registryFile();
    const reg = load(file);
    if (p === '/api/scripts') {
      if (m !== 'GET') return fail('read only', 405);
      if (!reg) return json({ file: file.replace(expand('~'), '~'), groups: [], scripts: [], problems: ['The scripts registry could not be read.'] });
      return json(view(reg, file));
    }
    if (m !== 'POST') return fail('POST only', 405);
    if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return fail('send JSON', 415);
    if (!reg) return fail('the scripts registry could not be read', 500);
    let b: unknown;
    try { b = await req.json(); } catch { return fail('send {"script": "<id>", "run": "<id>"}', 400); }
    const got = pick(reg, b);
    if ('error' in got) return fail(got.error, got.status);
    const key = `${got.s.id}/${got.r.id}`;
    if (running.has(key)) return fail('already running', 409);
    if (running.size >= MAX_AT_ONCE) return fail(`at most ${MAX_AT_ONCE} runs at once`, 429);
    const { argv, cwd } = resolve(reg, got.s, got.r);
    running.add(key);
    return stream(argv, cwd, key, spawn);
  };
}

export const routes = routesFor(DEV);
