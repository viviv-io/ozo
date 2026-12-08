// Approve inbox (dev build only): everything that needs the owner's yes, in one list, so he never has to open a chat.
// Four sources, one row each, every row with its own button and a confirm that names the exact hash:
//   deploy    the newest passing preview per site (status.json pipeline.awaiting); the press is the Sites page's Approve
//   station   Prepare / Switch of the station Mac's source at a hash (modules/station-source)
//   pr        a pull request waiting for him; Merge is `git merge --ff-only` then `umbra.py git push`, never gh pr merge
//   decision  an ask an agent posted with exact choices (records file below); his pick is written back for the agent
//   promote   dev is ahead of main in a repo whose default branch is dev: Promote dev fast-forwards main to dev and
//             pushes it through Umbra (this Mac only); the deploy pipeline then builds main, and its Go live rows follow
// Reading is silent. Agents can post asks (loopback only) but cannot press anything: every change needs the page's
// click, a same-origin browser request and a single-use nonce (modules/sites/approve.ts).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readStatus, deploysDir, type Status } from '../sites/index';
import * as station from '../station-source/index';

export const inboxFile = (env = process.env) => env.OZO_INBOX_FILE || join(homedir(), 'singularity/viviv/personal/records/approve-inbox.jsonl');

export interface Choice { id: string; label: string; effect: string }
export interface Ask { id: string; kind: 'decision' | 'pr'; title: string; detail: string; at: string; from: string; choices: Choice[]; hash: string | null; repo: string | null; number: number | null }
export interface Answer { id: string; choice: string; at: string }

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, n) : '');
const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const HASH = /^[0-9a-f]{7,40}$/;
/** pull requests the inbox may merge: repo name on GitHub to its clone on this Mac. */
export const PR_REPOS: Record<string, string> = {
  'viviv-io/ozo': join(homedir(), 'singularity/viviv/open-source/ozo'),
  'viviv-io/maia-ui': join(homedir(), 'singularity/quasar/maia-ui'),
  'viviv-io/deploy-pipeline': join(homedir(), 'singularity/viviv/open-source/deploy-pipeline'),
};

/** What an agent posts. Checked and clipped: the owner reads exactly these words next to his button. */
export function checkAsk(raw: Record<string, unknown>, now = new Date()): { ask: Ask | null; why: string | null } {
  const id = clip(raw.id, 64);
  if (!ID.test(id)) return { ask: null, why: 'id must be 2 to 64 characters: lowercase letters, digits, dot, dash' };
  const title = clip(raw.title, 140);
  if (!title) return { ask: null, why: 'title is needed' };
  const hash = raw.hash == null || raw.hash === '' ? null : String(raw.hash);
  if (hash && !HASH.test(hash)) return { ask: null, why: 'hash must be 7 to 40 hex characters' };
  const kind = raw.kind === 'pr' ? 'pr' : 'decision';
  let repo: string | null = null, number: number | null = null, choices: Choice[] = [];
  if (kind === 'pr') {
    repo = clip(raw.repo, 80); number = Number(raw.number);
    if (!PR_REPOS[repo]) return { ask: null, why: `repo must be one of: ${Object.keys(PR_REPOS).join(', ')}` };
    if (!Number.isInteger(number) || number < 1) return { ask: null, why: 'number must be the pull request number' };
  } else {
    const list = Array.isArray(raw.choices) ? raw.choices : [];
    choices = list.slice(0, 6).map((c) => ({ id: clip((c as Choice)?.id, 32), label: clip((c as Choice)?.label, 60), effect: clip((c as Choice)?.effect, 240) })).filter((c) => /^[a-z0-9-]{1,32}$/.test(c.id) && c.label);
    if (choices.length < 2) return { ask: null, why: 'a decision needs at least two choices, each with id and label' };
    if (new Set(choices.map((c) => c.id)).size !== choices.length) return { ask: null, why: 'choice ids must differ' };
  }
  return { ask: { id, kind, title, detail: clip(raw.detail, 600), at: now.toISOString(), from: clip(raw.from, 120), choices, hash, repo, number }, why: null };
}

