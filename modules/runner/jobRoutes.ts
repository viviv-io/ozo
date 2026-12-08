// The runs' own routes: the list, one run, its live output (SSE) and stop. ozo's runner mounts them, and so can another
// app's server through ozo's server kit (server/kit.ts): with missing 'pass', a run this process doesn't have falls
// through (null), so a second server can sit in front of ozo's and hand the rest on.
import { json, fail, type Ctx } from '../../server/http';
import * as jobs from './jobs';

export async function jobRoutes(c: Ctx, missing: 'fail' | 'pass' = 'fail'): Promise<Response | null> {
  const { p, m } = c;
  if (p === '/api/jobs') return json(jobs.all());
  const jm = /^\/api\/jobs\/(\d+)(\/(events|stop))?$/.exec(p);
  if (jm) {
    const id = Number(jm[1]), job = jobs.get(id);
    if (!job) return missing === 'pass' ? null : fail('no such run', 404);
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

  return null;
}
