// The Agent Feed's reading of baton comments (context/reporting.md): every message carries a signature line
//   from: <code name> · <agent kind>(<model>) · <host label> · <job> · <role>
// plus `joined: <code name> · ...` when an agent claims its first job and `left: <code name> · <done|blocked|handed off|stopped>`
// when it stops. A code name with no message and no `left:` line for 2 hours is `gone`. A message with no from: line is
// `unverified`. The GitHub login that posted a comment is never kept (every agent posts through the owner's own login), and
// nothing here names a person or a machine. Pure: the page imports it too, so presence ages with the page's clock.
import { parseStatus, STALE_AFTER_MS, type StatusState } from './status';

export type FeedType = 'status' | 'comment' | 'handoff' | 'joined' | 'left';
export interface FeedMsg {
  at: string; job: number; jobTitle: string; type: FeedType;
  /** The code name from the from: line (or the joined:/left: line); null = unverified. */
  who: string | null; kind: string | null; model: string | null; host: string | null; role: string | null;
  /** Status state for a status line. */
  state: StatusState | null;
  /** What was said, with the signature lines removed, one short block. */
  text: string;
}
export type Presence = 'working' | 'waiting' | 'blocked' | 'done' | 'left' | 'gone';
export interface Roster { name: string; kind: string | null; model: string | null; host: string | null; presence: Presence; lastAt: string; jobs: number[] }

const SEP = String.raw`\s*[·|•]\s*`;
const NAME = String.raw`([a-z][a-z0-9-]{1,23})`;
const FROM_RE = new RegExp(String.raw`^\s*from:\s*${NAME}${SEP}([a-z][a-z0-9-]{0,20})\s*(?:\(([^)]{0,60})\))?${SEP}(host:[a-z][a-z0-9-]{0,20})(?:${SEP}([^·|•\n]{1,60}))?(?:${SEP}(coordinator|worker|reviewer))?\s*$`, 'i');
const JOINED_RE = new RegExp(String.raw`^\s*joined:\s*${NAME}(?:${SEP}([a-z][a-z0-9-]{0,20})\s*(?:\(([^)]{0,60})\))?)?(?:${SEP}(host:[a-z][a-z0-9-]{0,20}))?\s*$`, 'i');
const LEFT_RE = new RegExp(String.raw`^\s*left:\s*${NAME}(?:${SEP}(done|blocked|handed off|stopped))?\s*$`, 'i');
const clean = (l: string) => l.replace(/[`*_]/g, '').trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The messages one comment holds: its text (one message), plus a joined or left line each when it has them. */
export function messagesOf(body: string, at: string, job: number, jobTitle: string): FeedMsg[] {
  const lines = body.split('\n');
  let sig: RegExpExecArray | null = null, joined: RegExpExecArray | null = null, left: RegExpExecArray | null = null, status: ReturnType<typeof parseStatus> = null;
  const rest: string[] = [];
  for (const raw of lines) {
    const l = clean(raw);
    let m: RegExpExecArray | null;
    if ((m = FROM_RE.exec(l))) { sig = m; continue; }
    if ((m = JOINED_RE.exec(l))) { joined = m; continue; }
    if ((m = LEFT_RE.exec(l))) { left = m; continue; }
    const s = parseStatus(l, at);
    if (s && !s.sub && !status) { status = s; continue; }
    rest.push(raw);
  }
  const who = sig?.[1]?.toLowerCase() ?? joined?.[1]?.toLowerCase() ?? left?.[1]?.toLowerCase() ?? null;
  const kind = sig?.[2]?.toLowerCase() ?? joined?.[2]?.toLowerCase() ?? status?.kind ?? null;
  const model = sig?.[3] ?? joined?.[3] ?? status?.model ?? null;
  const host = sig?.[4]?.toLowerCase() ?? joined?.[4]?.toLowerCase() ?? status?.host ?? null;
  const role = sig?.[6]?.toLowerCase() ?? null;
  // A signature is what makes a message verified: a bare joined: or left: line counts as unverified too.
  const who2 = sig ? who : null;
  const base = { at, job, jobTitle, kind: sig ? kind : null, model: sig ? model : null, host: sig ? host : null, role };
  const out: FeedMsg[] = [];
  const text = rest.join('\n').replace(/[*`]/g, '').replace(/\s+/g, ' ').replace(/^#+\s*/, '').trim();
  const handoff = /hand-?off/i.test(text) && /state\s*:/i.test(rest.join('\n'));
  if (joined) out.push({ ...base, who: sig ? who : joined[1]!.toLowerCase(), kind: kind, model: model, host: host, type: 'joined', state: null, text: '' });
  if (status) out.push({ ...base, who: who2, type: 'status', state: status.state, text: clip(status.line + (status.step ? ` (${status.step}/${status.steps ?? '?'})` : ''), 200) });
  if (text) out.push({ ...base, who: who2, type: handoff ? 'handoff' : 'comment', state: null, text: clip(text, 600) });
  if (left) out.push({ ...base, who: sig ? who : left[1]!.toLowerCase(), type: 'left', state: null, text: (left[2] ?? 'stopped').toLowerCase() });
  if (!out.length && sig) out.push({ ...base, who: who2, type: 'comment', state: null, text: '' });
  return out;
}

export interface RawFeedIssue { number: number; title: string; comments?: { body?: string; createdAt?: string }[] }
/** Every message in the issues' comments, oldest first, the newest `limit` kept. */
export function buildFeed(raw: RawFeedIssue[], limit = 400): FeedMsg[] {
  const all = raw.flatMap((r) => (r.comments ?? []).filter((c) => c.body).flatMap((c) => messagesOf(c.body!, c.createdAt ?? '', r.number, r.title)));
  return all.filter((m) => m.at).sort((a, b) => a.at.localeCompare(b.at)).slice(-limit);
}

/** Presence per code name: left (its last line is left:), else gone (2 h of silence), else its last status, else working. */
export function roster(feed: FeedMsg[], now: number): Roster[] {
  const by = new Map<string, FeedMsg[]>();
  for (const m of feed) if (m.who) by.set(m.who, [...(by.get(m.who) ?? []), m]);
  const out: Roster[] = [];
  for (const [name, ms] of by) {
    const last = ms.at(-1)!;
    const sigd = [...ms].reverse().find((m) => m.kind) ?? last;
    const lastStatus = [...ms].reverse().find((m) => m.type === 'status');
    const presence: Presence = last.type === 'left' ? 'left'
      : now - (Date.parse(last.at) || now) > STALE_AFTER_MS && lastStatus?.state !== 'done' ? 'gone'
      : lastStatus?.state ?? 'working';
    out.push({ name, kind: sigd.kind, model: sigd.model, host: sigd.host, presence, lastAt: last.at, jobs: [...new Set(ms.map((m) => m.job))] });
  }
  const rank: Record<Presence, number> = { blocked: 0, waiting: 1, working: 2, done: 3, left: 4, gone: 5 };
  return out.sort((a, b) => rank[a.presence] - rank[b.presence] || b.lastAt.localeCompare(a.lastAt));
}