export function readRecords(file = inboxFile()): { asks: Ask[]; answers: Record<string, Answer> } {
  const asks = new Map<string, Ask>(); const answers: Record<string, Answer> = {};
  if (!existsSync(file)) return { asks: [], answers };
  for (const l of readFileSync(file, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    let o: Record<string, unknown>; try { o = JSON.parse(l); } catch { continue; }
    if (o.answer === true && typeof o.id === 'string') answers[o.id] = { id: o.id, choice: String(o.choice), at: String(o.at) };
    else if (typeof o.id === 'string' && (o.kind === 'decision' || o.kind === 'pr')) asks.set(o.id, o as unknown as Ask);
  }
  return { asks: [...asks.values()], answers };
}
export function append(rec: Record<string, unknown>, file = inboxFile()) { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, `${JSON.stringify(rec)}\n`, { mode: 0o600 }); }

export interface Item {
  id: string; kind: 'deploy' | 'station' | 'pr' | 'decision' | 'promote'; title: string; detail: string; hash: string | null; at: string | null;
  /** Older builds of the same site folded under this row. */
  older?: number;
  /** Why the button is off (the row still shows). */
  blocked?: string;
  /** What the button needs from the page. */
  action: Record<string, unknown>;
}

/** The newest passing build per site; older rows fold under it. Superseded, failed-smoke and off-main builds never get a button. */
export function deployItems(st: Status): Item[] {
  const out: Item[] = [];
  for (const [site, p] of Object.entries(st.pipeline)) {
    // Done or superseded: the build is what production runs now, or it is older than what production runs.
    const prod = st.live[site], prodAt = Date.parse(prod?.at ?? '') || 0;
    const rows = p.awaiting.filter((a) => !(prod?.commit && (a.commit === prod.commit || prod.commit.startsWith(a.commit))) && !(prodAt && Date.parse(a.at) < prodAt)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const best = rows.find((a) => a.smoke === 'pass' && a.onMain !== false && !a.superseded) ?? rows.find((a) => a.smoke === 'pass' && a.onMain !== false);
    if (!best) continue;
    out.push({ id: `deploy-${site}-${best.commit}`, kind: 'deploy', title: `Go live: ${site}`, detail: `${best.subject ?? best.summary}${best.summary && best.subject ? ` · ${best.summary}` : ''}`, hash: best.commit, at: best.at, older: rows.length - 1, action: { type: 'deploy', site, commit: best.commit, dist: best.dist, url: best.url, smoke: best.smoke } });
  }
  return out;
}

export type Overview = Awaited<ReturnType<typeof station.overview>>;
/** Station: Prepare when main moved or nothing is prepared; Switch when the station does not run the checkout yet. */
export function stationItems(o: Overview | null, mainHash: string | null = null): Item[] {
  if (!o || o.data !== 'live' || !o.status || !o.view) return [];
  const s = o.status, w = { ...o.view, upToDate: o.view.upToDate || (!s.targetMain && !!mainHash && !!s.targetHash && mainHash.startsWith(s.targetHash.slice(0, 7))) }, busy = o.job != null && o.job.endedAt == null;
  const hash = s.targetMain || mainHash || s.targetHash || null;
  const items: Item[] = [];
  const base = { hash, at: null as string | null };
  const blocked = busy ? `${o.job!.action} is running (${o.job!.step || 'working'})` : undefined;
  if (!w.prepared || !w.upToDate) items.push({ ...base, id: `station-prepare-${hash}`, kind: 'station', title: 'Prepare the Nova station source', detail: `${s.targetDir} to main ${hash ?? 'as it is on GitHub'}. Nothing restarts; the stream keeps going.`, ...(blocked ? { blocked } : {}), action: { type: 'station', op: 'prepare', live: w.live } });
  if (!w.onTarget) items.push({ ...base, id: `station-switch-${hash}`, kind: 'station', title: 'Switch the Nova station to the new source', detail: `Station goes off air for about 1 to 2 minutes. ${w.prepared ? `Prepared at ${s.targetHash}.` : 'Prepares first (a few minutes, stream keeps going).'}${w.live.length ? ` Stops the live stream (${w.live.join(', ')}).` : ''}`, ...(blocked ? { blocked } : {}), action: { type: 'station', op: 'switch', live: w.live, from: `${s.runningDir} ${s.runningHash}`, to: `${s.targetDir} ${w.prepared ? s.targetHash : 'main, once prepared'}` } });
  return items;
}

export function askItems(r: ReturnType<typeof readRecords>, pr: (a: Ask) => Promise<PrInfo | null>): Promise<Item[]> {
  return Promise.all(r.asks.filter((a) => !r.answers[a.id]).map(async (a): Promise<Item | null> => {
    if (a.kind === 'decision') return { id: a.id, kind: 'decision', title: a.title, detail: a.detail, hash: a.hash, at: a.at, action: { type: 'decision', choices: a.choices } };
    const info = await pr(a);
    if (info && info.state !== 'OPEN') return null;   // merged or closed: done, the row goes
    const hash = info?.head ?? a.hash;
    const blocked = !info ? 'GitHub did not answer (gh)' : info.checks === 'fail' ? 'a check failed' : info.checks === 'pending' ? 'checks are still running' : undefined;
    return { id: a.id, kind: 'pr', title: `Merge ${a.repo}#${a.number}: ${info?.title ?? a.title}`, detail: `${a.detail ? `${a.detail} · ` : ''}Checks: ${info ? info.checksText : 'unknown'}. Merge is fast-forward through Umbra (author viviv-io, UTC).`, hash, at: a.at, ...(blocked ? { blocked } : {}), action: { type: 'pr', repo: a.repo, number: a.number, checks: info?.checksText ?? 'unknown' } };
  })).then((l) => l.filter((x): x is Item => x !== null));
}

export interface PrInfo { state: string; head: string; title: string; checks: 'pass' | 'fail' | 'pending' | 'none'; checksText: string }
export type Sh = (cmd: string[], cwd?: string) => Promise<{ code: number; out: string }>;
export const sh: Sh = async (cmd, cwd) => {
  const p = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', env: { ...process.env, TZ: 'UTC', GIT_TERMINAL_PROMPT: '0' } });
  const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out: `${o}${e}`.trim() };
};
const cache = new Map<string, { at: number; v: PrInfo | null }>();
export const resetCache = () => cache.clear();
/** One pull request through the owner's own gh login, cached 60 s. */
export async function prInfo(a: Ask, run: Sh = sh, now = Date.now()): Promise<PrInfo | null> {
  const key = `${a.repo}#${a.number}`, hit = cache.get(key);
  if (hit && now - hit.at < 60_000) return hit.v;
  const r = await run(['gh', 'pr', 'view', String(a.number), '--repo', a.repo!, '--json', 'state,headRefOid,title,statusCheckRollup']).catch(() => ({ code: 1, out: '' }));
  let v: PrInfo | null = null;
  if (r.code === 0) {
    try {
      const j = JSON.parse(r.out) as { state: string; headRefOid: string; title: string; statusCheckRollup?: { conclusion?: string; status?: string; state?: string }[] };
      const rs = j.statusCheckRollup ?? [];
      const res = rs.map((c) => (c.conclusion || c.state || c.status || '').toUpperCase());
      const fail = res.filter((x) => /FAIL|ERROR|CANCEL|TIMED/.test(x)).length, pend = res.filter((x) => !x || /PENDING|QUEUED|IN_PROGRESS|EXPECTED/.test(x)).length;
      const checks = !rs.length ? 'none' : fail ? 'fail' : pend ? 'pending' : 'pass';
      v = { state: j.state, head: j.headRefOid, title: j.title, checks, checksText: !rs.length ? 'none reported' : `${res.length - fail - pend} passing${fail ? `, ${fail} failing` : ''}${pend ? `, ${pend} running` : ''}` };
    } catch { v = null; }
  }
  cache.set(key, { at: now, v });
  return v;
}

