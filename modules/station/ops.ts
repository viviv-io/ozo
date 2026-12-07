// starfield's operator places (dev build only): GET /api/starfield/ops. Agents (who is building what, on which model,
// and whether they are really at work), live Claude Code sessions with plan usage, local models loaded now, MCP
// servers, the project's tools, spend and traceability. It reads the Quark shell's state (127.0.0.1:8757/state.json,
// cached there, so nothing is parsed twice) and derives every status live: an agent counts as working only when its
// files changed in the last 10 minutes, a session only when its transcript did (Quark's usage reader), whatever the
// hand-kept agents.json says. Local models: Nova's and this Mac's Ollama /api/ps (which models are loaded right now).
// Every part says live or missing, and why. Read only.

import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SANDBOX } from '../library';

export type Live = 'working' | 'idle' | 'quiet' | 'ready' | 'done';
export interface Agent { name: string; role: string; model: string; via: string; kind: string; cost: Cost; owns: string[]; said: string; live: Live; lastSec: number | null; spark: number[] }
/** How an agent is paid for, as a chip: the plan (Paid), Console credits (Credits, Candle), or free (Local). */
export type Cost = 'Paid' | 'Credits' | 'Local';
export function costOf(a: { kind?: unknown; via?: unknown; model?: unknown; runs_on?: unknown }): Cost {
  const t = `${a.via ?? ''} ${a.model ?? ''}`.toLowerCase();
  if (/candle|console credits|batch/.test(t)) return 'Credits';
  if (a.kind === 'local' || a.runs_on === 'local-ai' || /qwen|ollama/.test(t)) return 'Local';
  return 'Paid';
}

/** File activity in an agent's folders: changes per 10 minutes over the last 2 hours, oldest first. A bounded walk
 *  (skips node_modules, .git, dist, build; at most 6000 files per agent), cached a minute. */
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '__pycache__', '.venv', 'DerivedData']);
const sparkCache = new Map<string, { at: number; spark: number[] }>();
export function fileSpark(root: string, paths: string[], now = Date.now()): number[] {
  const key = paths.join('|');
  const c = sparkCache.get(key);
  if (c && now - c.at < 60_000) return c.spark;
  const spark = new Array(12).fill(0) as number[];
  let budget = 6000;
  const visit = (p: string) => {
    if (budget-- <= 0) return;
    let st; try { st = statSync(p); } catch { return; }
    if (st.isDirectory()) { let names: string[] = []; try { names = readdirSync(p); } catch { return; } for (const n of names) if (!SKIP.has(n) && !n.startsWith('.')) visit(join(p, n)); return; }
    const age = Math.max(0, (now - st.mtimeMs) / 600_000);
    if (age < 12) spark[11 - Math.floor(age)]! += 1;
  };
  for (const rel of paths) visit(join(root, rel));
  sparkCache.set(key, { at: now, spark });
  return spark;
}

/** An agent's live state from how long ago its files changed (Quark's `active`, seconds), not from the hand list. */
export function agentLive(said: string, activeSec: number | null | undefined): Live {
  const s = said.toLowerCase();
  if (s.startsWith('done')) return 'done';
  if (activeSec == null) return s.startsWith('ready') ? 'ready' : 'quiet';
  if (activeSec < 600) return 'working';
  if (activeSec < 7200) return 'idle';
  return 'quiet';
}
/** A Claude Code session or subagent from its transcript's last write (seconds since). */
export function sessionLive(sinceSec: number): 'active' | 'idle' | 'ended' {
  return sinceSec < 180 ? 'active' : sinceSec < 1800 ? 'idle' : 'ended';
}

type Get = (url: string, ms: number) => Promise<unknown>;
const realGet: Get = async (url, ms) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), redirect: 'manual' });
  if (r.status !== 200) throw new Error(`answered ${r.status}`);
  return r.json();
};
const why = (e: unknown, where: string) => ((e as Error)?.name === 'TimeoutError' ? `${where} gave no answer in time` : `${where} is not answering`);

