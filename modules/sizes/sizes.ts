// Build sizes: the portable core (no file system here, so it is tested and used by the CLI, the route and the card).
// tools/build-sizes.ts appends one row per measured target to a CSV on this machine (sizesCsv()): the web dists, the
// Mac app, the iOS app as built (about what a device installs). The Command center's Build sizes card and
// `bun run sizes` read it back. Any target over 75 MB warns; near 100 MB (95) alerts: that is when "core mode" (the
// design note in modules/sizes/CORE-MODE.md) becomes worth building.

export const MB = 1024 * 1024;
export const WARN_BYTES = 75 * MB;
export const ALERT_BYTES = 95 * MB;
export const HEADER = 'at,target,kind,bytes,files,commit,top';

export type SizeKind = 'web' | 'app' | 'ipa' | 'installed';
export interface SizeRow {
  /** ISO time, UTC. */
  at: string;
  /** "web/island", "mac/ozo-island", "ios/ozo", … */
  target: string;
  kind: SizeKind;
  bytes: number;
  files: number;
  commit: string;
  /** The biggest contributors, "name=bytes" joined by "|" (at most five). */
  top: { name: string; bytes: number }[];
}
export type SizeLevel = 'ok' | 'warn' | 'alert';

export function level(bytes: number): SizeLevel {
  return bytes >= ALERT_BYTES ? 'alert' : bytes >= WARN_BYTES ? 'warn' : 'ok';
}

export function fmt(bytes: number): string {
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

export function toLine(r: SizeRow): string {
  return [r.at, r.target, r.kind, String(r.bytes), String(r.files), r.commit, r.top.map((t) => `${t.name}=${t.bytes}`).join('|')].map(cell).join(',');
}

/** One CSV line into its cells (quotes as toLine writes them). */
function cells(line: string): string[] {
  const out: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

export function parse(csv: string): SizeRow[] {
  return csv.split('\n').map((l) => l.trim()).filter((l) => l && l !== HEADER).flatMap((l) => {
    const [at, target, kind, bytes, files, commit, top] = cells(l);
    const b = Number(bytes);
    if (!at || !target || !Number.isFinite(b)) return [];
    return [{ at, target, kind: (kind ?? 'web') as SizeKind, bytes: b, files: Number(files) || 0, commit: commit ?? '', top: (top ?? '').split('|').filter(Boolean).map((t) => { const i = t.lastIndexOf('='); return { name: t.slice(0, i), bytes: Number(t.slice(i + 1)) }; }) }];
  });
}

/** The newest row per target, biggest first, each with its level and the change since that target's previous row. */
export function latest(rows: SizeRow[]): (SizeRow & { level: SizeLevel; delta: number | null; history: number[] })[] {
  const by = new Map<string, SizeRow[]>();
  for (const r of rows) by.set(r.target, [...(by.get(r.target) ?? []), r]);
  return [...by.values()].map((rs) => {
    const s = [...rs].sort((a, b) => a.at.localeCompare(b.at));
    const last = s[s.length - 1]!;
    const prev = s.length > 1 ? s[s.length - 2]! : null;
    return { ...last, level: level(last.bytes), delta: prev ? last.bytes - prev.bytes : null, history: s.slice(-20).map((r) => r.bytes) };
  }).sort((a, b) => b.bytes - a.bytes);
}

/** The biggest entries of a measured tree: files by size, folded into their first two path parts. */
export function topOf(entries: { path: string; bytes: number }[], n = 5): { name: string; bytes: number }[] {
  const fold = new Map<string, number>();
  for (const e of entries) {
    // Hashed web chunks ("assets/main-B_JyIqMH.js") are named without their hash, so the history lines up.
    const name = e.path.split('/').slice(0, 2).join('/').replace(/-[A-Za-z0-9_-]{8}(\.[a-z0-9]+)$/, '$1');
    fold.set(name, (fold.get(name) ?? 0) + e.bytes);
  }
  return [...fold].map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes).slice(0, n);
}
