// The feature timeline (dev build only, #/command/timeline): what landed and when, across the owner's repos.
// Two sources, read at request time:
//   1. How we got here's timeline.csv (another agent keeps it: date, time, area, title, one_line, parcel_slug, repo,
//      commit, status). Its rows win.
//   2. git: the merge commits (one Tools/slice.sh merge = one feature) in each repo below, or its first-parent commits
//      when a repo has no merges yet. They fill the gaps the csv has not reached.
// Privacy: only the fields in Feature leave here. A repo is its folder's short name, never a path; git is never asked
// for authors or emails; any email, home path or absolute path in a title or line is cut out before it is returned.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { AREAS, STATUSES, type Area, type Feature, type Status, type Timeline } from './types';

export const csvPath = (home = homedir()) => join(home, 'singularity', 'viviv', 'personal', 'parcels', 'how-we-got-here', 'timeline.csv');
/** The repos git fills from. Each one's short name is the folder name. */
export const repoPaths = (home = homedir()) => [
  join(home, 'singularity', 'viviv', 'open-source', 'ozo'),
  join(home, 'singularity', 'viviv', 'open-source', 'deploy-pipeline'),
  join(home, 'singularity', 'quasar', 'maia-ui'),
  join(home, 'singularity', 'quasar', 'umbra'),
  join(home, 'singularity', 'viviv', 'personal', 'viviv-docs'),
  join(home, 'singularity', 'viviv', 'open-source', 'site'),
  join(home, 'singularity', 'viviv', 'personal', 'design-pass'),
];

