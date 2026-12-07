// folof's control channel, the server half: a shell line in (POST /api/folof/command), every listening player out
// (GET /api/folof/stream, server-sent events). A chat session, the starfield dashboard, or another tab sends a line;
// every folof player that listens (the stream page, the overlay, the folof page) runs it through its director, so a
// look changes on air with no reload. GET /api/folof/recent lists the last lines.
//
// Only lines go through (200 characters, folof's shell language; see commands.ts). Nothing here runs anything on the
// machine. The server listens on loopback only; cross-origin posts are allowed only from loopback pages (the starfield
// dashboard runs on its own port).
import { fail, json, type Ctx } from '../../server/http';

export interface ControlLine { id: number; at: number; line: string; from: string }

const subs = new Set<(l: ControlLine) => void>();
const recent: ControlLine[] = [];
let seq = 0;

/** Send a line to every listening player. Returns it, or null when it is empty or too long. */
export function sendLine(line: string, from = 'remote'): ControlLine | null {
  const l = line.trim();
  if (!l || l.length > 200 || /[\u0000-\u001f]/.test(l)) return null;
  const msg: ControlLine = { id: ++seq, at: Date.now(), line: l, from: from.slice(0, 32).replace(/[^\w .:-]/g, '') || 'remote' };
  recent.push(msg); if (recent.length > 50) recent.shift();
  for (const f of subs) f(msg);
  return msg;
}
export function recentLines(): readonly ControlLine[] { return recent; }
export function listen(f: (l: ControlLine) => void): () => void { subs.add(f); return () => { subs.delete(f); }; }

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
function cors(req: Request): Record<string, string> {
  const o = req.headers.get('origin');
  return o && LOOPBACK.test(o) ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'GET, POST', Vary: 'Origin' } : {};
}
const withCors = (r: Response, req: Request) => { for (const [k, v] of Object.entries(cors(req))) r.headers.set(k, v); return r; };

function stream(req: Request): Response {
  const enc = new TextEncoder();
  let off = () => {}; let beat: ReturnType<typeof setInterval> | null = null;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const push = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { /* closed */ } };
      push(': folof control\n\n');
      off = listen((l) => push(`data: ${JSON.stringify(l)}\n\n`));
      beat = setInterval(() => push(': beat\n\n'), 15000);
      req.signal.addEventListener('abort', () => { off(); if (beat) clearInterval(beat); try { c.close(); } catch { /* closed */ } });
    },
    cancel() { off(); if (beat) clearInterval(beat); },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...cors(req) } });
}

export async function controlRoutes({ req, p, m }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/folof/')) return null;
  if (m === 'OPTIONS') return withCors(new Response(null, { status: 204 }), req);
  const origin = req.headers.get('origin');
  if (origin && !LOOPBACK.test(origin)) return fail('only pages on this machine may send folof lines', 403);
  if (p === '/api/folof/stream' && m === 'GET') return stream(req);
  if (p === '/api/folof/recent' && m === 'GET') return withCors(json({ lines: recentLines() }), req);
  if (p === '/api/folof/command' && m === 'POST') {
    let b: Record<string, unknown> = {};
    try { b = (await req.json()) as Record<string, unknown>; } catch { /* empty */ }
    const sent = typeof b.line === 'string' ? sendLine(b.line, typeof b.from === 'string' ? b.from : 'remote') : null;
    return withCors(sent ? json({ ok: true, sent, listening: subs.size }) : fail('line: up to 200 characters of folof shell'), req);
  }
  return null;
}
