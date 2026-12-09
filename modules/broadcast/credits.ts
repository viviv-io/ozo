// A running credits list for the livestream description: every look and track that played since Go live, written to
// data/broadcast/credits.md for the dashboard to copy. Titles and credit lines only (no paths, no viewer names).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface CreditEntry { kind: 'track' | 'look'; key: string; line: string; first: number; count: number }
export class RunningCredits {
  entries = new Map<string, CreditEntry>();
  since = Date.now();
  constructor(private file: string | null) {}
  reset(t = Date.now()) { this.entries.clear(); this.since = t; this.write(); }
  add(kind: CreditEntry['kind'], key: string, line: string, t = Date.now()) {
    const k = `${kind}:${key}`, e = this.entries.get(k);
    if (e) { e.count++; e.line = line; } else this.entries.set(k, { kind, key, line, first: t, count: 1 });
    this.write();
  }
  text(): string {
    const all = [...this.entries.values()].sort((a, b) => a.first - b.first);
    const tracks = all.filter((e) => e.kind === 'track'), looks = all.filter((e) => e.kind === 'look');
    return [
      'Music: all original, by viviv.',
      ...(tracks.length ? tracks.map((e) => `- ${e.line}`) : ['- Generate, made live by ozo as it plays']),
      '',
      'Visuals: Holo by viviv. Looks shown on this stream:',
      ...looks.map((e) => `- ${e.line}`),
      '',
      'Streamed with ozo by viviv · ozo.viviv.io · viviv.io',
      '',
    ].join('\n');
  }
  private write() {
    if (!this.file) return;
    try { mkdirSync(dirname(this.file), { recursive: true }); writeFileSync(this.file, this.text()); } catch { /* never stops the station */ }
  }
}