/** The merge, step by step. Every refusal says why and nothing has changed before the last step. */
export const UMBRA = join(homedir(), 'singularity/quasar/umbra/umbra.py');
export const NOREPLY = 'viviv-io@users.noreply.github.com';
export async function mergePr(a: Ask, hash: string, run: Sh = sh): Promise<{ ok: boolean; message: string }> {
  const repo = PR_REPOS[a.repo ?? ''], n = a.number!;
  if (!repo) return { ok: false, message: 'that repository is not one the inbox merges' };
  const info = await prInfo(a, run, Date.now() + 61_000);   // fresh read, never the cache
  if (!info) return { ok: false, message: 'GitHub did not answer; nothing was merged' };
  if (info.state !== 'OPEN') return { ok: false, message: `the pull request is ${info.state.toLowerCase()}; nothing to merge` };
  if (info.head !== hash && !info.head.startsWith(hash)) return { ok: false, message: `the pull request moved to ${info.head.slice(0, 9)}; reload and look again` };
  if (info.checks === 'fail' || info.checks === 'pending') return { ok: false, message: `checks are not green (${info.checksText})` };
  const head = (await run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], repo)).out;
  if (head !== 'main') return { ok: false, message: `the clone is on ${head}, not main; nothing was merged` };
  // Two fetches: with both refs in one fetch, FETCH_HEAD names main, not the pull request.
  const fm = await run(['git', 'fetch', '-q', 'origin', 'main'], repo);
  const f = fm.code === 0 ? await run(['git', 'fetch', '-q', 'origin', `pull/${n}/head`], repo) : fm;
  if (f.code !== 0) return { ok: false, message: 'could not fetch the branch from GitHub' };
  const tip = (await run(['git', 'rev-parse', 'FETCH_HEAD'], repo)).out;
  if (!tip.startsWith(hash) && tip !== info.head) return { ok: false, message: 'the fetched branch is not the one you confirmed' };
  const local = (await run(['git', 'rev-parse', 'main'], repo)).out, remote = (await run(['git', 'rev-parse', 'origin/main'], repo)).out;
  if (local !== remote) return { ok: false, message: 'local main is not the same as origin/main; nothing was merged' };
  const anc = await run(['git', 'merge-base', '--is-ancestor', 'origin/main', tip], repo);
  if (anc.code !== 0) return { ok: false, message: 'main has moved: the branch needs updating before a fast-forward merge' };
  const log = await run(['git', 'log', '--format=%ae|%ce|%aI|%cI', `origin/main..${tip}`], repo);
  for (const l of log.out.split('\n').filter(Boolean)) {
    const [ae, ce, ad, cd] = l.split('|');
    if (ae !== NOREPLY || ce !== NOREPLY) return { ok: false, message: 'a commit is not authored and committed as viviv-io; nothing was merged' };
    if (!/(\+00:00|Z)$/.test(ad ?? '') || !/(\+00:00|Z)$/.test(cd ?? '')) return { ok: false, message: 'a commit time is not UTC (Umbra would block the push); nothing was merged' };
  }
  const m = await run(['git', 'merge', '--ff-only', tip], repo);
  if (m.code !== 0) return { ok: false, message: `git would not fast-forward: ${m.out.split('\n').pop()}` };
  const p = await run(['python3', UMBRA, 'git', 'push', 'origin', 'main'], repo);
  if (p.code !== 0) { await run(['git', 'reset', '--keep', remote], repo); return { ok: false, message: `Umbra or GitHub refused the push; main was put back (${p.out.split('\n').pop()?.slice(0, 160)})` }; }
  return { ok: true, message: `merged ${a.repo}#${n} at ${tip.slice(0, 9)} (fast-forward, pushed through Umbra)` };
}

