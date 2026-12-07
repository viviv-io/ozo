// What's waiting on the owner, for starfield's sky (dev build only): each item becomes, now and then, one calm sky
// event that opens it. Sources plug in: the waiting-on-you list, design passes with no pick, Staging sounds waiting
// for a yes or no, a deploy waiting for the owner's yes (status.json), and any extra lists (experimental items) named in OZO_ATTENTION_FILES. Read only; names only.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SANDBOX } from '../library';
import { deploysDir, readStatus } from '../sites/index';
import { doneForSky, waitingForSky } from '../baton/index';

/** Where an item opens: a design pass (Designs section), or a page on one of this Mac's ports. */
export type Open = { kind: 'pass'; pass: string } | { kind: 'page'; port: number; path: string };
export interface AttentionItem { id: string; source: string; title: string; detail?: string; ageDays: number; weight: number; open: Open }
export type Source = (now: number) => AttentionItem[];

const WAITING = process.env.OZO_WAITING_CSV ?? join(homedir(), 'singularity/viviv/personal/parcels/waiting-on-you/waiting.csv');
const days = (now: number, t: number) => Math.max(0, (now - t) / 86_400_000);
const short = (s: string, n = 48) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** A small CSV reader: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows; if (!head) return [];
  return body.filter((r) => r.some(Boolean)).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

/** waiting-on-you: rows still "waiting" or "open". Priority 1 weighs most. Age: the file's (rows carry no date). */
export function waitingSource(file = WAITING): Source {
  return (now) => {
    if (!existsSync(file)) return [];
    const age = days(now, statSync(file).mtimeMs);
    return parseCsv(readFileSync(file, 'utf8'))
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => /^(waiting|open)\b/i.test(r.status ?? ''))
      .map(({ r, i }) => ({ id: `waiting-${i + 1}`, source: 'waiting', title: short(r.item ?? ''), detail: r.why, ageDays: age, weight: 5 - Math.min(4, Number(r.priority) || 3), open: { kind: 'page' as const, port: 1112, path: '/docs/parcels/waiting-on-you' } }));
  };
}

/** Design passes waiting on the owner: the one shared list, records/designs-pending.json (kept by the design-pass
 *  inbox's launchd job), never counted here. Blocking items weigh more. */
const PENDING = process.env.OZO_DESIGNS_PENDING ?? join(homedir(), 'singularity/viviv/personal/records/designs-pending.json');
export function passSource(file = PENDING): Source {
  return (now) => {
    if (!existsSync(file)) return [];
    let d: { items?: { pass?: string; title?: string; since?: string; ageDays?: number; blocking?: string | null }[] };
    try { d = JSON.parse(readFileSync(file, 'utf8')); } catch { return []; }
    return (d.items ?? []).filter((i) => i.pass).map((i) => ({
      id: `pass-${i.pass}`, source: 'pass', title: short((i.title ?? i.pass!).split(':')[0]!), detail: i.blocking ? `Blocking: ${i.blocking}` : i.title,
      ageDays: typeof i.ageDays === 'number' ? i.ageDays : days(now, Date.parse(i.since ?? '') || now), weight: i.blocking ? 3 : 2, open: { kind: 'pass' as const, pass: i.pass! },
    }));
  };
}

/** Staging: one item for every sound waiting for a yes or no (one event, not hundreds). Age: the oldest. */
export function stagingSource(file = join(SANDBOX, 'Staging/catalog.csv')): Source {
  return (now) => {
    if (!existsSync(file)) return [];
    const w = parseCsv(readFileSync(file, 'utf8')).filter((r) => r.status === 'waiting');
    if (!w.length) return [];
    const oldest = Math.min(...w.map((r) => Date.parse(r.added ?? '') || now));
    return [{ id: 'staging', source: 'staging', title: `${w.length} sounds waiting for your yes or no`, ageDays: days(now, oldest), weight: 1, open: { kind: 'page' as const, port: 5847, path: '/#/review' } }];
  };
}

