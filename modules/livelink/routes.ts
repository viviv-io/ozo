// Live link routes: the snapshot, a live event stream for the page (Holo, the status chip), notes to the device,
// and a small demo page. Loopback only, so every flavour has them.
import { body, fail, json, type Ctx } from '../../server/http';
import { settings } from '../settings';
import { DEFAULT_PORT } from './protocol';
import { panic, playNotes, snapshot, start, subscribe } from './index';
import { DEMO_HTML } from './demo';

/** The UDP port: OZO_LIVELINK_PORT, else settings `liveLink.port`, else 47141. It must match the device's Port. */
export function linkPort(): number {
  const env = Number(process.env.OZO_LIVELINK_PORT);
  const set = Number((settings() as { liveLink?: { port?: number } }).liveLink?.port);
  const p = Number.isInteger(env) && env > 0 ? env : Number.isInteger(set) && set > 0 ? set : DEFAULT_PORT;
  return p;
}

let started: Promise<unknown> | null = null;
/** Starts the listener the first time any route is asked (and from the server at boot). */
export const ensure = () => (started ??= start(linkPort()));

function stream(req: Request): Response {
  const enc = new TextEncoder();
  let off = () => {};
  let beat: ReturnType<typeof setInterval> | null = null;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      let last = 0;
      const push = (data: unknown) => { try { c.enqueue(enc.encode(`data: ${JSON.stringify(data)}\n\n`)); } catch { /* closed */ } };
      push(snapshot());
      // At most 30 updates a second reach the page, plus a heartbeat so the chip can say "not linked".
      off = subscribe((s) => { const now = Date.now(); if (now - last >= 33) { last = now; push(s); } });
      beat = setInterval(() => push(snapshot()), 1000);
      req.signal.addEventListener('abort', () => { off(); if (beat) clearInterval(beat); try { c.close(); } catch { /* closed */ } });
    },
    cancel() { off(); if (beat) clearInterval(beat); },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' } });
}

export async function routes(c: Ctx): Promise<Response | null> {
  if (!c.p.startsWith('/api/livelink')) return null;
  await ensure();
  if (c.p === '/api/livelink' && c.m === 'GET') return json(snapshot());
  if (c.p === '/api/livelink/stream' && c.m === 'GET') return stream(c.req);
  if (c.p === '/api/livelink/demo' && c.m === 'GET') return new Response(DEMO_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } });
  if (c.p === '/api/livelink/notes' && c.m === 'POST') {
    const b = await body(c.req);
    const notes = Array.isArray(b.notes) ? b.notes as { pitch: number; velocity?: number; ms?: number }[] : [];
    if (!notes.length) return fail('send {"notes":[{"pitch":60,"velocity":100,"ms":500}]}');
    const sent = playNotes(notes);
    return json({ sent, linked: snapshot().linked });
  }
  if (c.p === '/api/livelink/panic' && c.m === 'POST') return json({ ok: panic() });
  return fail('no such endpoint', 404);
}
