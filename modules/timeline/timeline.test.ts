import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { csvFeatures, gitEntries, gitFeatures, guessArea, mergeFeatures, parseCsv, parseGitLog, scrub, shortRepo, splitSubject, timeline } from './index';

const HEAD = 'date,time,area,title,one_line,parcel_slug,repo,commit,status';

test('parseCsv handles quotes, doubled quotes, commas and newlines inside quotes, CRLF', () => {
  const rows = parseCsv('a,b,c\r\n"x, y","say ""hi""","two\nlines"\n\n1,2,3');
  expect(rows).toEqual([['a', 'b', 'c'], ['x, y', 'say "hi"', 'two\nlines'], ['1', '2', '3']]);
});

test('scrub cuts emails, author trailers and paths (keeping the last part)', () => {
  expect(scrub('Ping someone@example.com about it')).toBe('Ping about it');
  expect(scrub('Fix it\nCo-Authored-By: Someone <x@example.com>')).toBe('Fix it');
  expect(scrub('see /Users' + '/someone/singularity/viviv/notes.md now')).toBe('see notes.md now');
  expect(scrub('in ~/viviv/project-repo/Tools')).toBe('in Tools');
  expect(scrub('the file /opt/thing/deep/x.ts and 3/4 time')).toBe('the file x.ts and 3/4 time');
  expect(scrub('Holo: original looks')).toBe('Holo: original looks');
});

test('shortRepo keeps the folder name only', () => {
  expect(shortRepo('/Users' + '/someone/singularity/quasar/maia-ui/')).toBe('maia-ui');
  expect(shortRepo('~/viviv/project-repo')).toBe('project-repo');
  expect(shortRepo('umbra')).toBe('umbra');
});

test('csv rows: known columns only, paths and emails stripped, statuses and areas normalised', () => {
  const csv = `${HEAD},author,email\n` +
    `2026-12-06,07:39,privacy,"Privacy audits, dev only",Reads ${'/Users'}/someone/.cache/umbra/audits for me@example.com,privacy-audits,${'/Users'}/someone/viviv/project-repo,ABCDEF1234567,Waiting on you,Someone Name,someone@example.com\n` +
    `2026-12-06,08:10,nonsense,Holo badge,ecto blue,,maia-ui,zzz,not checked in live,,\n` +
    `not a date,09:00,ozo,skipped,,,,,landed,,\n`;
  const f = csvFeatures(csv);
  expect(f.length).toBe(2);
  expect(f[0]).toMatchObject({ date: '2026-12-06', time: '07:39', area: 'privacy', title: 'Privacy audits, dev only', slug: 'privacy-audits', repo: 'project-repo', commit: 'abcdef1234', status: 'waiting on you', source: 'csv' });
  expect(f[0].line).toBe('Reads audits for');
  expect(f[1]).toMatchObject({ area: 'library', commit: '', status: 'not checked in Live' });
  const s = JSON.stringify(f);
  expect(s).not.toContain('Someone');
  expect(s).not.toContain('@');
  expect(s).not.toContain('/Users');
  expect(Object.keys(f[0]).sort()).toEqual(['area', 'commit', 'date', 'id', 'line', 'lines', 'repo', 'slug', 'source', 'status', 'time', 'title', 'ts']);
});

test('git log output parses with lines changed; subjects split into slug, title and line', () => {
  const out = '\x1e' + 'a'.repeat(40) + '\x1f2026-12-06T07:53:15-05:00\x1fMerge feature/holo-ours-badge: Holo: original looks carry the wordmark; one badge\n\n 3 files changed, 15 insertions(+), 5 deletions(-)\n' +
    '\x1e' + 'b'.repeat(40) + '\x1f2026-12-05T10:00:00-05:00\x1ffeat: splash site\n\n 1 file changed, 2 insertions(+)\n';
  const e = parseGitLog(out, true);
  expect(e.map((x) => x.lines)).toEqual([20, 2]);
  expect(splitSubject(e[0].subject)).toEqual({ slug: 'holo-ours-badge', title: 'Holo: original looks carry the wordmark', line: 'Holo: original looks carry the wordmark; one badge' });
  expect(splitSubject('Merge feature/x-y-081500: Did a thing').slug).toBe('x-y');
  expect(splitSubject(e[1].subject).title).toBe('splash site');
  const f = gitFeatures('site', e);
  expect(f[0]).toMatchObject({ repo: 'site', commit: 'aaaaaaaaaa', status: 'landed', area: 'brand', lines: 20, source: 'git' });
});