// ---- Promote dev -----------------------------------------------------------------------------------------------------
/** Repos whose default branch is dev (main = released): GitHub name to the stable clone on this Mac, which stays on
 *  main (devhot follows it). Promote dev moves main there. */
export const PROMOTE_REPOS: Record<string, string> = {
  'viviv-io/ozo': join(homedir(), 'singularity/viviv/open-source/ozo'),
  'viviv-io/starfield': join(homedir(), 'singularity/viviv/open-source/starfield'),
  'viviv-io/maia-ui': join(homedir(), 'singularity/quasar/maia-ui'),
};
export interface DevCommit { hash: string; subject: string }
export interface DevAhead { repo: string; devTip: string; mainTip: string; commits: DevCommit[]; total: number; fastForward: boolean }

const aheadCache = new Map<string, { at: number; v: DevAhead | null }>();
/** dev's commits not on main yet (newest first, the first 30), after a fetch; cached 60 s. null: not a dev repo here. */
export async function devAhead(repo: string, run: Sh = sh, now = Date.now(), fresh = false): Promise<DevAhead | null> {
  const dir = PROMOTE_REPOS[repo], hit = aheadCache.get(repo);
  if (!dir || !existsSync(join(dir, '.git'))) return null;
  if (!fresh && hit && now - hit.at < 60_000) return hit.v;
  let v: DevAhead | null = null;
  const f = await run(['git', 'fetch', '-q', 'origin', 'main', 'dev'], dir);
  if (f.code === 0) {
    const devTip = (await run(['git', 'rev-parse', 'origin/dev'], dir)).out, mainTip = (await run(['git', 'rev-parse', 'origin/main'], dir)).out;
    if (HASH.test(devTip) && HASH.test(mainTip)) {
      const total = Number((await run(['git', 'rev-list', '--count', 'origin/main..origin/dev'], dir)).out) || 0;
      const log = total ? (await run(['git', 'log', '--format=%H%x09%s', '-n', '30', 'origin/main..origin/dev'], dir)).out : '';
      const commits = log.split('\n').filter(Boolean).map((l) => { const [hash, ...s] = l.split('\t'); return { hash: hash!, subject: s.join('\t').slice(0, 140) }; });
      const fastForward = (await run(['git', 'merge-base', '--is-ancestor', 'origin/main', 'origin/dev'], dir)).code === 0;
      v = { repo, devTip, mainTip, commits, total, fastForward };
    }
  }
  aheadCache.set(repo, { at: now, v });
  return v;
}

