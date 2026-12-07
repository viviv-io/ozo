// Runner routes: tool cards, runs with live output (SSE), the local agent and its handoffs.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, basename, dirname } from 'node:path';
import { json, fail, body, type Ctx } from '../../server/http';
import * as jobs from './jobs';
import { MODE, NET, allows } from '../mode';
import { PYTHON, SANDBOX, STAGING, inSandbox, rel } from '../library';
import { TOOLS, publicTools, skills, type Args } from './tools';
import { manifest } from './manifest';



export async function routes(c: Ctx): Promise<Response | null> {
  const { req, url, p, q, m } = c; void req; void url; void q; void m;
  // tools
  if (p === '/api/tools') return json({ tools: publicTools(), skills: skills(), manifest: manifest().tools });
  if (p === '/api/run' && m === 'POST') {
    const b = await body(req);
    const tool = TOOLS.find((t) => t.id === b.tool);
    if (!tool) return fail('unknown tool');
    if (tool.confirm && b.confirmed !== true) return fail('needs a confirm');
    const busy = jobs.running(tool.id);
    if (busy) return fail(`already running (run ${busy.id})`, 409);
    try { const c = tool.build((b.args ?? {}) as Args); return json(jobs.start(tool.id, tool.name, c.argv, c.cwd, c.env)); } catch (e) { return fail(e); }
  }
  if (p === '/api/run-manifest' && m === 'POST') {
    const b = await body(req);
    const t = manifest().tools.find((x) => x.name === b.name);
    if (!t) return fail('unknown tool');
    if (t.access === 'vill' || t.access === 'owner') return fail('that one is your decision: use its button on the page');
    const args = (b.args ?? {}) as Record<string, string>;
    const argv = [PYTHON, ...t.argv.map((a) => a.replace(/\{(\w+)\}/g, (_, k) => String(args[k] ?? '')))];
    return json(jobs.start(`manifest:${t.name}`, t.name, argv, STAGING));
  }
  if (p === '/api/jobs') return json(jobs.all());
  const jm = /^\/api\/jobs\/(\d+)(\/(events|stop))?$/.exec(p);
  if (jm) {
    const id = Number(jm[1]), job = jobs.get(id);
    if (!job) return fail('no such run', 404);
    if (jm[3] === 'stop' && m === 'POST') return json({ ok: jobs.stop(id) });
    if (jm[3] === 'events') {
      const enc = new TextEncoder();
      let off: (() => void) | null = null;
      const stream = new ReadableStream({
        start(c) {
          const send = (o: unknown) => { try { c.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`)); } catch { /* closed */ } };
          for (const l of job.lines) send({ line: l });
          if (job.status !== 'running') { send({ end: job.status, code: job.code }); c.close(); return; }
          off = jobs.listen(id, (l) => { if (l === null) { send({ end: job.status, code: job.code }); try { c.close(); } catch { /* */ } } else send({ line: l }); });
        },
        cancel() { off?.(); },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' } });
    }
    return json(job);
  }

  // local agent (Staging/local_agent.py) and its handoffs
  if (p === '/api/agent' && m === 'POST') {
    if (!allows('local')) return fail('no AI in this build', 403);
    const b = await body(req);
    const task = String(b.task ?? '').trim();
    if (!task) return fail('say what to do');
    const busy = jobs.running('agent');
    if (busy) return fail(`the local agent is busy (run ${busy.id})`, 409);
    const argv = [PYTHON, 'local_agent.py', task, '--json', '--model', String(b.model || 'qwen3:8b')];
    return json(jobs.start('agent', `Local agent: ${task.slice(0, 60)}`, argv, STAGING));
  }
  if (p === '/api/handoff') {
    try {
      const abs = inSandbox(q.get('p') ?? '');
      if (!abs.startsWith(join(STAGING, 'Handoffs'))) return fail('not a handoff', 403);
      return json({ path: rel(abs), text: readFileSync(abs, 'utf8') });
    } catch (e) { return fail(e); }
  }
  if (p === '/api/handoff/send' && m === 'POST') {
    // Opens Terminal with OpenCode (local Ollama), Copilot or Claude Code on the brief, in that order of preference. The command is rebuilt here from the file path, never taken from the page.
    const b = await body(req);
    if (b.confirmed !== true) return fail('needs a confirm');
    if (!allows(b.to === 'opencode' ? 'local' : 'paid') || (b.to !== 'opencode' && !NET)) return fail(`not in the ${MODE} build`, 403);
    let abs: string;
    try { abs = inSandbox(String(b.path ?? '')); } catch (e) { return fail(e); }
    if (!abs.startsWith(join(STAGING, 'Handoffs')) || !existsSync(abs)) return fail('not a handoff', 403);
    const quoted = `'${abs.replace(/'/g, `'\\''`)}'`;
    const sand = `'${SANDBOX.replace(/'/g, `'\\''`)}'`;
    const cmd = b.to === 'opencode' ? `cd ${sand} && opencode run "$(cat ${quoted})"` : b.to === 'copilot' ? (Bun.which('copilot') ? `cd ${sand} && copilot -p "$(cat ${quoted})"` : `cd ${sand} && gh copilot suggest "$(cat ${quoted})"`) : `cd ${sand} && claude "$(cat ${quoted})"`;
    const script = `tell application "Terminal" to do script ${JSON.stringify(cmd)}\ntell application "Terminal" to activate`;
    const r = Bun.spawnSync(['osascript', '-e', script]);
    return r.exitCode === 0 ? json({ ok: true, cmd }) : fail(r.stderr.toString() || 'Terminal did not open');
  }

  return null;
}