/** Extra lists (JSON array or JSONL) of {id, name, where, added_at, seen}: unseen ones are items. */
export function listSource(file: string): Source {
  return (now) => {
    if (!existsSync(file)) return [];
    const text = readFileSync(file, 'utf8').trim(); if (!text) return [];
    let rows: Record<string, unknown>[] = [];
    try { rows = text.startsWith('[') ? JSON.parse(text) : text.split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
    return rows.filter((r) => r && !r.seen && r.id && r.name).map((r) => {
      const where = String(r.where ?? '');
      const m = /^https?:\/\/[^/:]+:(\d+)(\/.*)?$/.exec(where);
      const open: Open = m ? { kind: 'page', port: Number(m[1]), path: m[2] ?? '/' } : { kind: 'page', port: 5847, path: where.startsWith('/') || where.startsWith('#') ? (where.startsWith('#') ? `/${where}` : where) : '/' };
      return { id: `exp-${String(r.id)}`, source: 'experimental', title: short(`New: ${String(r.name)}`), ageDays: days(now, Date.parse(String(r.added_at ?? '')) || now), weight: 2, open };
    });
  };
}

/** A deploy waiting for the owner's yes (a step in status.json marked waiting): one item, opening the Sites page. */
export function deploySource(dir?: string): Source {
  return (now) => {
    const r = readStatus(dir ?? deploysDir()).running;
    if (!r?.waiting) return [];
    const t = Date.parse(r.waiting.at ?? r.startedAt ?? '') || now;
    return [{ id: `deploy-${r.site}-${r.target}-${r.commit}`, source: 'deploy', title: short(`${r.site}: deploy waiting for your yes`), detail: r.waiting.note || `${r.target} ${r.commit}, step ${r.waiting.name}`, ageDays: days(now, t), weight: 4, open: { kind: 'page' as const, port: 5847, path: '/#/command/sites' } }];
  };
}

/** baton issues labelled waiting-on-owner (the agents' questions), from the baton board's last read; opening its page. */
export function batonSource(read: (now: number) => { number: number; title: string; question: string | null; lastActivity: string }[] = waitingForSky): Source {
  return (now) => read(now).map((i) => ({ id: `baton-${i.number}`, source: 'baton', title: short(`baton #${i.number}: ${i.title}`), detail: i.question ?? undefined, ageDays: days(now, Date.parse(i.lastActivity) || now), weight: 4, open: { kind: 'page' as const, port: 5847, path: '/#/command/baton' } }));
}

/** baton hand-offs with State: done from the last day (a quiet "this finished" in the sky), opening the baton page. */
export function batonDoneSource(read: (now: number) => { id: string; title: string; summary: string; at: string; issue: number | null }[] = doneForSky): Source {
  return (now) => read(now).map((h) => ({ id: `baton-done-${h.id}`, source: 'baton-done', title: short(`Done: ${h.title}`), detail: h.summary || undefined, ageDays: days(now, Date.parse(h.at) || now), weight: 1, open: { kind: 'page' as const, port: 5847, path: '/#/command/baton' } }));
}

export function defaultSources(env = process.env): Source[] {
  const extra = (env.OZO_ATTENTION_FILES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return [waitingSource(), passSource(), stagingSource(), deploySource(), batonSource(), batonDoneSource(), ...extra.map(listSource)];
}

/** Rank: importance first, then age (older waits weigh more, gently). */
export const score = (i: AttentionItem) => i.weight * 10 + Math.log2(1 + i.ageDays) * 3;

export function attention(sources = defaultSources(), now = Date.now()) {
  const items = sources.flatMap((s) => { try { return s(now); } catch { return []; } }).sort((a, b) => score(b) - score(a));
  const bySource: Record<string, number> = {};
  for (const i of items) bySource[i.source] = (bySource[i.source] ?? 0) + 1;
  return { count: items.length, bySource, items };
}
