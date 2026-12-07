// A chat source for tests and the dashboard's "test chat": push one message, or fake a crowd (a rate a minute, a number
// of distinct chatters, some emoji and some commands). Deterministic: a seeded random and tick(now) drive it.
import { userHash, type ChatKind, type ChatMessage, type ChatRole, type ChatSource, type SourceStatus } from './types';

export function seeded(seed = 1): () => number {
  let a = seed >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export interface Crowd { rate: number; chatters: number; emoji: number; commands: number }
const CHAT = ['nice', 'this is lovely', 'hello from here', 'what is this track', 'vibes', 'ok', 'love the visuals'];
const EMOJI = ['🔥', '🌙', '💜', '✨', '🎉', '🔥🔥', '🌊'];
const CMDS = ['!vibe drive', '!vibe calm', '!vibe steady', '!next', '!vote 1', '!vote 2', '!vote 3', '!look aurora', '!vowel o'];

export class MockSource implements ChatSource {
  readonly name = 'test chat';
  private on: ((m: ChatMessage) => void) | null = null;
  private n = 0;
  private acc = 0;
  private last: number | null = null;
  crowd: Crowd = { rate: 0, chatters: 0, emoji: 0.25, commands: 0.15 };
  constructor(private now: () => number = Date.now, private rand = seeded(7)) {}
  start(on: (m: ChatMessage) => void) { this.on = on; }
  stop() { this.on = null; }
  status(): SourceStatus { return { name: this.name, on: Boolean(this.on), why: this.crowd.rate ? `simulating ${this.crowd.rate}/min from ${this.crowd.chatters} chatters` : 'type below to try it', mode: 'simulator' }; }

  /** One message; `user` is a made-up id, hashed like a real one would be. */
  push(text: string, o: { user?: string; kind?: ChatKind; role?: ChatRole; at?: number; name?: string } = {}): ChatMessage {
    const m: ChatMessage = { id: `sim-${++this.n}`, at: o.at ?? this.now(), userHash: userHash('test-chat', o.user ?? 'tester'), text, kind: o.kind ?? 'text', role: o.role ?? 'viewer', platform: 'sim', ...(o.name ? { name: o.name } : {}) };
    this.on?.(m);
    return m;
  }
  setCrowd(c: Partial<Crowd>) {
    this.crowd = { ...this.crowd, ...c };
    this.crowd.rate = Math.max(0, Math.min(2000, Number(this.crowd.rate) || 0));
    this.crowd.chatters = Math.max(0, Math.min(5000, Math.round(Number(this.crowd.chatters) || 0)));
  }
  /** Emit the crowd's messages since the last tick. */
  tick(now = this.now()) {
    const dt = this.last === null ? 0 : Math.max(0, Math.min(10_000, now - this.last)); this.last = now;
    const c = this.crowd; if (!c.rate || !c.chatters) return;
    this.acc += (c.rate * dt) / 60_000;
    while (this.acc >= 1) {
      this.acc -= 1;
      const u = `u${String(Math.floor(this.rand() * c.chatters)).padStart(7, '0')}`;
      const r = this.rand();
      const text = r < c.commands ? CMDS[Math.floor(this.rand() * CMDS.length)] : r < c.commands + c.emoji ? EMOJI[Math.floor(this.rand() * EMOJI.length)] : CHAT[Math.floor(this.rand() * CHAT.length)];
      this.push(text, { user: u, at: now });
    }
  }
}
