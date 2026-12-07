// The play log: the record of a Generate session (the seed is not enough: Sterope still uses Math.random for slip and
// crackle). One JSON line per event in Staging/Generate/sessions/<id>.jsonl, written by the server's one write route.
// Events: start, plan (a new progression from theory, and why), chord (each chord change, at its bar), sample (the first time a sound plays, with its credit and key decision), key (a tonal sound left out
// and why), counts (hits per sound each minute), steer (the mood
// and dials, each time they move, so a moment traces back to the settings that made it), stop.

export type LogKind = 'start' | 'sample' | 'counts' | 'stop' | 'steer' | 'key' | 'plan' | 'chord' | 'voice' | 'credits' | 'genre' | 'sing' | 'chip' | 'section' | 'mood';
export interface LogEvent { type: LogKind; wall: string; at: number; [k: string]: unknown }
export type LogSink = (session: string, events: LogEvent[]) => Promise<void>;

export const httpSink: LogSink = async (session, events) => {
  const res = await fetch('/api/generate/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session, events }), keepalive: true });
  if (!res.ok) throw new Error(`log ${res.status}`);
};

export function sessionId(seed: number, d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-s${seed}`;
}

export class PlayLog {
  private queue: LogEvent[] = [];
  private counts = new Map<string, number>();
  private lastCounts = 0;
  private sending: Promise<void> | null = null;
  /** Events the sink refused; kept so nothing is silently lost (shown on the page). */
  failed = 0;
  written = 0;

  constructor(readonly session: string, private sink: LogSink | null, private wall = () => new Date().toISOString()) {}

  add(type: LogEvent['type'], at: number, data: Record<string, unknown> = {}): void {
    this.queue.push({ type, wall: this.wall(), at: Math.round(at * 1000) / 1000, ...data });
  }

  hit(id: string): void { this.counts.set(id, (this.counts.get(id) ?? 0) + 1); }

  /** Called often (each scheduler pump is fine): rolls counts up once a minute of audio time. */
  tick(at: number): void {
    if (at - this.lastCounts < 60) return;
    this.rollCounts(at);
  }

  private rollCounts(at: number): void {
    this.lastCounts = at;
    if (!this.counts.size) return;
    this.add('counts', at, { hits: Object.fromEntries(this.counts) });
    this.counts.clear();
  }

  /** Everything queued so far, in order (tests read this when there is no sink). */
  pending(): readonly LogEvent[] { return this.queue; }

  async flush(): Promise<void> {
    if (!this.sink || !this.queue.length || this.sending) return this.sending ?? undefined;
    const batch = this.queue;
    this.queue = [];
    this.sending = this.sink(this.session, batch).then(() => { this.written += batch.length; }, () => { this.failed += batch.length; this.queue = [...batch, ...this.queue].slice(-5000); }).finally(() => { this.sending = null; });
    return this.sending;
  }

  async close(at: number): Promise<void> {
    this.rollCounts(at);
    this.add('stop', at);
    await this.flush();
  }
}
