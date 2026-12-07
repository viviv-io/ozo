// baton in starfield (#/command/baton, dev build only): the agents' job queue (viviv-io/baton, issues are the jobs) as
// a board. Read through the owner's own `gh` login on this Mac: issues with their labels and comments, the hand-off
// files in handoffs/ and the briefs in briefs/. Nothing here holds or sends a token: `gh` keeps its own login, and only
// the fields below leave the server (no raw download URLs, which carry a token). Cached for 60 s.
// Two changes, page only, each after the owner's click and a ChangeConfirm: re-label an issue between open,
// waiting-on-owner and done (done also closes it; open again reopens it), and add a comment. Nothing is deleted.
// The page imports the pure helpers below (grouping, filters, moves), so nothing at the top touches Bun or process.
const ENV: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {};
import { agentRows, statusLines, type AgentRow, type StatusLine } from './status';
import { buildFeed, type FeedMsg } from './feed';
export type { AgentRow, AgentSub, StatusLine } from './status';
export { buildFeed, messagesOf, roster } from './feed';
export type { FeedMsg, FeedType, Presence, Roster } from './feed';

export const REPO = ENV.OZO_BATON_REPO || 'viviv-io/baton';
export const CACHE_MS = 60_000;

/* Shapes (only these fields leave the server) ----------------------------------------------------------------------- */

export type State = 'open' | 'claimed' | 'blocked' | 'waiting' | 'done';
export const STATES: readonly State[] = ['waiting', 'open', 'claimed', 'blocked', 'done'];
export const STATE_LABEL: Record<State, string> = { open: 'open', claimed: 'claimed', blocked: 'blocked', waiting: 'waiting-on-owner', done: 'done' };
export const HOSTS = ['mini', 'pc', 'any'] as const;
export type Host = typeof HOSTS[number];
export const HOST_NAME: Record<Host, string> = { mini: 'the Mac mini', pc: 'the Windows PC', any: 'any machine' };

export interface Comment { author: string; at: string; text: string }
export interface Issue {
  number: number; title: string; url: string; state: State; closed: boolean;
  agents: string[]; hosts: Host[]; repos: string[]; labels: string[];
  createdAt: string; updatedAt: string; lastActivity: string;
  brief: { name: string; url: string } | null;
  comments: number; lastComment: Comment | null;
  /** For waiting-on-owner: what the owner is asked, from the latest comment (its "Needs the owner" part when it has one). */
  question: string | null;
  /** Status lines (context/reporting.md) from its comments, oldest first; the last 30. */
  statuses: StatusLine[];
}
export type HandoffState = 'done' | 'partial' | 'blocked';
export interface Handoff {
  id: string; source: 'file' | 'comment'; title: string; url: string; at: string;
  state: HandoffState | null; summary: string; issue: number | null; hosts: Host[];
}
export interface Machine { host: Host; name: string; claimed: { number: number; title: string; url: string }[]; open: number; lastHandoff: string | null; lastMoved: string | null; quietHours: number | null }
export type Data = 'live' | 'partial' | 'missing';
export interface Overview {
  data: Data; at: string; why?: string; repo: string; repoUrl: string;
  counts: Record<State, number>; issues: Issue[]; waiting: Issue[]; handoffs: Handoff[]; machines: Machine[];
  facets: { agents: string[]; hosts: Host[]; repos: string[] }; errors: string[];
  /** One row per claimed job, from its status lines and live heartbeats; filled in per answer by live(). */
  agents: AgentRow[];
  /** Every agent message in the issue comments (signed, joined and left lines), oldest first; no GitHub login kept. */
  feed: FeedMsg[];
}

/** The overview with the Agents rows built now (heartbeats arrive between reads, so this is never cached). */
export const live = (v: Overview, now = Date.now()): Overview => ({ ...v, agents: v.data === 'missing' ? [] : agentRows(v.issues, now) });

/* gh, through one runner (the tests hand in a fake) ----------------------------------------------------------------- */

export interface GhResult { code: number; out: string; err: string }
export type Gh = (args: string[], stdin?: string) => Promise<GhResult>;

/** Runs `gh` with a fixed argv (no shell), its own login, and nothing on the command line that came from a page
 *  except checked issue numbers and labels; comment text goes in on stdin. */