test('areas from git: by repo, then by a leading label, then by words', () => {
  expect(guessArea('anything', 'umbra')).toBe('privacy');
  expect(guessArea('ozo: maia-ui controls across the app', 'project-repo')).toBe('ozo');
  expect(guessArea('Docs: keep the bundle', 'project-repo')).toBe('docs');
  expect(guessArea('Broadcast: the station to YouTube', 'project-repo')).toBe('station');
  expect(guessArea('Sub 37 short takes', 'project-repo')).toBe('music');
});

test('merge: csv rows win, git fills the gaps, matched by commit or by branch slug; sorted by time', () => {
  const csv = csvFeatures(`${HEAD}\n2026-12-06,08:00,ozo,From the csv,the csv's line,holo-ours-badge,project-repo,,landed\n2026-12-06,09:00,docs,By commit,,,maia-ui,bbbbbbb,in progress\n`);
  const g = [
    ...gitFeatures('project-repo', parseGitLog('\x1e' + 'a'.repeat(40) + '\x1f2026-12-06T07:53:00\x1fMerge feature/holo-ours-badge: Holo: badge\n 1 file changed, 4 insertions(+)\n', true)),
    ...gitFeatures('maia-ui', parseGitLog('\x1e' + 'b'.repeat(40) + '\x1f2026-12-06T08:59:00\x1fBadge outline\n 1 file changed, 9 insertions(+)\n', false)),
    ...gitFeatures('umbra', parseGitLog('\x1e' + 'c'.repeat(40) + '\x1f2026-12-06T06:00:00\x1fUmbra gate\n', false)),
  ];
  const m = mergeFeatures(csv, g);
  expect(m.map((f) => f.title)).toEqual(['Umbra gate', 'From the csv', 'By commit']);
  expect(m[1]).toMatchObject({ source: 'csv', lines: 4, commit: 'aaaaaaaaaa', slug: 'holo-ours-badge' });
  expect(m[2]).toMatchObject({ source: 'csv', status: 'in progress', lines: 9 });
  expect(m.every((f) => !('_branch' in f))).toBe(true);
});

test('timeline() reads a missing csv and missing repos without failing, and never returns a path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-timeline-'));
  expect(timeline({ csv: join(dir, 'none.csv'), repos: [join(dir, 'nope')] })).toMatchObject({ features: [], repos: [], csv: false });
  writeFileSync(join(dir, 'timeline.csv'), `${HEAD}\n2026-12-06,10:00,music,A song,in ${dir}/x.wav,,${dir}/project-repo,,landed\n`);
  const t = timeline({ csv: join(dir, 'timeline.csv'), repos: [] });
  expect(t.csv).toBe(true);
  expect(t.features[0]).toMatchObject({ repo: 'project-repo', line: 'in x.wav' });
  expect(JSON.stringify(t)).not.toContain(dir);
});

test('gitEntries on this repo returns entries with no author fields', () => {
  const e = gitEntries(join(import.meta.dir, '..', '..', '..', '..'), 5);
  for (const x of e) expect(Object.keys(x).sort()).toEqual(['hash', 'iso', 'lines', 'merge', 'subject']);
});

test('merge: a csv commit column holding the subject, or the same repo within two minutes, matches the git row', () => {
  const csv = csvFeatures(`${HEAD}\n2026-12-04,14:19,library,maia-ui begins,tokens,maia-ui-and-design,maia-ui,"feat: maia-ui, Maia's design library",landed\n2026-12-06,07:35,privacy,Audit json,,,umbra,,landed\n2026-12-06,07:40,docs,No match,,,viviv (no git),PLAN.md (file time),landed\n`);
  expect(csv[2].repo).toBe('viviv');
  expect(csv[0].commit).toBe('');
  const g = [
    ...gitFeatures('maia-ui', parseGitLog('\x1e' + 'd'.repeat(40) + "\x1f2026-12-04T14:19:23\x1ffeat: maia-ui, Maia's design library\n 3 files changed, 30 insertions(+)\n", false)),
    ...gitFeatures('umbra', parseGitLog('\x1e' + 'e'.repeat(40) + '\x1f2026-12-06T07:35:40\x1faudit --json writes a redacted .json\n', false)),
  ];
  const m = mergeFeatures(csv, g);
  expect(m.length).toBe(3);
  expect(m[0]).toMatchObject({ title: 'maia-ui begins', commit: 'dddddddddd', lines: 30, source: 'csv' });
  expect(m[1]).toMatchObject({ title: 'Audit json', commit: 'eeeeeeeeee' });
  expect(JSON.stringify(m)).not.toContain('_ref');
  // An in-progress row never takes a merge that lands beside it.
  const wip = csvFeatures(`${HEAD}\n2026-12-06,07:35,privacy,Still going,,,umbra,,in progress\n`);
  expect(mergeFeatures(wip, g.slice(1)).length).toBe(2);
});