export function promoteItems(list: (DevAhead | null)[]): Item[] {
  return list.filter((a): a is DevAhead => !!a && a.total > 0).map((a) => {
    const name = a.repo.split('/')[1];
    const blocked = a.fastForward ? undefined : 'main has commits dev does not: bring them into dev first (no fast-forward possible)';
    return { id: `promote-${name}-${a.devTip.slice(0, 9)}`, kind: 'promote', title: `Promote dev: ${name} (${a.total} commit${a.total === 1 ? '' : 's'})`,
      detail: `${a.commits.slice(0, 3).map((c) => c.subject).join(' · ')}${a.total > 3 ? ` · and ${a.total - 3} more` : ''}. main moves to dev's tip; production deploys follow through the deploy pipeline.`,
      hash: a.devTip, at: null, ...(blocked ? { blocked } : {}), action: { type: 'promote', repo: a.repo, from: a.mainTip, commits: a.commits, total: a.total } };
  });
}

/** Fast-forward main to dev, step by step, like mergePr: every refusal says why, and nothing changes before the last
 *  step. dry: every check, then stop and say what would happen. */
export async function promoteDev(repo: string, hash: string, run: Sh = sh, dry = false): Promise<{ ok: boolean; message: string; dry?: boolean }> {
  const dir = PROMOTE_REPOS[repo];
  if (!dir) return { ok: false, message: 'that repository is not one the inbox promotes' };
  if (!HASH.test(hash)) return { ok: false, message: 'the commit you confirmed is not a hash' };
  const a = await devAhead(repo, run, Date.now(), true);   // fresh fetch, never the cache
  if (!a) return { ok: false, message: 'could not fetch dev and main from GitHub; nothing changed' };
  if (!a.devTip.startsWith(hash)) return { ok: false, message: `dev moved to ${a.devTip.slice(0, 9)}; reload and look again` };
  if (!a.total) return { ok: false, message: 'main already has everything on dev' };
  if (!a.fastForward) return { ok: false, message: 'main has commits dev does not, so it cannot fast-forward; nothing changed' };
  const head = (await run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], dir)).out;
  if (head !== 'main') return { ok: false, message: `the clone is on ${head}, not main; nothing changed` };
  const local = (await run(['git', 'rev-parse', 'main'], dir)).out;
  if (local !== a.mainTip) {   // devhot's follow may not have caught up yet: only ever forward
    if ((await run(['git', 'merge-base', '--is-ancestor', 'main', a.mainTip], dir)).code !== 0) return { ok: false, message: 'local main has commits origin/main does not; nothing changed' };
  }
  const log = await run(['git', 'log', '--format=%ae|%ce|%aI|%cI', `${a.mainTip}..${a.devTip}`], dir);
  for (const l of log.out.split('\n').filter(Boolean)) {
    const [ae, ce, ad, cd] = l.split('|');
    if (ae !== NOREPLY || ce !== NOREPLY) return { ok: false, message: 'a commit on dev is not authored and committed as viviv-io; nothing changed' };
    if (!/(\+00:00|Z)$/.test(ad ?? '') || !/(\+00:00|Z)$/.test(cd ?? '')) return { ok: false, message: 'a commit time on dev is not UTC (Umbra would block the push); nothing changed' };
  }
  const span = `${a.mainTip.slice(0, 9)}..${a.devTip.slice(0, 9)} (${a.total} commit${a.total === 1 ? '' : 's'})`;
  if (dry) return { ok: true, dry: true, message: `Dry run: main would fast-forward ${span} and be pushed through Umbra. Nothing changed.` };
  const m = await run(['git', 'merge', '--ff-only', a.devTip], dir);
  if (m.code !== 0) return { ok: false, message: `git would not fast-forward: ${m.out.split('\n').pop()}` };
  const p = await run(['python3', UMBRA, 'git', 'push', 'origin', 'main'], dir);
  if (p.code !== 0) { await run(['git', 'reset', '--keep', local], dir); return { ok: false, message: `Umbra or GitHub refused the push; main was put back (${p.out.split('\n').pop()?.slice(0, 160)})` }; }
  aheadCache.delete(repo);
  return { ok: true, message: `Promoted ${repo.split('/')[1]}: main moved ${span}, pushed through Umbra. Stable rebuilds next; Go live rows follow from the deploy pipeline.` };
}

export interface Deps { dir?: string; file?: string; station?: () => Promise<Overview | null>; run?: Sh; promote?: string[] }
/** The whole inbox. The station read gets 6 s: a slow ssh must not hold the page. */
export async function inbox(d: Deps = {}): Promise<{ count: number; items: Item[]; stationNote: string | null }> {
  const items: Item[] = deployItems(readStatus(d.dir ?? deploysDir()));
  let stationNote: string | null = null;
  const so = await Promise.race([(d.station ?? (() => station.overview()))().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
  if (so === null) stationNote = 'The station Mac did not answer in time.'; else items.push(...stationItems(so, (await sh(['git', 'rev-parse', '--short=9', 'origin/main'], PR_REPOS['viviv-io/ozo'])).out.match(/^[0-9a-f]{7,40}$/)?.[0] ?? null));
  items.push(...(await askItems(readRecords(d.file ?? inboxFile()), (a) => prInfo(a, d.run))));
  items.push(...promoteItems(await Promise.all((d.promote ?? Object.keys(PROMOTE_REPOS)).map((r) => devAhead(r, d.run).catch(() => null)))));
  return { count: items.filter((i) => !i.blocked).length, items, stationNote };
}
