// baton's status lines (context/reporting.md in the baton repo): every agent that holds a job posts, in the job's issue,
//   status: <working|waiting|blocked|done> · <step n/m> · <what it's doing, under 80 characters> · <kind>(<model>) · <host label>
// at the claim, at each change of state and at least every 30 minutes; a coordinator posts one `sub:` line per
// sub-session it waits on. Machines on the owner's tailnet may also send the same line to POST /api/baton/heartbeat,
// which this file keeps in memory (the latest per issue, never written anywhere, never sent to GitHub). starfield's
// Agents view merges both: one row per claimed job, newest line wins, stale after 2 hours of no status.
// Pure apart from the in-memory heartbeat store, so the page imports the parser and the row builder too.

export const STATUS_STATES = ['working', 'waiting', 'blocked', 'done'] as const;
export type StatusState = typeof STATUS_STATES[number];
export const STALE_AFTER_MS = 2 * 3_600_000;
export const HEARTBEAT_MAX_BYTES = 300;

export interface StatusLine {
  state: StatusState; step: number | null; steps: number | null; line: string;
  kind: string; model: string; host: string; sub: boolean;
  at: string; source: 'comment' | 'heartbeat';
}

const SEP = String.raw`\s*[·|•]\s*`;
const STATUS_RE = new RegExp(String.raw`^\s*(sub:\s*)?status:\s*(working|waiting|blocked|done)${SEP}(?:step\s*)?(\d{1,3})\s*/\s*(\d{1,3})${SEP}(.+?)${SEP}([a-z][a-z0-9-]{0,20})\s*\(([^)]{0,60})\)${SEP}(host:[a-z][a-z0-9-]{0,20})\s*$`, 'i');