/* Scrubbing ---------------------------------------------------------------------------------------------------- */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// ~/..., /Volumes/x/..., and any other absolute path of two or more parts: kept as the last part.
const PATH = /(?:~|\/(?:Users|home|Volumes|private|tmp|var|opt))(?:\/[^\s"'`()<>,;:]+)+/g;
const ABS = /(?<![\w.])\/(?:[\w.-]+\/)+([\w.-]+)/g;
const AUTHOR = /\b(?:co-authored-by|signed-off-by|authored-by|author)\s*:.*$/gim;

/** Cuts emails, author trailers and paths (a path keeps its last part) out of one piece of text. */
export function scrub(text: string): string {
  return text
    .replace(AUTHOR, '')
    .replace(EMAIL, '')
    .replace(PATH, (m) => basename(m))
    .replace(ABS, (_m, last: string) => last)
    .replace(/<\s*>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
/** A repo's short name: the last part of whatever was given, letters, digits, dot, dash and underscore only. */
export const shortRepo = (repo: string) => basename(repo.trim().split(/\s+/)[0]?.replace(/\/+$/, '') ?? '').replace(/[^\w.-]/g, '').slice(0, 48);
/** A subject made comparable: no merge prefix, no conventional-commit label, lower case, single spaces. */
export const normSubject = (s: string) => s.replace(/^Merge (?:branch '?)?(?:feature\/)?[\w.-]+'?:\s*/, '')
  .replace(/^(feat|fix|chore|docs|refactor)(\([^)]*\))?:\s*/i, '').toLowerCase().replace(/[^\w ]+/g, ' ').replace(/\s+/g, ' ').trim();
const shortCommit = (c: string) => (/^[0-9a-f]{4,40}$/i.test(c.trim()) ? c.trim().toLowerCase().slice(0, 10) : '');
const safeSlug = (s: string) => (/^[a-z0-9][a-z0-9-]{0,80}$/i.test(s.trim()) ? s.trim().toLowerCase() : '');
const clip = (s: string, n: number) => {
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1), sp = cut.lastIndexOf(' ');
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.]+$/, '') + '…';
};

/* The csv ------------------------------------------------------------------------------------------------------ */

/** RFC 4180-ish: quoted fields, doubled quotes, commas and newlines inside quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const asArea = (a: string): Area | null => (AREAS as readonly string[]).includes(a.trim().toLowerCase()) ? (a.trim().toLowerCase() as Area) : null;
const asStatus = (s: string): Status => {
  const t = s.trim().toLowerCase();
  return (STATUSES.find((x) => x.toLowerCase() === t) ?? (t.includes('wait') ? 'waiting on you' : t.includes('live') ? 'not checked in Live' : t.includes('progress') ? 'in progress' : 'landed'));
};
/** Local time from YYYY-MM-DD and HH:MM (or HH:MM:SS); NaN when the date is not one. A row with no time is placed at
 *  `now` when it is today's (it is happening now), else at the end of its day. */
const localTs = (date: string, time: string, now = Date.now()) => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!d) return NaN;
  const t = /^(\d{1,2}):(\d{2})/.exec(time.trim());
  if (t) return new Date(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]).getTime();
  const end = new Date(+d[1], +d[2] - 1, +d[3], 23, 59).getTime();
  return dayOf(now) === date.trim() ? now : end;
};
const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeOf = (ts: number) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** The csv's rows as features. Unknown columns (an author, a path) are never read; a row without a date or title is skipped. */
export function csvFeatures(text: string, now = Date.now()): Feature[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => head.indexOf(name);
  const at = (r: string[], name: string) => { const i = col(name); return i >= 0 ? (r[i] ?? '') : ''; };
  const out: Feature[] = [];
  rows.slice(1).forEach((r, n) => {
    const date = at(r, 'date').trim(), time = at(r, 'time').trim();
    const ts = localTs(date, time, now);
    const title = clip(scrub(at(r, 'title')), 120);
    if (!Number.isFinite(ts) || !title) return;
    const repo = shortRepo(at(r, 'repo'));
    const commit = shortCommit(at(r, 'commit'));
    // The csv's commit column may hold the commit's subject instead of a hash: kept only to match a git row.
    const ref = commit ? '' : normSubject(at(r, 'commit'));
    out.push({
      id: `csv-${date}T${time.replace(':', '')}-${normSubject(title).replace(/ /g, '-').slice(0, 40)}`,
      date, time: timeOf(ts), ts,
      area: asArea(at(r, 'area')) ?? guessArea(`${title} ${at(r, 'one_line')}`, repo),
      title, line: clip(scrub(at(r, 'one_line')), 320),
      slug: safeSlug(at(r, 'parcel_slug')), repo, commit,
      status: asStatus(at(r, 'status')), lines: 0, source: 'csv',
      ...(ref ? { _ref: ref } : {}),
    } as Feature);
  });
  return out;
}

/* git ---------------------------------------------------------------------------------------------------------- */

