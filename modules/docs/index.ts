// Docs: the project's Docs/*.md (front matter title and order), plus AGENTS.md and CLAUDE.md, and the merge history from git.
// Rendering happens in the page; this only lists, reads and searches.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SANDBOX } from '../library';

export interface Doc { slug: string; title: string; order: number; file: string; group: 'docs' | 'agents' }

export function frontMatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1].split('\n')) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, ''); }
  return { meta, body: text.slice(m[0].length) };
}

export function list(): Doc[] {
  const dir = join(SANDBOX, 'Docs'), out: Doc[] = [];
  if (existsSync(dir)) for (const f of readdirSync(dir)) {
    if (!f.endsWith('.md')) continue;
    const { meta, body } = frontMatter(readFileSync(join(dir, f), 'utf8'));
    out.push({ slug: f.replace(/\.md$/, ''), title: meta.title ?? /^#\s+(.+)$/m.exec(body)?.[1] ?? f, order: Number(meta.order ?? 50), file: `Docs/${f}`, group: 'docs' });
  }
  out.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  for (const f of ['AGENTS.md', 'CLAUDE.md', 'README.md', 'IDEAS.md']) if (existsSync(join(SANDBOX, f))) out.push({ slug: f.replace('.md', '').toLowerCase(), title: f, order: 100, file: f, group: 'agents' });
  return out;
}

export function read(slug: string) {
  const d = list().find((x) => x.slug === slug);
  if (!d) throw new Error('no such doc');
  const p = join(SANDBOX, d.file);
  return { ...d, body: frontMatter(readFileSync(p, 'utf8')).body, modified: statSync(p).mtimeMs };
}

/** Plain search over every doc: matching lines with their heading. */
export function search(q: string, limit = 40) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits: { slug: string; title: string; heading: string; line: string }[] = [];
  for (const d of list()) {
    let heading = d.title;
    for (const line of read(d.slug).body.split('\n')) {
      const h = /^#{1,4}\s+(.+)/.exec(line); if (h) heading = h[1];
      const l = line.toLowerCase();
      if (terms.every((t) => l.includes(t))) hits.push({ slug: d.slug, title: d.title, heading, line: line.replace(/^[#>*\-\s|]+/, '').slice(0, 200) });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

/** Merges into main (first parent), each with its files. */
export function merges(limit = 60) {
  const r = Bun.spawnSync(['git', 'log', '--first-parent', '--merges', 'main', `-n${limit}`, '--format=%H%x1f%h%x1f%aI%x1f%s'], { cwd: SANDBOX });
  if (r.exitCode !== 0) return [];
  return r.stdout.toString().trim().split('\n').filter(Boolean).map((l) => {
    const [hash, short, date, subject] = l.split('\x1f');
    const f = Bun.spawnSync(['git', 'diff', '--name-status', `${hash}^1`, hash], { cwd: SANDBOX });
    const files = f.stdout.toString().trim().split('\n').filter(Boolean).map((x) => { const [s, ...p] = x.split('\t'); return { status: s, path: p.join(' → ') }; });
    return { hash: short, date, subject: subject.replace(/^Merge (branch )?'?feature\/[\w-]+'?:?\s*/, ''), branch: /feature\/([\w-]+)/.exec(subject)?.[1] ?? '', files };
  });
}