async function loaded(base: string | null, get: Get) {
  if (!base) return { data: 'missing', why: 'no host', models: [] as { name: string; sizeVram?: number; expiresAt?: string }[] };
  try {
    const b = (await get(`${base}/api/ps`, 2500)) as { models?: { name: string; size_vram?: number; expires_at?: string }[] };
    return { data: 'live', host: base, models: (b.models ?? []).map((m) => ({ name: m.name, sizeVram: m.size_vram, expiresAt: m.expires_at })) };
  } catch (e) { return { data: 'missing', host: base, why: why(e, base), models: [] }; }
}

export async function ops(opts: { now?: number; get?: Get; quark?: string; nova?: string | null; local?: string; root?: string } = {}) {
  const now = opts.now ?? Date.now(), get = opts.get ?? realGet;
  const quark = opts.quark ?? 'http://127.0.0.1:8757/state.json';
  const [state, nova, local] = await Promise.all([
    get(quark, 4000).then((b) => ({ ok: true as const, b }), (e) => ({ ok: false as const, why: `${why(e, 'the Quark shell (127.0.0.1:8757)')}: start it with python3 ~/singularity/quark/shell/serve.py` })),
    loaded(opts.nova ?? null, get),
    loaded(opts.local ?? 'http://127.0.0.1:11434', get),
  ]);
  const models = { nova, local };
  if (!state.ok) return { data: 'missing', why: state.why, at: new Date(now).toISOString(), models };
  const s = state.b as Record<string, unknown>;
  const arr = <T>(k: string) => (Array.isArray(s[k]) ? (s[k] as T[]) : []);
  const agents: Agent[] = arr<Record<string, unknown>>('agents').map((a) => {
    const said = String(a.status ?? '');
    const lastSec = typeof a.active === 'number' ? a.active : null;
    const live = agentLive(said, lastSec);
    const spark = opts.root && Array.isArray(a.paths) && live !== 'done' ? fileSpark(opts.root, a.paths as string[], now) : [];
    return { name: String(a.name ?? ''), role: String(a.role ?? ''), model: String(a.model ?? ''), via: String(a.via ?? ''), kind: String(a.kind ?? ''), cost: costOf(a), owns: (a.owns as string[]) ?? [], said, live, lastSec, spark };
  });
  const order: Live[] = ['working', 'idle', 'ready', 'quiet', 'done'];
  agents.sort((x, y) => order.indexOf(x.live) - order.indexOf(y.live) || (x.lastSec ?? 1e12) - (y.lastSec ?? 1e12));
  const usage = (s.usage ?? {}) as { totals?: Record<string, number>; rows?: Record<string, unknown>[]; about?: string; made?: number };
  const sessions = (usage.rows ?? []).map((r) => {
    const since = Math.max(0, now / 1000 - Number(r.last ?? 0));
    return { name: String(r.name ?? ''), kind: String(r.kind ?? ''), model: String(r.model ?? ''), finished: r.finished ?? null, spark: Array.isArray(r.spark) ? (r.spark as number[]) : [], share: Number(r.share ?? 0), out: Number(r.out ?? 0), freshIn: Number(r.fresh_in ?? 0), cachedIn: Number(r.cached_in ?? 0), activeMin: Number(r.active_min ?? 0), lastSec: Math.round(since), live: sessionLive(since) };
  }).sort((a, b) => a.lastSec - b.lastSec);
  const spendRows = arr<{ at: string; name: string; model: string; usd: number }>('spend');
  return {
    data: 'live', source: `${quark} (Quark shell; made ${usage.made ? new Date(usage.made * 1000).toISOString() : 'unknown'})`, at: new Date(now).toISOString(),
    agents,
    sessions: sessions.slice(0, 40), sessionCount: sessions.length, usageTotals: usage.totals ?? null, usageAbout: usage.about ?? null,
    models,
    mcp: arr<Record<string, unknown>>('mcp'),
    tools: arr<{ name: string; access: string; about: string; runs_on: string }>('manifest').map((t) => ({ name: t.name, access: t.access, about: t.about, runsOn: t.runs_on })),
    spend: { candle: spendRows, candleUsd: Math.round(spendRows.reduce((n, r) => n + (r.usd || 0), 0) * 100) / 100, copilot: 'budget $0: included requests only', local: 'free (Nova over the tailnet; no local models on this Mac)' },
    traceability: arr<Record<string, unknown>>('songs'),
  };
}
