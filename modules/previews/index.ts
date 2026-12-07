// Site previews for the Browser place's Preview Bench (dev build only): each site's preview server, its local and tailnet
// address, whether it is running, and a Start and Stop that run only what the owner set down in ~/.config/ozo/previews.json
// (OZO_PREVIEWS overrides it): { "previews": [{ "id": "viviv-site", "dir": "~/path", "cmd": ["bun","run","dev"], "port": 4321 }] }.
// Nothing is invented: a site with no entry shows as not set up. The command is an argv list, never a shell string; a
// preview is only stopped if this server started it. The probe and the spawn are handed in, so tests start nothing.
import { existsSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { links } from 'maia-ui/tailnet';

export interface Entry { id: string; title: string; dir: string; cmd: string[]; port: number; path: string }
export interface Item { id: string; title: string; port: number | null; running: boolean; configured: boolean; started: boolean; local: string | null; tailnet: string | null }
export interface Child { pid?: number; kill(): void; unref?(): void }
export interface Deps {
  path?: string;
  probe?: (port: number) => Promise<boolean>;
  spawn?: (cmd: string[], cwd: string) => Child;
  links?: (port: number, path: string) => { local: string; tailnet: string | null };
  /** Site ids to list even with no entry (shown as not set up). */
  sites?: string[];
}

export const configPath = (home = homedir()) => process.env.OZO_PREVIEWS || join(home, '.config', 'ozo', 'previews.json');
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const expand = (p: string) => (p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);

/** The file's entries that are well formed: a safe id, an argv list of strings, a port from 1024 up. Others are dropped. */
export function parse(raw: string): Entry[] {
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return []; }
  const list = (j as { previews?: unknown })?.previews;
  if (!Array.isArray(list)) return [];
  const out: Entry[] = [];
  for (const e of list as Record<string, unknown>[]) {
    const id = typeof e?.id === 'string' ? e.id : '';
    const cmd = Array.isArray(e?.cmd) && e.cmd.length > 0 && e.cmd.every((x) => typeof x === 'string' && x.length > 0) ? (e.cmd as string[]) : null;
    const port = Number(e?.port);
    if (!SAFE_ID.test(id) || !cmd || typeof e.dir !== 'string' || !Number.isInteger(port) || port < 1024 || port > 65535) continue;
    out.push({ id, title: typeof e.title === 'string' && e.title ? e.title : id, dir: e.dir, cmd, port, path: typeof e.path === 'string' && e.path.startsWith('/') ? e.path : '/' });
  }
  return out;
}
export function read(path = configPath()): Entry[] {
  try { return existsSync(path) ? parse(readFileSync(path, 'utf8')) : []; } catch { return []; }
}

/** True when something accepts a connection on 127.0.0.1:port within 300 ms. */
export const tcpProbe = (port: number): Promise<boolean> => new Promise((resolve) => {
  const sock = connect({ host: '127.0.0.1', port });
  const finish = (v: boolean) => { sock.destroy(); resolve(v); };
  sock.setTimeout(300, () => finish(false));
  sock.once('connect', () => finish(true));
  sock.once('error', () => finish(false));
});

const spawned = new Map<string, Child>();
const realSpawn = (cmd: string[], cwd: string): Child => {
  const p = (globalThis as { Bun?: { spawn(c: string[], o: unknown): Child } }).Bun!.spawn(cmd, { cwd, stdout: 'ignore', stderr: 'ignore', stdin: 'ignore' });
  p.unref?.();
  return p;
};

export async function list(d: Deps = {}): Promise<Item[]> {
  const probe = d.probe ?? tcpProbe, lk = d.links ?? links;
  const entries = read(d.path);
  const items: Item[] = await Promise.all(entries.map(async (e) => {
    const a = lk(e.port, e.path);
    return { id: e.id, title: e.title, port: e.port, running: await probe(e.port), configured: true, started: spawned.has(e.id), local: a.local, tailnet: a.tailnet };
  }));
  for (const id of d.sites ?? []) if (!items.some((i) => i.id === id)) items.push({ id, title: id, port: null, running: false, configured: false, started: false, local: null, tailnet: null });
  return items;
}

export type Done = { done: boolean; message: string };
export async function start(id: string, d: Deps = {}): Promise<Done> {
  const e = read(d.path).find((x) => x.id === id);
  if (!e) return { done: false, message: `No preview command is set for ${id}. Add it to ${configPath().replace(/^\/Users\/[^/]+/, '~')}.` };
  if (await (d.probe ?? tcpProbe)(e.port)) return { done: true, message: `${e.title} is already answering on port ${e.port}.` };
  const dir = expand(e.dir);
  if (!existsSync(dir) && !d.spawn) return { done: false, message: `The folder for ${e.title} is not there.` };
  try { spawned.set(id, (d.spawn ?? realSpawn)(e.cmd, dir)); } catch (err) { return { done: false, message: `Could not start ${e.title}: ${String((err as Error).message ?? err)}` }; }
  return { done: true, message: `Starting ${e.title} on port ${e.port}.` };
}
export function stop(id: string): Done {
  const c = spawned.get(id);
  if (!c) return { done: false, message: 'Only a preview started from here can be stopped from here.' };
  try { c.kill(); } catch { /* already gone */ }
  spawned.delete(id);
  return { done: true, message: `Stopped ${id}.` };
}
export const _forget = () => spawned.clear();
