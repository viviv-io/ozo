// The performance HUD's maths, pure: no DOM, no audio, no ozo imports. The collectors (probes.ts) feed numbers in;
// the overlay (Hud.tsx) reads summaries out. Everything here is tested in hud.test.ts.

export type Tone = 'ok' | 'warn' | 'bad' | 'idle';

/** Frames: timestamps (ms) from requestAnimationFrame, kept for the last `windowMs`. */
export class FrameStats {
  private t: number[] = [];
  constructor(private windowMs = 1000) {}
  push(ms: number): void { this.t.push(ms); while (this.t.length && ms - this.t[0] > this.windowMs) this.t.shift(); }
  /** Frames per second over the window (null with fewer than two frames). */
  fps(): number | null {
    if (this.t.length < 2) return null;
    const span = this.t[this.t.length - 1] - this.t[0];
    return span > 0 ? ((this.t.length - 1) * 1000) / span : null;
  }
  /** The longest gap between frames in the window (ms). */
  worst(): number { let w = 0; for (let i = 1; i < this.t.length; i++) w = Math.max(w, this.t[i] - this.t[i - 1]); return w; }
}

/** Long tasks (main thread busy > 50 ms) over a sliding window. */
export class LongTasks {
  private list: { at: number; ms: number }[] = [];
  constructor(private windowMs = 10_000) {}
  add(at: number, ms: number): void { this.list.push({ at, ms }); }
  summary(now: number): { count: number; totalMs: number; longest: number; busy: number } {
    this.list = this.list.filter((x) => now - x.at <= this.windowMs);
    const totalMs = this.list.reduce((s, x) => s + x.ms, 0);
    return { count: this.list.length, totalMs, longest: this.list.reduce((m, x) => Math.max(m, x.ms), 0), busy: Math.min(1, totalMs / this.windowMs) };
  }
}

/** Dropouts from the audio clock: each second the clock loses more than `lossMs` against the wall clock counts one. */
export class DriftDropouts {
  total = 0;
  private lastDrift: number | null = null;
  constructor(private lossMs = 5) {}
  /** drift: seconds gained (+) or lost (-) by the audio clock over the last second, as CpuMeter reports it. */
  push(drift: number): number {
    if (drift !== this.lastDrift && drift < -this.lossMs / 1000) this.total++;
    this.lastDrift = drift;
    return this.total;
  }
}

/** Underruns the browser itself counts (Chrome's AudioContext playback stats), from whichever field it has. */
export function browserUnderruns(stats: unknown): number | null {
  if (!stats || typeof stats !== 'object') return null;
  const s = stats as Record<string, unknown>;
  for (const k of ['underrunEvents', 'fallbackFramesEvents', 'glitchEvents']) if (typeof s[k] === 'number') return s[k] as number;
  return null;
}

/** Machine CPU % from two snapshots of per-core times (os.cpus()). */
export interface CpuTimes { user: number; nice: number; sys: number; idle: number; irq: number }
export function cpuPercent(prev: readonly CpuTimes[], next: readonly CpuTimes[]): number | null {
  if (!prev.length || prev.length !== next.length) return null;
  let busy = 0, all = 0;
  for (let i = 0; i < next.length; i++) {
    const a = prev[i], b = next[i];
    const d = (k: keyof CpuTimes) => b[k] - a[k];
    const total = d('user') + d('nice') + d('sys') + d('idle') + d('irq');
    busy += total - d('idle'); all += total;
  }
  return all > 0 ? Math.round((busy / all) * 1000) / 10 : null;
}

/** macOS `vm_stat` to used memory (active + wired + compressed pages), in bytes. */
export function vmStatUsed(text: string): number | null {
  const size = Number(/page size of (\d+) bytes/.exec(text)?.[1] ?? 0);
  if (!size) return null;
  const n = (label: string) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(text)?.[1] ?? 0);
  return (n('Pages active') + n('Pages wired down') + n('Pages occupied by compressor')) * size;
}

// ---------- formatting and tones ----------

export const pct = (v: number | null | undefined, digits = 0) => (v == null || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(digits)}%`);
export const mb = (bytes: number | null | undefined) => (bytes == null ? '–' : bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);
export const lufsText = (v: number | null | undefined) => (v == null || v === -Infinity || !Number.isFinite(v) ? '–∞' : v.toFixed(1));
export const ms = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v)} ms`);

export function loadTone(load: number | null): Tone { return load == null ? 'idle' : load >= 0.9 ? 'bad' : load >= 0.7 ? 'warn' : 'ok'; }
export function fpsTone(fps: number | null): Tone { return fps == null ? 'idle' : fps < 30 ? 'bad' : fps < 50 ? 'warn' : 'ok'; }
export function driftTone(drift: number | null): Tone { return drift == null ? 'idle' : drift < -0.02 ? 'bad' : drift < -0.005 ? 'warn' : 'ok'; }
export function dropTone(newSinceOpen: number): Tone { return newSinceOpen > 3 ? 'bad' : newSinceOpen > 0 ? 'warn' : 'ok'; }
/** Loudness: streaming targets sit near -14 LUFS short-term; above -9 is hot, near silence is idle. */
export function lufsTone(v: number | null): Tone { return v == null || v < -60 ? 'idle' : v > -6 ? 'bad' : v > -9 ? 'warn' : 'ok'; }
export function memTone(used: number | null, limit: number | null): Tone { if (used == null || !limit) return 'idle'; const r = used / limit; return r > 0.85 ? 'bad' : r > 0.6 ? 'warn' : 'ok'; }

export const worst = (...t: Tone[]): Tone => (t.includes('bad') ? 'bad' : t.includes('warn') ? 'warn' : t.includes('ok') ? 'ok' : 'idle');

export interface Snapshot {
  audio: { load: number | null; source: 'capacity' | 'drift' | 'none'; drift: number | null; dropouts: number; underruns: number | null; contexts: number; latencyMs: number | null };
  main: { fps: number | null; worstFrame: number; longTasks: number; longest: number; busy: number };
  memory: { used: number | null; limit: number | null };
  voices: { name: string; voices: number; held: number }[];
  lufs: { momentary: number | null; shortTerm: number | null } | null;
  machine?: { cpu: number | null; load: number[]; memUsed: number | null; memTotal: number; gpu: number | null; streams: { name: string; state: string; cpu: number }[] } | null;
}

/** The one-line strip: the numbers that matter most, shortest first. */
export function stripLine(s: Snapshot): string {
  const parts = [
    `audio ${pct(s.audio.load)}`,
    `${s.audio.dropouts + (s.audio.underruns ?? 0)} drop`,
    `${s.main.fps == null ? '–' : Math.round(s.main.fps)} fps`,
    s.memory.used != null ? mb(s.memory.used) : null,
    s.voices.length ? `${s.voices.reduce((n, v) => n + v.voices, 0)} v` : null,
    s.lufs ? `${lufsText(s.lufs.shortTerm)} LUFS` : null,
    s.machine?.cpu != null ? `cpu ${Math.round(s.machine.cpu)}%` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

/** The overall tone (the strip's dot). */
export function overallTone(s: Snapshot, dropsSinceOpen: number): Tone {
  return worst(loadTone(s.audio.load), fpsTone(s.main.fps), dropTone(dropsSinceOpen), memTone(s.memory.used, s.memory.limit));
}
