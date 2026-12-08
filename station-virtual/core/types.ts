// The stream manager's core types and pure helpers: a stream's health, what the manager reports for each stream, and
// the process and GPU readings. No app imports (node and bun only), so the core can be lifted out on its own.

export type Mode = 'test' | 'live';
export type Health = 'starting' | 'connected' | 'recording' | 'stalled' | 'stopped' | 'error';

/** One stream as the manager knows it. The app adds its own checks (which themes exist, which genres). */
export interface Spec {
  /** a-z, 0-9 and -, up to 24. */
  id: string;
  /** Where live goes ('file' never leaves the machine). */
  dest: string;
  theme: string; lockup: string;
  genre: string | null;
  /** A look id to hold (null: the rotation). */
  look: string | null;
  mood: string | null;
  /** Overlay pieces hidden on this stream, a comma list (the app checks the names; absent or null: all show). */
  hide?: string | null;
  /** A folof preset as the picture (absent or null: Holo). */
  folof?: string | null;
  /** folof's drift in one line (absent or null: none). */
  drift?: string | null;
}

/** A stream's health from what the manager saw: chunks within the last 5 s means it's recording. */
export function health(o: { now: number; started: number; connected: boolean; began: boolean; lastChunk: number; error: string | null; stopped: boolean }): Health {
  if (o.stopped) return 'stopped';
  if (o.error) return 'error';
  if (!o.connected) return o.now - o.started > 45_000 ? 'stalled' : 'starting';
  if (!o.began) return o.now - o.started > 45_000 ? 'stalled' : 'connected';
  return o.now - o.lastChunk < 5000 ? 'recording' : 'stalled';
}

/** What the manager reports for a running stream. Never a key or an address with one. */
export interface StreamStatus {
  id: string; dest: string; theme: string; lockup: string; genre: string | null; mood?: string | null;
  /** test: a local file; live: the platform. */
  mode?: Mode;
  state: Health; target: string; error: string | null;
  /** kbps: what the page sends in; outKbps: what ffmpeg writes or sends out (the number the platform cap applies to). */
  kbps: number; outKbps: number | null; pageFps: number | null; encFps: number | null; speed: number | null; drops: number;
  audioDb: number | null; silentFor: number;
  cpu: number; rssMB: number;
  /** The look on screen, and its picture's mean luma and spread. */
  look: string | null; holoLuma: number | null; holoSpread: number | null;
  /** Looks the watchdog moved off because they drew next to nothing. */
  swapped: string[];
  /** When the last thumbnail arrived (null: none yet). */
  thumbAt?: number | null;
  restarts?: number;
  /** Seconds since the stream started. */
  uptime?: number;
  /** The station's key now, as the page reports it ("B harmonic minor"; null: not known). */
  key?: string | null;
}
export interface VirtualStatus { updatedAt: number; mode: Mode; running: boolean; gpu: number | null; streams: StreamStatus[] }

/** Adds up %CPU and RSS for a process and all its children, from `ps -A -o pid=,ppid=,%cpu=,rss=`. */
export function treeUsage(ps: string, roots: number[]): { cpu: number; rssMB: number } {
  const rows = ps.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length >= 4 && r.every(Number.isFinite));
  const kids = new Map<number, number[]>();
  for (const [pid, ppid] of rows) kids.set(ppid, [...(kids.get(ppid) ?? []), pid]);
  const all = new Set<number>(), stack = [...roots];
  while (stack.length) { const p = stack.pop()!; if (all.has(p)) continue; all.add(p); stack.push(...(kids.get(p) ?? [])); }
  let cpu = 0, rss = 0;
  for (const [pid, , c, r] of rows) if (all.has(pid)) { cpu += c; rss += r; }
  return { cpu: Math.round(cpu * 10) / 10, rssMB: Math.round(rss / 1024) };
}
/** The GPU's busy percentage from `ioreg -r -d 1 -c IOAccelerator` (whole machine; null when it isn't reported). */
export function gpuBusy(ioreg: string): number | null {
  const m = ioreg.match(/"Device Utilization %"\s*=\s*(\d+)/);
  return m ? Number(m[1]) : null;
}

/** A command's output as text ('' when it can't run). */
export const sh = (args: string[]) => { try { return new TextDecoder().decode(Bun.spawnSync(args, { stdout: 'pipe', stderr: 'ignore' }).stdout); } catch { return ''; } };
/** A file-name stamp: 20261206-101500. */
export const stampOf = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
