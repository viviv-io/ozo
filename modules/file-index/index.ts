// The file index: an optional local indexer the project plugin names (plugin.fileIndex), spoken to over stdio JSON-RPC (MCP), one line per message.
// Read-only tools run freely. Action tools run only from the page's confirm dialogs, one item at a time:
// measure first, then safe items, and "ask" items only with your yes.

import { existsSync } from 'node:fs';
import BRAND from '../../brand.json';
import { plugin } from '../plugin';

const CFG = plugin.fileIndex;
const ENGINE = CFG && existsSync(CFG.command[0]) ? CFG.command : null;
/** Only read: safe to call any time. */
export const READ_ONLY = new Set(CFG?.readOnly ?? []);
/** Change things (in the indexer's own undoable way): only with a confirm from the page. */
export const ACTIONS = new Set(CFG?.actions ?? []);
export const QUICK = CFG?.quick ?? [];

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
let proc: ReturnType<typeof Bun.spawn> | null = null;
let ready: Promise<void> | null = null;
let id = 10;
const pending = new Map<number, Pending>();

function write(msg: object) {
  const stdin = proc!.stdin as import('bun').FileSink;
  stdin.write(JSON.stringify(msg) + '\n');
  stdin.flush();
}

async function read(stream: ReadableStream<Uint8Array>) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of stream) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const m = JSON.parse(line);
        const p = m.id !== undefined ? pending.get(m.id) : undefined;
        if (p) { clearTimeout(p.timer); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
      } catch { /* not JSON: ignore */ }
    }
  }
  proc = null; ready = null;
  for (const [k, p] of pending) { p.reject(new Error('the file index stopped')); pending.delete(k); }
}

function request(method: string, params: object, timeoutMs = 90_000): Promise<unknown> {
  const n = id++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(n); reject(new Error(`the file index took too long (${method})`)); }, timeoutMs);
    pending.set(n, { resolve, reject, timer });
    write({ jsonrpc: '2.0', id: n, method, params });
  });
}

async function connect() {
  if (ready) return ready;
  if (!ENGINE) throw new Error('no file index set up');
  proc = Bun.spawn(ENGINE, { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' });
  read(proc.stdout as ReadableStream<Uint8Array>);
  ready = (async () => {
    await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: BRAND.name, version: '0.1.0' } }, 15_000);
    write({ jsonrpc: '2.0', method: 'notifications/initialized' });
  })();
  ready.catch(() => { ready = null; proc?.kill(); proc = null; });
  return ready;
}

export function available() { return Boolean(ENGINE); }

export async function tools(): Promise<{ name: string; description: string }[]> {
  await connect();
  const r = (await request('tools/list', {})) as { tools: { name: string; description: string }[] };
  return r.tools.map((t) => ({ name: t.name, description: t.description }));
}

/** Calls one tool and returns its text (the indexer answers in text or JSON text). */
export async function call(name: string, args: object = {}): Promise<{ text: string; json: unknown }> {
  if (!READ_ONLY.has(name) && !ACTIONS.has(name)) throw new Error(`not a file-index tool this project allows: ${name}`);
  await connect();
  const r = (await request('tools/call', { name, arguments: args })) as { content?: { type: string; text?: string }[]; isError?: boolean };
  const text = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
  if (r.isError) throw new Error(text || 'the file index refused');
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* plain text */ }
  return { text, json };
}

export function close() { proc?.kill(); proc = null; ready = null; }
