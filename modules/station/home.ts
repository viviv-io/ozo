// starfield's new-tab page in one call (dev build only): GET /api/starfield/home. It reuses the starfield MCP server's
// readers (modules/starfield-mcp/core.ts), so the app and agents see the same thing: servers up or down, the sky's
// attention events, waiting-on-you, design passes waiting, live sites, and where the assistant's model is. Each part
// keeps its own `data` (live, partial or missing, with why); nothing is filled in. Read only; names and addresses only.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { API, attention, designs, realDeps, sites, status, waiting, type Deps } from '../starfield-mcp/core';

export interface Assistant { url: string | null; model: string | null; models: string[]; up: boolean; why: string }

/** Where the assistant's model runs: never this Mac (the owner's rule: no local models here). OLLAMA_HOST names a
 *  remote Ollama; else Nova's on the same tailnet (the nova-bridge Parcel), named from this Mac's tailnet suffix. */
export function assistantUrl(env = process.env, macHost: string | null): string | null {
  const raw = env.STARFIELD_ASSISTANT_URL || env.OLLAMA_HOST || '';
  // A loopback OLLAMA_HOST (this Mac) is never used: the rule wins, and Nova's is used instead.
  if (raw && !/127\.0\.0\.1|localhost|\[::1\]/.test(raw)) return raw.replace(/\/+$/, '');
  const suffix = macHost?.split('.').slice(1).join('.');
  return suffix && suffix.endsWith('.ts.net') ? `https://nova.${suffix}:11434` : null;
}

export async function assistant(url: string | null, get: (u: string, ms: number) => Promise<unknown> = defaultGet): Promise<Assistant> {
  if (!url) return { url: null, model: null, models: [], up: false, why: 'no remote model host: set OLLAMA_HOST (a tailnet Ollama, never this Mac)' };
  try {
    const body = (await get(`${url}/api/tags`, 2500)) as { models?: { name?: string }[] };
    const models = (body.models ?? []).map((m) => m.name ?? '').filter(Boolean);
    const model = ['qwen3:8b', 'qwen3-8b-16k:latest'].find((m) => models.includes(m)) ?? models.find((m) => !/vl/.test(m)) ?? null;
    return { url, model, models, up: true, why: model ? 'answering' : 'answering, but it has no text model' };
  } catch { return { url, model: null, models: [], up: false, why: `${url} is not answering (is Nova awake and on the tailnet?)` }; }
}
async function defaultGet(u: string, ms: number) {
  if (!/^https:\/\/[a-z0-9.-]+\.ts\.net(:\d+)?$/.test(new URL(u).origin)) throw new Error('tailnet only');
  const r = await fetch(u, { signal: AbortSignal.timeout(ms), redirect: 'manual' });
  if (r.status !== 200) throw new Error(String(r.status));
  return r.json();
}

/** ozo's own pages (senes, Mixer, pipip, …) by address and title, read from src/routes.tsx so the bar can open them. */
export interface OzoPage { path: string; title: string; group: string; line: string }
export function parsePages(src: string): OzoPage[] {
  const out: OzoPage[] = [];
  const re = /\{\s*path:\s*'([^']+)',\s*title:\s*'((?:[^'\\]|\\.)*)',\s*glyph:\s*'[^']*',\s*group:\s*'([^']+)',(?:\s*soon:\s*'[^']*',)?\s*line:\s*'((?:[^'\\]|\\.)*)'/g;
  for (const m of src.matchAll(re)) if (!out.some((o) => o.path === m[1])) out.push({ path: m[1]!, title: m[2]!.replace(/\\'/g, "'"), group: m[3]!, line: m[4]!.replace(/\\'/g, "'") });
  return out;
}
const ROUTES = join(import.meta.dir, '../../src/routes.tsx');
export function ozoPages(file = ROUTES) {
  if (!existsSync(file)) return { data: 'missing' as const, why: 'src/routes.tsx is not there', items: [] as OzoPage[] };
  return { data: 'live' as const, source: 'Tools/ozo/src/routes.tsx', items: parsePages(readFileSync(file, 'utf8')) };
}

/** Tailnet addresses for the servers (so the iPhone and iPad can open them), from the station's links. ozo's own
 *  server is up by definition (it is answering this): asking itself can time out while it is busy with this call. */
type Link = { port: number; tailnet: string | null };
export async function home(d: Deps, links: Link[], ai: () => Promise<Assistant>) {
  const tail = new Map(links.map((l) => [l.port, l.tailnet]));
  const [servers, att, wait, des, site, asst] = await Promise.all([status(d), attention(d, { limit: 12 }), Promise.resolve(waiting(d, { limit: 8 })), designs(d), sites(d), ai()]);
  const s = 'services' in servers ? { ...servers, services: servers.services.map((x) => ({ ...x, up: x.up || x.port === API, tailnet: tail.get(x.port) ?? null })) } : servers;
  return { at: new Date(d.now()).toISOString(), servers: s, attention: att, waiting: wait, designs: des, sites: site, assistant: asst, pages: ozoPages() };
}

let deps: Deps | null = null;
export const realHome = async (links: () => { host: string | null; links: Link[] }) => {
  const l = links();
  return home((deps ??= realDeps()), l.links, () => assistant(assistantUrl(process.env, l.host)));
};