const REPO_AREA: Record<string, Area> = { 'maia-ui': 'library', umbra: 'privacy', 'viviv-docs': 'docs', site: 'brand', 'design-pass': 'brand' };
/** An area for a git row: by repo, else by the words in its subject. */
export function guessArea(text: string, repo: string): Area {
  if (REPO_AREA[repo]) return REPO_AREA[repo];
  const t = text.toLowerCase().replace(/^merge (?:branch '?)?(?:feature\/)?[\w.-]+'?:?\s*/, '');
  // A leading label ("ozo: …", "Docs: …") says it best.
  const label = /^([a-z][\w -]{1,20}):\s/.exec(t)?.[1];
  if (label && /^(ozo|holo|ozo synths)$/.test(label)) return /\b(broadcast|station)\b/.test(t) ? 'station' : 'ozo';
  if (label && /^docs?$/.test(label)) return 'docs';
  if (/\b(broadcast|station|stream|ffmpeg|youtube)\b/.test(t)) return 'station';
  if (/\b(privacy|umbra|pen name|redact)\b/.test(t)) return 'privacy';
  if (/\b(brand|logo|wordmark|badge design|icon)\b/.test(t)) return 'brand';
  if (/\b(docs?|parcel|claude\.md|agents\.md|readme)\b/.test(t)) return 'docs';
  if (/\b(maia-ui|component library)\b/.test(t)) return 'library';
  if (/\b(ozo|holo|command center|mixer|library page)\b/.test(t)) return 'ozo';
  return 'music';
}

export interface GitEntry { hash: string; iso: string; subject: string; lines: number; merge: boolean }

/** `git log` output in the format below (record \x1e, field \x1f, then a --shortstat line) as entries. */
export function parseGitLog(out: string, merge: boolean): GitEntry[] {
  return out.split('\x1e').map((rec) => rec.trim()).filter(Boolean).map((rec) => {
    const [head, ...rest] = rec.split('\n');
    const [hash = '', iso = '', subject = ''] = head.split('\x1f');
    const stat = rest.join(' ');
    const ins = Number(/(\d+) insertions?/.exec(stat)?.[1] ?? 0), del = Number(/(\d+) deletions?/.exec(stat)?.[1] ?? 0);
    return { hash, iso, subject, lines: ins + del, merge };
  }).filter((e) => /^[0-9a-f]{7,40}$/.test(e.hash) && e.iso);
}

/** Splits a subject into slug, title and line. "Merge feature/x: Holo: what it does; more" → x, "Holo: what it does", the rest. */
export function splitSubject(subject: string): { slug: string; title: string; line: string } {
  let s = subject.trim(), slug = '';
  const m = /^Merge (?:branch '?)?(?:feature\/)?([\w.-]+?)(?:-\d{6})?'?(?::\s*|\s+into\s+\S+\s*|$)/.exec(s);
  if (m && /^Merge /.test(s)) { slug = m[1]; s = s.slice(m[0].length).trim() || m[1].replace(/-/g, ' '); }
  s = s.replace(/^(feat|fix|chore|docs|refactor)(\([^)]*\))?:\s*/, '');
  // The title: up to the first sentence or clause break after 24 characters, else the whole subject clipped.
  const brk = /[.;]\s|,\s(?=[a-z])|\s—\s|:\s(?=[A-Z0-9"])/g;
  let cut = -1, b: RegExpExecArray | null;
  while ((b = brk.exec(s))) { if (b.index >= 24) { cut = b.index; break; } }
  const title = cut > 0 && cut <= 110 ? s.slice(0, cut) : clip(s, 96);
  return { slug, title: scrub(title), line: scrub(clip(s, 320)) };
}

const FORMAT = '--format=%x1e%H%x1f%aI%x1f%s';
function git(cwd: string, args: string[]): string {
  try {
    const r = Bun.spawnSync(['git', '-C', cwd, ...args], { stdout: 'pipe', stderr: 'ignore', env: { ...process.env, GIT_PAGER: 'cat', LC_ALL: 'C' } });
    return r.exitCode === 0 ? r.stdout.toString() : '';
  } catch { return ''; }
}

const cache = new Map<string, { head: string; entries: GitEntry[] }>();
/** One repo's features from git: its merges (see readEntries), cached on its HEAD. */
export function gitEntries(path: string, limit = 400): GitEntry[] {
  if (!existsSync(join(path, '.git'))) return [];
  const head = git(path, ['rev-parse', 'HEAD']).trim();
  const hit = cache.get(path);
  if (hit && head && hit.head === head) return hit.entries;
  const entries = readEntries(path, limit);
  if (head) cache.set(path, { head, entries });
  return entries;
}
const MERGE_REPO = 10;
function readEntries(path: string, limit: number): GitEntry[] {
  const merges = parseGitLog(git(path, ['log', '--merges', '--first-parent', '--diff-merges=first-parent', '--shortstat', `-n${limit}`, FORMAT]), true);
  // A repo that lands features as merges (a slice script): one merge = one feature. One with only a
  // few merges so far: every commit on its first-parent line is one (a merge then stands for its whole branch).
  if (merges.length >= MERGE_REPO) return merges;
  return parseGitLog(git(path, ['log', '--first-parent', '--diff-merges=first-parent', '--shortstat', `-n${limit}`, FORMAT]), false);
}

export function gitFeatures(repo: string, entries: GitEntry[]): Feature[] {
  return entries.map((e) => {
    const ts = Date.parse(e.iso);
    const { slug, title, line } = splitSubject(e.subject);
    return {
      id: `git-${repo}-${e.hash.slice(0, 10)}`, date: dayOf(ts), time: timeOf(ts), ts,
      area: guessArea(e.subject, repo), title, line, slug: '', repo, commit: e.hash.slice(0, 10),
      status: 'landed' as Status, lines: e.lines, source: 'git' as const,
      // The branch slug is kept only to match a csv row; a Parcel link comes from the csv alone.
      ...(slug ? { _branch: slug } : {}), _ref: normSubject(e.subject),
    };
  }).filter((f) => Number.isFinite(f.ts) && f.title);
}

/* Merge -------------------------------------------------------------------------------------------------------- */

const samePrefix = (a: string, b: string) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

/** csv rows win; a git row is dropped when a csv row has its commit, or its branch slug as the Parcel slug. A csv row
 *  with a matching git row takes its lines changed. Sorted by time; only Feature's fields are kept. */
type Raw = Feature & { _branch?: string; _ref?: string };
/** Same subject: equal, or one starts with the other (at least 16 characters). */
const sameRef = (a?: string, b?: string) => !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 16 && (a.startsWith(b) || b.startsWith(a))));
export function mergeFeatures(csv: Feature[], fromGit: Raw[]): Feature[] {
  const out: Raw[] = csv.map((c) => ({ ...c }));
  const used = new Set<Raw>();
  const match = (c: Raw, g: Raw) => c.source === 'csv' && (samePrefix(c.commit, g.commit) || (!!g._branch && c.slug === g._branch.toLowerCase())
    || ((!c.repo || c.repo === g.repo) && sameRef(c._ref, g._ref)));
  // A landed csv row that names no commit at all: the same repo within two minutes is the same feature. (Not one in
  // progress: it has no commit yet, so a merge landing beside it is another feature.)
  const near = (c: Raw, g: Raw) => c.source === 'csv' && c.status === 'landed' && !used.has(c) && !c.commit && !c._ref && c.repo === g.repo && Math.abs(c.ts - g.ts) <= 120_000;
  for (const g of fromGit) {
    const hit = out.find((c) => match(c, g)) ?? out.find((c) => near(c, g));
    if (hit) used.add(hit);
    if (hit) { if (!hit.lines) hit.lines = g.lines; if (!hit.repo) hit.repo = g.repo; if (!hit.commit) hit.commit = g.commit; continue; }
    out.push(g);
  }
  const KEYS: (keyof Feature)[] = ['id', 'date', 'time', 'ts', 'area', 'title', 'line', 'slug', 'repo', 'commit', 'status', 'lines', 'source'];
  return out.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))
    .map((f) => Object.fromEntries(KEYS.map((k) => [k, f[k]])) as unknown as Feature);
}

export function timeline(opts: { csv?: string; repos?: string[] } = {}): Timeline {
  const file = opts.csv ?? csvPath();
  const hasCsv = existsSync(file);
  let csv: Feature[] = [];
  if (hasCsv) { try { csv = csvFeatures(readFileSync(file, 'utf8')); } catch { csv = []; } }
  const repos: string[] = [];
  const fromGit: Feature[] = [];
  for (const p of opts.repos ?? repoPaths()) {
    const name = shortRepo(p);
    const entries = gitEntries(p);
    if (!entries.length) continue;
    repos.push(name);
    fromGit.push(...gitFeatures(name, entries));
  }
  return { features: mergeFeatures(csv, fromGit), repos, csv: hasCsv, read: Date.now() };
}
