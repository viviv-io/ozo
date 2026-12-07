// Taste profile: which tags you keep and which you throw away, from the review keeps and discards,
// staging approvals and rejections, and the verdicts in taste.csv. Only reads.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { STAGING, readCatalog } from '../library';
import { load, normalize, resolve } from './index';

interface Stat { tag: string; kept: number; dropped: number; score: number }

function batches(dir: string, out: { rel: string; tags: string[] }[], base = dir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) batches(p, out, base);
    else if (e.name === 'batch.json') {
      try {
        const b = JSON.parse(readFileSync(p, 'utf8'));
        for (const f of b.files ?? []) out.push({ rel: join(dir.slice(base.length + 1), f.file), tags: [...(f.tags ?? []), ...(f.words ?? [])] });
      } catch { /* bad batch */ }
    }
  }
}
function files(dir: string, out: Set<string>) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) files(p, out); else out.add(e.name); }
}

export function taste() {
  const review = join(STAGING, 'Glitch Review'), d = load();
  const entries: { rel: string; tags: string[] }[] = []; batches(review, entries);
  const discarded = new Set(existsSync(join(review, '_discarded', 'log.csv')) ? readFileSync(join(review, '_discarded', 'log.csv'), 'utf8').split('\n').map((l) => basename(l.trim())).filter(Boolean) : []);
  const kept = new Set<string>(); files(join(review, '_kept'), kept);
  const stats = new Map<string, Stat>();
  const bump = (tags: string[], k: 'kept' | 'dropped') => {
    for (const t0 of new Set(tags.map((t) => resolve(normalize(t), d)))) {
      if (!t0 || d.bans.includes(t0)) continue;
      const s = stats.get(t0) ?? { tag: t0, kept: 0, dropped: 0, score: 0 }; s[k]++; stats.set(t0, s);
    }
  };
  let nk = 0, nd = 0;
  for (const e of entries) {
    const name = basename(e.rel);
    if (kept.has(name)) { bump(e.tags, 'kept'); nk++; } else if (discarded.has(name)) { bump(e.tags, 'dropped'); nd++; }
  }
  const staging = readCatalog('staging').rows;
  for (const r of staging) {
    const tags = (r.tags ?? '').split(/[;,|]/).map((t) => t.trim()).filter(Boolean);
    if (r.status === 'approved') { bump(tags, 'kept'); nk++; } else if (r.status === 'rejected') { bump(tags, 'dropped'); nd++; }
  }
  for (const s of stats.values()) s.score = (s.kept + 1) / (s.kept + s.dropped + 2);
  const list = [...stats.values()].filter((s) => s.kept + s.dropped >= 2).sort((a, b) => b.score - a.score || b.kept - a.kept);
  const said = readCatalog('taste').rows;
  return {
    decisions: { kept: nk, dropped: nd, said: said.length },
    loves: list.filter((s) => s.score >= 0.6).slice(0, 24),
    avoids: [...list].reverse().filter((s) => s.score <= 0.4).slice(0, 24),
    all: list,
    recentSaid: said.slice(-12).reverse(),
  };
}