/** One status line, or null. `at` and `source` are filled in by the caller. */
export function parseStatus(text: string, at = '', source: StatusLine['source'] = 'comment'): StatusLine | null {
  const m = STATUS_RE.exec(text.replace(/[`*_]/g, '').trim());
  if (!m) return null;
  const step = Number(m[3]), steps = Number(m[4]);
  const line = m[5]!.trim();
  return {
    state: m[2]!.toLowerCase() as StatusState, step: Number.isFinite(step) ? step : null, steps: Number.isFinite(steps) && steps > 0 ? steps : null,
    line: line.length > 120 ? `${line.slice(0, 119)}…` : line, kind: m[6]!.toLowerCase(), model: m[7]!.trim(), host: m[8]!.toLowerCase(), sub: Boolean(m[1]), at, source,
  };
}

/** Every status line in a comment (a comment may carry a main line and several `sub:` lines). */
export function statusLines(body: string, at: string): StatusLine[] {
  return body.split('\n').map((l) => parseStatus(l, at)).filter((x): x is StatusLine => x !== null);
}

/* The live heartbeat store (in memory only) -------------------------------------------------------------------------- */

interface Beat { main: StatusLine | null; subs: Map<string, StatusLine> }
const beats = new Map<number, Beat>();
const MAX_ISSUES = 200, MAX_SUBS = 12;
export const subKey = (s: Pick<StatusLine, 'kind' | 'model'>) => `${s.kind}(${s.model})`;

export function rememberBeat(issue: number, s: StatusLine) {
  let b = beats.get(issue);
  if (!b) {
    if (beats.size >= MAX_ISSUES) beats.delete(beats.keys().next().value!);
    b = { main: null, subs: new Map() }; beats.set(issue, b);
  }
  if (!s.sub) { b.main = s; return; }
  b.subs.delete(subKey(s));
  if (b.subs.size >= MAX_SUBS) b.subs.delete(b.subs.keys().next().value!);
  b.subs.set(subKey(s), s);
}
export const beatsFor = (issue: number) => beats.get(issue) ?? null;
export const clearBeats = () => beats.clear();

/** A small per-sender limit: `per` lines per `windowMs`. */
export function rateLimiter(per = 12, windowMs = 60_000) {
  const seen = new Map<string, number[]>();
  return (sender: string, now = Date.now()) => {
    const xs = (seen.get(sender) ?? []).filter((t) => now - t < windowMs);
    if (xs.length >= per) { seen.set(sender, xs); return false; }
    xs.push(now); seen.set(sender, xs);
    if (seen.size > 500) seen.delete(seen.keys().next().value!);
    return true;
  };
}

/* The Agents view ---------------------------------------------------------------------------------------------------- */

export interface AgentIssue { number: number; title: string; url: string; state: string; hosts: string[]; agents: string[]; lastActivity: string; statuses: StatusLine[] }
export interface AgentSub { kind: string; model: string; state: StatusState; step: number | null; steps: number | null; line: string; host: string; at: string; ageMin: number; stale: boolean; source: StatusLine['source'] }
export interface AgentRow {
  number: number; title: string; url: string; issueState: string;
  status: StatusState | null; kind: string; model: string | null; host: string; step: number | null; steps: number | null; line: string | null;
  at: string; ageMin: number; stale: boolean; source: StatusLine['source'] | 'claim'; subs: AgentSub[];
}

const newer = (a: StatusLine | null | undefined, b: StatusLine | null | undefined) => (!a ? b ?? null : !b ? a : (b.at > a.at ? b : a));
const minutes = (now: number, iso: string) => Math.max(0, Math.round((now - (Date.parse(iso) || now)) / 60_000));

/** One row per claimed job, plus any blocked or waiting job that has a status line: the newest main line from the
 *  comments or a heartbeat, its age, stale after 2 h (a claim with no status ages from the last activity), and the
 *  newest line per sub-session that is no older than the coordinator's own latest line. */
export function agentRows(issues: AgentIssue[], now: number, beat: (n: number) => Beat | null = beatsFor): AgentRow[] {
  const rows: AgentRow[] = [];
  for (const i of issues) {
    const b = beat(i.number);
    const fromComments = i.statuses.filter((s) => !s.sub).at(-1) ?? null;
    const main = newer(fromComments, b?.main);
    if (i.state !== 'claimed' && !(main && (i.state === 'blocked' || i.state === 'waiting'))) continue;
    const subMap = new Map<string, StatusLine>();
    for (const s of i.statuses.filter((x) => x.sub)) subMap.set(subKey(s), newer(subMap.get(subKey(s)), s)!);
    for (const s of b?.subs.values() ?? []) subMap.set(subKey(s), newer(subMap.get(subKey(s)), s)!);
    const floor = main?.at ?? '';
    // Sub-sessions from the coordinator's current round: none older than 2 h before its own latest line.
    const subs = [...subMap.values()].filter((s) => !floor || Date.parse(s.at) >= Date.parse(floor) - STALE_AFTER_MS)
      .sort((a, c) => c.at.localeCompare(a.at))
      .map((s) => ({ kind: s.kind, model: s.model, state: s.state, step: s.step, steps: s.steps, line: s.line, host: s.host, at: s.at, ageMin: minutes(now, s.at), stale: s.state !== 'done' && now - Date.parse(s.at) > STALE_AFTER_MS, source: s.source }));
    const at = main?.at ?? i.lastActivity;
    rows.push({
      number: i.number, title: i.title, url: i.url, issueState: i.state,
      status: main?.state ?? null, kind: main?.kind ?? (i.agents[0] ?? 'agent'), model: main?.model ?? null,
      host: main?.host ?? `host:${i.hosts[0] ?? 'any'}`, step: main?.step ?? null, steps: main?.steps ?? null, line: main?.line ?? null,
      at, ageMin: minutes(now, at), stale: main?.state !== 'done' && now - (Date.parse(at) || now) > STALE_AFTER_MS,
      source: main?.source ?? 'claim', subs,
    });
  }
  return rows.sort((a, c) => Number(a.stale) - Number(c.stale) || c.at.localeCompare(a.at));
}
