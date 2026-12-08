// Rate limits: a token bucket per viewer and one for the whole chat, plus a cooldown per command kind. The owner and
// moderators skip the viewer limits and cooldowns (their override), but still count against nothing.
import type { ChatRole } from './types';

export class Bucket {
  private tokens: number; private at: number;
  constructor(readonly size: number, readonly perMinute: number, now: number) { this.tokens = size; this.at = now; }
  take(now: number, n = 1): boolean {
    this.tokens = Math.min(this.size, this.tokens + ((now - this.at) / 60_000) * this.perMinute); this.at = now;
    if (this.tokens < n) return false;
    this.tokens -= n; return true;
  }
}

export interface LimitSettings { userBurst: number; userPerMinute: number; globalBurst: number; globalPerMinute: number; cooldownMs: Record<string, number> }
export const LIMIT_DEFAULTS: LimitSettings = { userBurst: 2, userPerMinute: 3, globalBurst: 10, globalPerMinute: 30, cooldownMs: { look: 30_000, vibe: 20_000, next: 60_000, vowel: 5_000, vote: 0, more: 0, genre: 0, station: 60_000, stations: 30_000, looks: 30_000, commands: 60_000 } };

export type Verdict = { ok: true } | { ok: false; why: 'user' | 'global' | 'cooldown' };

export class Limits {
  private users = new Map<string, Bucket>();
  private global: Bucket;
  private last = new Map<string, number>();
  constructor(public s: LimitSettings = LIMIT_DEFAULTS, now = Date.now()) { this.global = new Bucket(s.globalBurst, s.globalPerMinute, now); }
  /** May this viewer's command of this kind act now? Takes the tokens when it may. */
  check(user: string, role: ChatRole, kind: string, now: number): Verdict {
    const boss = role === 'owner' || role === 'moderator';
    if (!boss) {
      const cd = this.s.cooldownMs[kind] ?? 0;
      if (cd && now - (this.last.get(kind) ?? -Infinity) < cd) return { ok: false, why: 'cooldown' };
      let b = this.users.get(user);
      if (!b) { b = new Bucket(this.s.userBurst, this.s.userPerMinute, now); this.users.set(user, b); if (this.users.size > 5000) this.users.delete(this.users.keys().next().value!); }
      if (!b.take(now)) return { ok: false, why: 'user' };
      if (!this.global.take(now)) return { ok: false, why: 'global' };
    }
    this.last.set(kind, now);
    return { ok: true };
  }
}