export const realGh: Gh = async (args, stdin) => {
  try {
    const p = Bun.spawn(['gh', ...args], { stdin: stdin === undefined ? 'ignore' : new Blob([stdin]), stdout: 'pipe', stderr: 'pipe', env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out, err };
  } catch (e) { return { code: -1, out: '', err: `gh could not start: ${(e as Error).message}` }; }
};

/** A gh error, short and with anything token-shaped or URL-with-query removed. */
export function ghError(r: GhResult): string {
  const t = (r.err || r.out || `gh exited ${r.code}`).split('\n').map((s) => s.trim()).filter(Boolean)[0] ?? `gh exited ${r.code}`;
  return t.replace(/\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '[token]').replace(/(https?:\/\/\S+?)\?\S*/g, '$1').slice(0, 200);
}

async function ghJson<T>(gh: Gh, args: string[]): Promise<T> {
  const r = await gh(args);
  if (r.code !== 0) throw new Error(ghError(r));
  return JSON.parse(r.out) as T;
}

/* Parsing ----------------------------------------------------------------------------------------------------------- */

interface RawLabel { name: string }
interface RawComment { author?: { login?: string } | null; body?: string; createdAt?: string; url?: string }
export interface RawIssue { number: number; title: string; body?: string; state?: string; url: string; labels?: RawLabel[]; comments?: RawComment[]; createdAt: string; updatedAt: string }

/** Plain text from a markdown snippet: no emphasis, code ticks, headings or link targets, one line. */
export function plain(md: string, n = 240): string {
  const t = md.replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '').replace(/^\s*[-*+]\s+/gm, '').replace(/[*_`>]/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

/** One state per issue: closed is done; otherwise the strongest label (done, waiting-on-owner, blocked, claimed, open). */
export function stateOf(labels: string[], closed: boolean): State {
  if (closed || labels.includes('done')) return 'done';
  if (labels.includes('waiting-on-owner')) return 'waiting';
  if (labels.includes('blocked')) return 'blocked';
  if (labels.includes('claimed')) return 'claimed';
  return 'open';
}

const BRIEF_RE = /briefs\/([A-Za-z0-9._-]+\.md)/;
export const blobUrl = (repo: string, path: string) => `https://github.com/${repo}/blob/main/${path}`;

/** What the owner is asked: the latest comment's "Needs the owner" part (to the next heading or bold label), or its
 *  first paragraph. */
export function questionOf(body: string): string {
  const m = /needs the owner\W*:?\**\s*([\s\S]*?)(?:\n\s*\n|$)/i.exec(body);
  if (m && m[1]!.trim()) return plain(m[1]!, 320);
  const para = body.split(/\n\s*\n/).map((s) => s.trim()).find((s) => s && !/^#/.test(s)) ?? body;
  return plain(para, 320);
}

export function parseIssue(r: RawIssue, repo = REPO, briefs: Set<string> | null = null): Issue {
  const labels = (r.labels ?? []).map((l) => l.name);
  const closed = (r.state ?? '').toUpperCase() === 'CLOSED';
  const state = stateOf(labels, closed);
  const pre = (p: string) => labels.filter((l) => l.startsWith(p)).map((l) => l.slice(p.length)).sort();
  const hosts = pre('host:').filter((h): h is Host => (HOSTS as readonly string[]).includes(h));
  const comments = (r.comments ?? []).filter((c) => c.body);
  const last = comments.at(-1);
  const lastComment = last ? { author: last.author?.login ?? 'someone', at: last.createdAt ?? r.updatedAt, text: plain(last.body ?? '', 200) } : null;
  const b = BRIEF_RE.exec(r.body ?? '');
  const brief = b && (!briefs || briefs.has(b[1]!)) ? { name: b[1]!, url: blobUrl(repo, `briefs/${b[1]}`) } : null;
  const times = [r.updatedAt, r.createdAt, ...comments.map((c) => c.createdAt ?? '')].filter(Boolean).sort();
  return {
    number: r.number, title: r.title, url: r.url, state, closed,
    agents: pre('agent:'), hosts: hosts.length ? hosts : ['any'], repos: pre('repo:'), labels,
    createdAt: r.createdAt, updatedAt: r.updatedAt, lastActivity: times.at(-1) ?? r.updatedAt,
    brief, comments: comments.length, lastComment,
    statuses: comments.flatMap((c) => statusLines(c.body ?? '', c.createdAt ?? r.updatedAt)).slice(-30),
    question: state === 'waiting' ? (last?.body ? questionOf(last.body) : plain(r.body ?? '', 320) || null) : null,
  };
}

/** A hand-off's state line, in any of the shapes agents write: `*State*: done`, `**State:** blocked / …`, `State: partial`. */
export function handoffState(text: string): HandoffState | null {
  const m = /(?:^|\n)\s*[-*]?\s*[*_]*state[*_]*\s*:?\s*[*_]*\s*:?\s*[*_]*\s*(done|partial|blocked)\b/i.exec(text);
  return m ? (m[1]!.toLowerCase() as HandoffState) : null;
}

/** The text after a labelled part of a hand-off ("*What changed*:", "**Needs the owner:**"), to the next blank line or label. */
export function section(text: string, label: string): string {
  const m = new RegExp(`[*_]*${label}[*_]*\\s*:?[*_]*\\s*:?\\s*([\\s\\S]*?)(?:\\n\\s*[-*]?\\s*[*_]+[A-Z][^\\n]*?[*_]*\\s*:|\\n\\s*\\n|$)`, 'i').exec(text);
  return m ? plain(m[1]!, 180) : '';
}

/** One line about a hand-off: its "What changed", else what it needs from the owner, else what is left, else the first
 *  plain line after the title that is neither the state nor a bare label. */
export function handoffSummary(text: string): string {
  for (const l of ['what changed', 'needs the owner', 'left']) { const t = section(text, l); if (t) return t; }
  const line = text.split('\n').map((s) => s.trim()).find((s) => s && !/^#/.test(s) && !/^[-*]?\s*[*_]*state[*_]*\s*:/i.test(s) && !plain(s).endsWith(':'));
  return line ? plain(line, 180) : '';
}

/** handoffs/<YYYY-MM-DD>-<slug>.md → the date and the job slug (which matches briefs/<slug>.md). */
export function handoffName(name: string): { date: string | null; slug: string } {
  const m = /^(\d{4}-\d{2}-\d{2})-(.+)\.md$/.exec(name);
  return m ? { date: m[1]!, slug: m[2]! } : { date: null, slug: name.replace(/\.md$/, '') };
}

/** A comment that is a hand-off: it says hand-off and carries a state line. */
export const isHandoffComment = (body: string) => /hand-?off/i.test(body) && handoffState(body) !== null;

export function commentHandoffs(raw: RawIssue[], issues: Map<number, Issue>): Handoff[] {
  const out: Handoff[] = [];
  for (const r of raw) for (const c of r.comments ?? []) {
    if (!c.body || !isHandoffComment(c.body)) continue;
    const heading = /^#+\s*(.+)$/m.exec(c.body)?.[1];
    out.push({
      id: `c-${r.number}-${c.createdAt}`, source: 'comment', title: plain(heading ?? `Hand-off on #${r.number}`, 90),
      url: c.url ?? r.url, at: c.createdAt ?? r.updatedAt, state: handoffState(c.body), summary: handoffSummary(c.body.replace(/^#+.*$/m, '')),
      issue: r.number, hosts: issues.get(r.number)?.hosts ?? ['any'],
    });
  }
  return out;
}

export function fileHandoff(name: string, text: string, repo: string, slugToIssue: Map<string, Issue>, at: string | null): Handoff {
  const { date, slug } = handoffName(name);
  const ref = /issue\W*#(\d+)/i.exec(text);
  const iss = ref ? [...slugToIssue.values()].find((i) => i.number === Number(ref[1])) ?? null : slugToIssue.get(slug) ?? null;
  const heading = /^#+\s*(.+)$/m.exec(text)?.[1];
  return {
    id: `f-${name}`, source: 'file', title: plain(heading ?? slug.replace(/-/g, ' '), 90), url: blobUrl(repo, `handoffs/${name}`),
    at: at ?? (date ? `${date}T00:00:00Z` : ''), state: handoffState(text), summary: handoffSummary(text.replace(/^#+.*$/m, '')),
    issue: iss?.number ?? (ref ? Number(ref[1]) : null), hosts: iss?.hosts ?? ['any'],
  };
}

/* Grouping ---------------------------------------------------------------------------------------------------------- */

export const QUIET_AFTER_H = 6;
const hoursSince = (iso: string | null, now: number) => (iso ? Math.max(0, (now - Date.parse(iso)) / 3_600_000) : null);
const newest = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;

export function countStates(issues: Issue[]): Record<State, number> {
  const c: Record<State, number> = { open: 0, claimed: 0, blocked: 0, waiting: 0, done: 0 };
  for (const i of issues) c[i.state]++;
  return c;
}

export function groupByState(issues: Issue[]): Record<State, Issue[]> {
  const g: Record<State, Issue[]> = { open: [], claimed: [], blocked: [], waiting: [], done: [] };
  for (const i of issues) g[i.state].push(i);
  for (const s of STATES) g[s].sort((a, b) => b.lastActivity.localeCompare(a.lastActivity) || b.number - a.number);
  return g;
}

/** Per machine: what it holds (claimed), how many open jobs are labelled for it, its last hand-off, and how long since
 *  anything of its moved. An issue with no host label counts for "any". */
export function machines(issues: Issue[], handoffs: Handoff[], now: number): Machine[] {
  return HOSTS.map((host) => {
    const mine = issues.filter((i) => i.hosts.includes(host));
    const lastHandoff = newest(handoffs.filter((h) => h.hosts.includes(host)).map((h) => h.at));
    const lastMoved = newest([...mine.filter((i) => i.state !== 'done').map((i) => i.lastActivity), lastHandoff]);
    const h = hoursSince(lastMoved, now);
    return {
      host, name: HOST_NAME[host],
      claimed: mine.filter((i) => i.state === 'claimed').map((i) => ({ number: i.number, title: i.title, url: i.url })),
      open: mine.filter((i) => i.state === 'open').length, lastHandoff, lastMoved,
      quietHours: h !== null && h >= QUIET_AFTER_H ? Math.floor(h) : null,
    };
  });
}

export interface Filter { agent?: string; host?: string; repo?: string; q?: string }
/** The page's filters, here so the tests hold them: agent, host and repo match a label; every search word must match. */
export function filterIssues(issues: Issue[], f: Filter): Issue[] {
  const words = (f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return issues.filter((i) => (!f.agent || i.agents.includes(f.agent)) && (!f.host || i.hosts.includes(f.host as Host)) && (!f.repo || i.repos.includes(f.repo))
    && words.every((w) => `#${i.number} ${i.title} ${i.labels.join(' ')} ${i.question ?? ''} ${i.lastComment?.text ?? ''}`.toLowerCase().includes(w)));
}

/* The overview ------------------------------------------------------------------------------------------------------ */

export interface Deps { gh?: Gh; repo?: string; now?: () => number }
const ISSUE_FIELDS = 'number,title,body,state,labels,comments,updatedAt,createdAt,url';
interface TreeEntry { name: string; type: string; path: string }

let cache: { at: number; v: Overview } | null = null;
let inflight: Promise<Overview> | null = null;
export const resetCache = () => { cache = null; inflight = null; };
/** The last overview read, or null; for the sky's attention source, which can't wait for gh. */
export const cached = () => cache?.v ?? null;

export async function overview(d: Deps = {}, fresh = false): Promise<Overview> {
  const now = (d.now ?? Date.now)();
  if (!fresh && cache && now - cache.at < CACHE_MS) return cache.v;
  if (!fresh && inflight) return inflight;
  const run = read(d, now).then((v) => { if (v.data !== 'missing') cache = { at: now, v }; return v; }).finally(() => { inflight = null; });
  inflight = run;
  return run;
}

async function read(d: Deps, now: number): Promise<Overview> {
  const gh = d.gh ?? realGh, repo = d.repo ?? REPO;
  const base = { at: new Date(now).toISOString(), repo, repoUrl: `https://github.com/${repo}` };
  const empty = { counts: countStates([]), issues: [], waiting: [], handoffs: [], machines: [], agents: [], feed: [], facets: { agents: [], hosts: [], repos: [] } };
  let raw: RawIssue[];
  try { raw = await ghJson<RawIssue[]>(gh, ['issue', 'list', '--repo', repo, '--state', 'all', '--limit', '200', '--json', ISSUE_FIELDS]); }
  catch (e) { return { data: 'missing', why: `gh could not read the issues: ${(e as Error).message}`, ...base, ...empty, errors: [] }; }
  const errors: string[] = [];
  const dir = async (path: string) => {
    try { return (await ghJson<TreeEntry[]>(gh, ['api', `repos/${repo}/contents/${path}`])).filter((x) => x.type === 'file' && x.name.endsWith('.md')); }
    catch (e) { errors.push(`${path}: ${(e as Error).message}`); return null; }
  };
  const [briefList, handoffList] = await Promise.all([dir('briefs'), dir('handoffs')]);
  const briefs = briefList ? new Set(briefList.map((b) => b.name)) : null;
  const issues = raw.map((r) => parseIssue(r, repo, briefs)).sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const slugToIssue = new Map<string, Issue>();
  for (const i of issues) if (i.brief) slugToIssue.set(i.brief.name.replace(/\.md$/, ''), i);
  // Hand-off files: the newest 30 by name (dated names sort by date), each read raw.
  const files = (handoffList ?? []).filter((f) => f.name !== '_template.md').sort((a, b) => b.name.localeCompare(a.name)).slice(0, 30);
  const fileHandoffs = await Promise.all(files.map(async (f) => {
    const [r, log] = await Promise.all([
      gh(['api', `repos/${repo}/contents/handoffs/${f.name}`, '-H', 'Accept: application/vnd.github.raw']),
      // When it landed: its last commit (the name only has the day).
      gh(['api', `repos/${repo}/commits?path=${encodeURIComponent(`handoffs/${f.name}`)}&per_page=1`, '--jq', '.[0].commit.committer.date']),
    ]);
    const at = log.code === 0 && /^\d{4}-\d{2}-\d{2}T/.test(log.out.trim()) ? log.out.trim() : null;
    if (r.code !== 0) { errors.push(`handoffs/${f.name}: ${ghError(r)}`); return fileHandoff(f.name, '', repo, slugToIssue, at); }
    return fileHandoff(f.name, r.out, repo, slugToIssue, at);
  }));
  const handoffs = [...fileHandoffs, ...commentHandoffs(raw, byNumber)].sort((a, b) => b.at.localeCompare(a.at));
  const uniq = (xs: string[]) => [...new Set(xs)].sort();
  return {
    data: errors.length ? 'partial' : 'live', ...(errors.length ? { why: 'some of the repo could not be read' } : {}), ...base,
    counts: countStates(issues), issues,
    waiting: issues.filter((i) => i.state === 'waiting').sort((a, b) => a.lastActivity.localeCompare(b.lastActivity)),
    handoffs, machines: machines(issues, handoffs, now),
    facets: { agents: uniq(issues.flatMap((i) => i.agents)), hosts: HOSTS.filter((h) => issues.some((i) => i.hosts.includes(h))), repos: uniq(issues.flatMap((i) => i.repos)) },
    errors, agents: [], feed: buildFeed(raw),
  };
}

/* The two changes (page only, after a ChangeConfirm) ---------------------------------------------------------------- */

export interface Done { done: boolean; message: string }
/** Which re-labels the page may ask for. Claimed and blocked jobs belong to the agent holding them. */
export const MOVES: Record<'open' | 'waiting' | 'done', readonly State[]> = { open: ['waiting', 'done'], waiting: ['open', 'done'], done: ['open'] };
export const canMove = (from: State, to: State) => from in MOVES && (MOVES[from as keyof typeof MOVES] as readonly State[]).includes(to);

const isNum = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) < 1e7;
const isState = (s: unknown): s is State => typeof s === 'string' && (STATES as readonly string[]).includes(s);

export async function relabel(d: Deps, b: Record<string, unknown>): Promise<Done> {
  const gh = d.gh ?? realGh, repo = d.repo ?? REPO;
  const { number, from, to } = b;
  if (!isNum(number)) return { done: false, message: 'which issue? (a number)' };
  if (!isState(from) || !isState(to)) return { done: false, message: 'from and to are open, waiting or done' };
  if (!canMove(from, to)) return { done: false, message: `#${number} can't go from ${STATE_LABEL[from]} to ${STATE_LABEL[to]} here` };
  // Check it is still what the page showed.
  let now: RawIssue;
  try { now = await ghJson<RawIssue>(gh, ['issue', 'view', String(number), '--repo', repo, '--json', 'number,title,state,labels,url,createdAt,updatedAt']); }
  catch (e) { return { done: false, message: `could not read #${number}: ${(e as Error).message}` }; }
  const cur = stateOf((now.labels ?? []).map((l) => l.name), (now.state ?? '').toUpperCase() === 'CLOSED');
  if (cur !== from) return { done: false, message: `#${number} is ${STATE_LABEL[cur]} now, not ${STATE_LABEL[from]}; reload and look again` };
  const remove = (['open', 'claimed', 'blocked', 'waiting-on-owner', 'done'] as const).filter((l) => l !== STATE_LABEL[to] && (now.labels ?? []).some((x) => x.name === l));
  const args = ['issue', 'edit', String(number), '--repo', repo, '--add-label', STATE_LABEL[to]];
  if (remove.length) args.push('--remove-label', remove.join(','));
  const e = await gh(args);
  if (e.code !== 0) return { done: false, message: `gh refused the labels: ${ghError(e)}` };
  if (to === 'done' && (now.state ?? '').toUpperCase() !== 'CLOSED') {
    const c = await gh(['issue', 'close', String(number), '--repo', repo, '--reason', 'completed']);
    if (c.code !== 0) return { done: false, message: `labelled done, but closing failed: ${ghError(c)}` };
  }
  if (from === 'done' && (now.state ?? '').toUpperCase() === 'CLOSED') {
    const c = await gh(['issue', 'reopen', String(number), '--repo', repo]);
    if (c.code !== 0) return { done: false, message: `labelled open, but reopening failed: ${ghError(c)}` };
  }
  resetCache();
  return { done: true, message: `#${number} is ${STATE_LABEL[to]}${to === 'done' ? ' and closed' : from === 'done' ? ' and open again' : ''}.` };
}

/** baton holds no personal data (its README): a comment from starfield is refused if it carries a home path, an email
 *  address, a loopback or tailnet address, or anything token-shaped. */
export function privacyProblem(text: string): string | null {
  if (/(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)/.test(text)) return 'a home folder path';
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) return 'an email address';
  if (/\b(?:127\.\d+\.\d+\.\d+|localhost)(?::\d+)?/i.test(text) || /\.ts\.net\b/i.test(text) || /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+\b/.test(text)) return 'a private network address';
  if (/\b(?:gh[pousr]_|github_pat_|sk-|xox[bp]-)[A-Za-z0-9_-]{8,}/.test(text)) return 'something that looks like a key or token';
  return null;
}

export const COMMENT_MAX = 4000;
export async function comment(d: Deps, b: Record<string, unknown>): Promise<Done> {
  const gh = d.gh ?? realGh, repo = d.repo ?? REPO;
  const { number } = b;
  const text = typeof b.body === 'string' ? b.body.trim() : '';
  if (!isNum(number)) return { done: false, message: 'which issue? (a number)' };
  if (!text) return { done: false, message: 'the comment is empty' };
  if (text.length > COMMENT_MAX) return { done: false, message: `keep it under ${COMMENT_MAX} characters` };
  const p = privacyProblem(text);
  if (p) return { done: false, message: `baton holds no personal data, and this has ${p}. Say it another way.` };
  const r = await gh(['issue', 'comment', String(number), '--repo', repo, '--body-file', '-'], text);
  if (r.code !== 0) return { done: false, message: `gh refused the comment: ${ghError(r)}` };
  resetCache();
  return { done: true, message: `Comment added to #${number}.` };
}

/* The sky's attention source ---------------------------------------------------------------------------------------- */

/** Issues waiting on the owner, from the last read (never waits on gh); a stale or empty cache starts a read in the
 *  background so the next look has them. Off under tests. */
export function waitingForSky(now = Date.now(), refresh = ENV.NODE_ENV !== 'test') {
  const v = cached();
  if (refresh && (!cache || now - cache.at > CACHE_MS)) void overview().catch(() => undefined);
  return v?.waiting ?? [];
}

/** Hand-offs with State: done from the last day, for the sky (from the last read; never waits on gh). */
export function doneForSky(now = Date.now(), refresh = ENV.NODE_ENV !== 'test') {
  const v = cached();
  if (refresh && (!cache || now - cache.at > CACHE_MS)) void overview().catch(() => undefined);
  return (v?.handoffs ?? []).filter((h) => h.state === 'done' && h.at && now - Date.parse(h.at) < 86_400_000);
}
