// Command Center board (dev build only): what the Card Board reads that no other module already serves. Read only.
//   - the last voice queue fingerprint, parsed from the voice-queue Parcel's fingerprints/latest.md (his own session notes;
//     only the three headings the board shows, never queue.csv's idea text)
//   - how many design passes still wait for a pick (a pass folder with a pass.tsx and no picks.jsonl)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Fingerprint {
  data: 'ok' | 'missing';
  title: string;
  /** The date in the title, as written ("7 Dec 2026"), when it has one. */
  date: string | null;
  stillRunning: string;
  landed: { count: number; items: string[] };
  waiting: { count: number; items: string[] };
}
export interface Board { fingerprint: Fingerprint; designs: { data: 'ok' | 'missing'; waiting: number } }

const EMPTY: Fingerprint = { data: 'missing', title: '', date: null, stillRunning: '', landed: { count: 0, items: [] }, waiting: { count: 0, items: [] } };

/** Strips Markdown marks and a trailing commit hash note, so a line reads as plain words. */
export const plain = (s: string) => s.replace(/\*\*|`/g, '').replace(/\s*\([0-9a-f]{6,}(?:[^)]*)\)\s*\.?$/i, '').replace(/\s+/g, ' ').trim();

/** The lines of a "## Heading" section: bullets and numbered items, each one line. Empty when the heading is missing. */
export function section(md: string, name: string): { items: string[]; text: string } {
  const lines = md.split('\n');
  const at = lines.findIndex((l) => /^##\s/.test(l) && l.slice(2).trim().toLowerCase().startsWith(name.toLowerCase()));
  if (at < 0) return { items: [], text: '' };
  const items: string[] = [], text: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^##\s/.test(l)) break;
    const m = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(l);
    if (m) items.push(plain(m[1]!));
    else if (l.trim()) text.push(plain(l));
  }
  return { items, text: text.join(' ') };
}

export function parseFingerprint(md: string): Fingerprint {
  if (!md.trim()) return EMPTY;
  const title = (/^#\s+(.*)$/m.exec(md)?.[1] ?? '').replace(/^Voice queue fingerprint:\s*/i, '').trim();
  const date = /\b\d{1,2} [A-Z][a-z]{2} \d{4}\b/.exec(title)?.[0] ?? null;
  const run = section(md, 'Still running'), landed = section(md, 'Landed'), waiting = section(md, 'Waiting');
  return {
    data: 'ok', title, date,
    stillRunning: run.text || run.items.join('; '),
    landed: { count: landed.items.length, items: landed.items.slice(0, 12) },
    waiting: { count: waiting.items.length, items: waiting.items.slice(0, 8) },
  };
}

export const parcelDir = (home = homedir()) => join(home, 'singularity', 'viviv', 'personal', 'parcels', 'voice-queue');
export const passesDir = (home = homedir()) => join(home, 'singularity', 'viviv', 'personal', 'design-pass', 'passes');

export function readFingerprint(dir = parcelDir()): Fingerprint {
  const f = join(dir, 'fingerprints', 'latest.md');
  try { return existsSync(f) ? parseFingerprint(readFileSync(f, 'utf8')) : EMPTY; } catch { return EMPTY; }
}

export function designsWaiting(dir = passesDir()): { data: 'ok' | 'missing'; waiting: number } {
  try {
    let n = 0;
    for (const d of readdirSync(dir)) {
      const p = join(dir, d);
      if (statSync(p).isDirectory() && existsSync(join(p, 'pass.tsx')) && !existsSync(join(p, 'picks.jsonl'))) n++;
    }
    return { data: 'ok', waiting: n };
  } catch { return { data: 'missing', waiting: 0 }; }
}

export const readBoard = (): Board => ({ fingerprint: readFingerprint(), designs: designsWaiting() });
