// Polls: three choices on screen for 60-90 s, one vote per viewer hash, live percentages and a countdown. The winner
// waits as "pending" until the station reaches a musical boundary (the end of a phrase or track) and applies it.

export type PollKind = 'song' | 'look' | 'vibe' | 'theme' | 'station' | 'owner';
export interface PollOption { id: string; label: string }
export interface PollView { id: number; kind: PollKind; options: (PollOption & { votes: number; pct: number })[]; endsIn: number; total: number; winner: PollOption | null; state: 'open' | 'pending' | 'applied' | 'empty' | 'cancelled'; note?: string }
export interface PollRecord { id: number; kind: PollKind; started: number; ended: number; total: number; winner: string | null; applied: boolean }

export class Poll {
  readonly votes = new Map<string, number>();
  state: PollView['state'] = 'open';
  winner: PollOption | null = null;
  note: string | undefined;
  constructor(readonly id: number, readonly kind: PollKind, readonly options: PollOption[], readonly started: number, readonly ms: number) {}
  get ends() { return this.started + this.ms; }
  /** One vote per hash; a later vote from the same hash changes it. Returns false outside the window or range. */
  vote(user: string, choice: number, now: number): boolean {
    if (this.state !== 'open' || now >= this.ends || choice < 1 || choice > this.options.length) return false;
    this.votes.set(user, choice - 1); return true;
  }
  tally(): number[] { const t = this.options.map(() => 0); for (const v of this.votes.values()) t[v]++; return t; }
  /** Close when the window is over: the most votes wins (ties go to the earlier option). */
  close(now: number): boolean {
    if (this.state !== 'open' || now < this.ends) return false;
    const t = this.tally(), total = t.reduce((a, b) => a + b, 0);
    if (!total) { this.state = 'empty'; return true; }
    let best = 0; t.forEach((n, i) => { if (n > t[best]) best = i; });
    this.winner = this.options[best]; this.state = 'pending'; return true;
  }
  view(now: number): PollView {
    const t = this.tally(), total = t.reduce((a, b) => a + b, 0);
    return { id: this.id, kind: this.kind, total, endsIn: Math.max(0, Math.ceil((this.ends - now) / 1000)), winner: this.winner, state: this.state, ...(this.note ? { note: this.note } : {}),
      options: this.options.map((o, i) => ({ ...o, votes: t[i], pct: total ? Math.round((t[i] / total) * 100) : 0 })) };
  }
}

/** Three picks from a list (seeded rand), without repeats. */
export function three<T>(xs: readonly T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, 3);
}

export class Polls {
  current: Poll | null = null;
  readonly history: PollRecord[] = [];
  private n = 0;
  start(kind: PollKind, options: PollOption[], now: number, ms = 75_000): Poll | null {
    if (this.current && (this.current.state === 'open' || this.current.state === 'pending')) return null;
    if (options.length < 2) return null;
    this.current = new Poll(++this.n, kind, options.slice(0, kind === 'owner' ? 4 : 3), now, Math.max(60_000, Math.min(90_000, ms)));
    return this.current;
  }
  /** The owner overrides a running poll: it closes with a note ("owner picked") and nothing it chose applies. */
  cancel(now: number, note: string): Poll | null {
    const p = this.current;
    if (!p || (p.state !== 'open' && p.state !== 'pending')) return null;
    p.state = 'cancelled'; p.note = note; this.current = null;
    this.history.unshift({ id: p.id, kind: p.kind, started: p.started, ended: now, total: p.tally().reduce((a, b) => a + b, 0), winner: null, applied: false });
    if (this.history.length > 30) this.history.pop();
    return p;
  }
  /** Close an ended poll; returns it when it just closed. */
  tick(now: number): Poll | null {
    const p = this.current;
    if (!p || !p.close(now)) return null;
    this.history.unshift({ id: p.id, kind: p.kind, started: p.started, ended: now, total: p.tally().reduce((a, b) => a + b, 0), winner: p.winner?.label ?? null, applied: false });
    if (this.history.length > 30) this.history.pop();
    if (p.state === 'empty') this.current = null;
    return p;
  }
  /** The pending winner, taken at a boundary (once). */
  applyAtBoundary(kind?: PollKind): { kind: PollKind; option: PollOption } | null {
    const p = this.current;
    if (!p || p.state !== 'pending' || !p.winner || (kind && p.kind !== kind)) return null;
    p.state = 'applied'; this.current = null;
    const h = this.history.find((x) => x.id === p.id); if (h) h.applied = true;
    return { kind: p.kind, option: p.winner };
  }
}
