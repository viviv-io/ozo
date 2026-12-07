// Deploy history and live status, for the owner's dashboards. Same file in each gated site (ozo-site, viviv-site,
// ozo-fm); keep the copies identical.
//   <dir>/deploys.jsonl  append-only, one JSON object per line ("deploy", "smoke", "fail" or "domain" events, v: 1), never
//                        rewritten. A site's live build is its latest "deploy" line with target "production".
//   <dir>/status.json    rewritten at each step while a deploy runs, plus the last production deploy per site.
// <dir> is OZO_DEPLOYS_DIR, else ~/.config/ozo/deploys. No secrets ever: values that look like a PIN hash, a key or a
// token are refused.
//
//   bun tools/deploy-record.ts step <site> <target> <commit> <step> <running|pass|fail> [note]
//   bun tools/deploy-record.ts add '<json>'        (an event; "at" and "v" are filled in)
//   bun tools/deploy-record.ts done | failed [note]
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const deploysDir = () => process.env.OZO_DEPLOYS_DIR || join(homedir(), '.config', 'ozo', 'deploys');
const SECRETISH = /pbkdf2|\$\d{5,6}\$|-----BEGIN|^[A-Za-z0-9_-]{40,}$/;
const ALLOWED_LONG = new Set(['distSha256']);

export type Event = Record<string, unknown> & { event: 'deploy' | 'smoke' | 'fail' | 'domain'; site: string };
interface Step { name: string; state: 'running' | 'pass' | 'fail'; at: string; note?: string }
interface Status {
  v: 1; updatedAt: string;
  running: null | { site: string; target: string; commit: string; startedAt: string; step: string; steps: Step[] };
  live: Record<string, unknown>;
  last?: unknown;
}

/** Refuses anything that could carry a secret: long opaque strings (other than the dist hash), PIN-hash shapes. */
export function assertClean(v: unknown, key = ''): void {
  if (typeof v === 'string') {
    if (!ALLOWED_LONG.has(key) && SECRETISH.test(v)) throw new Error(`deploy-record: "${key}" looks like a secret; refusing`);
    if (ALLOWED_LONG.has(key) && !/^[0-9a-f]{64}$/.test(v)) throw new Error('deploy-record: distSha256 must be 64 hex');
  } else if (Array.isArray(v)) v.forEach((x) => assertClean(x, key));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
    if (/pin|secret|token|password|key$/i.test(k)) throw new Error(`deploy-record: field "${k}" is not allowed`);
    assertClean(x, k);
  }
}

function readStatus(dir: string): Status {
  try { return JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8')) as Status; }
  catch { return { v: 1, updatedAt: new Date().toISOString(), running: null, live: {} }; }
}
function writeStatus(dir: string, s: Status) {
  s.updatedAt = new Date().toISOString();
  const tmp = join(dir, `.status.${process.pid}.json`);
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n');
  renameSync(tmp, join(dir, 'status.json'));     // readers never see half a file
}

export function addEvent(e: Event, dir = deploysDir(), now = new Date()): Record<string, unknown> {
  if (!['deploy', 'smoke', 'fail', 'domain'].includes(e.event) || !e.site) throw new Error('deploy-record: event and site are required');
  const line = { v: 1, at: now.toISOString(), ...e };
  assertClean(line);
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'deploys.jsonl'), JSON.stringify(line) + '\n');
  if (e.event === 'deploy' && e.target === 'production') {
    const s = readStatus(dir);
    s.live[e.site] = { commit: e.commit, deploymentId: e.deploymentId, url: e.url, at: line.at, smoke: null };
    writeStatus(dir, s);
  } else if (e.event === 'smoke') {
    const s = readStatus(dir);
    const live = s.live[e.site] as { deploymentId?: string } | undefined;
    if (live && live.deploymentId === e.deploymentId) { (live as Record<string, unknown>).smoke = e.result; writeStatus(dir, s); }
  }
  return line;
}

export function step(site: string, target: string, commit: string, name: string, state: Step['state'], note?: string, dir = deploysDir()) {
  assertClean({ site, target, commit, name, note });
  mkdirSync(dir, { recursive: true });
  const s = readStatus(dir);
  const at = new Date().toISOString();
  if (!s.running || s.running.site !== site || s.running.commit !== commit || s.running.target !== target) {
    s.running = { site, target, commit, startedAt: at, step: name, steps: [] };
  }
  const prev = s.running.steps.find((x) => x.name === name);
  if (prev) Object.assign(prev, { state, at, ...(note ? { note } : {}) });
  else s.running.steps.push({ name, state, at, ...(note ? { note } : {}) });
  s.running.step = state === 'fail' ? 'failed' : name;
  writeStatus(dir, s);
}

export function finish(ok: boolean, note?: string, dir = deploysDir()) {
  const s = readStatus(dir);
  if (s.running) {
    s.running.steps.push({ name: ok ? 'done' : 'failed', state: ok ? 'pass' : 'fail', at: new Date().toISOString(), ...(note ? { note } : {}) });
    s.running.step = ok ? 'done' : 'failed';
    const r = s.running;
    if (!ok) addEvent({ event: 'fail', site: r.site, target: r.target, commit: r.commit, step: r.steps.at(-2)?.name ?? '', note: note ?? '' }, dir);
    const after = readStatus(dir);
    after.running = null;
    after.last = r;
    writeStatus(dir, after);
  }
}

if (import.meta.main) {
  const [cmd, ...a] = process.argv.slice(2);
  try {
    if (cmd === 'step') step(a[0]!, a[1]!, a[2]!, a[3]!, a[4] as Step['state'], a[5]);
    else if (cmd === 'add') console.log(JSON.stringify(addEvent(JSON.parse(a[0]!) as Event)));
    else if (cmd === 'done' || cmd === 'failed') finish(cmd === 'done', a[0]);
    else { console.error('usage: deploy-record.ts step <site> <target> <commit> <step> <running|pass|fail> [note] | add <json> | done | failed [note]'); process.exit(2); }
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
