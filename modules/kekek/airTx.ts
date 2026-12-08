// Jam on air, the cockpit's half: kekek's notes, batched at most once per animation frame, posted in order (one batch
// in flight at a time; what comes meanwhile goes in the next) to each running stream through ozo's loopback route
// POST /api/streams/<id>/jam, which the stream manager passes to the stream's page over its socket. Each note carries
// its own time, so the page can space them as played. Disarm and Panic go out at once (no frame wait); a closing tab
// sends a last "off air, panic" with keepalive; while any note is held a small beat goes out every BEAT_MS so the page
// can tell a cockpit that died (it releases after IDLE_MS). Notes only: no device names, nothing else from a device.
// The relay registry: the cockpit attaches a sender while it is open, and kekek shows its On air controls only then.
import { JAM_DEFAULT_OPTS, JAM_MAX_NOTES, type JamNote, type JamOpts, type JamWire } from '../../station-virtual/core/jam';
import { localVoiceOn } from './jamMonitor';
import { jamLocalEnabled } from './jamSound';

export const BEAT_MS = 400;

export interface TxDeps {
  /** POST JSON; resolves true when the stream took it. keepalive: the tab is closing. */
  post(path: string, body: JamWire, keepalive?: boolean): Promise<boolean>;
  /** The running streams to play on. */
  targets(): string[];
  /** The clock notes are stamped with (ms): performance.timeOrigin + performance.now() in a page. */
  now(): number;
  /** Runs cb at the next animation frame. */
  frame(cb: () => void): void;
}

const rid = () => Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, '') || 'k';

export class JamSender {
  readonly from = rid();
  armed = false;
  show = false;
  opts: JamOpts = { ...JAM_DEFAULT_OPTS };
  /** How the last batch went: streams that took it, of how many. */
  reach = { ok: 0, of: 0 };
  private queue: JamNote[] = [];
  private seq = 0;
  private inflight = false;
  private again = false;
  private scheduled = false;
  private panicNext = false;
  private dirty = false;
  private held = new Set<number>();
  private lastSent = -Infinity;
  private subs = new Set<() => void>();
  private v = 0;

  constructor(private d: TxDeps) {}

  subscribe = (f: () => void): (() => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  version = (): number => this.v;
  private changed() { this.v++; for (const f of [...this.subs]) f(); }

  /** A note played (velocity 0..1). Nothing goes out while off air. */
  noteOn(n: number, vel: number): void {
    if (!this.armed || !Number.isInteger(n) || n < 0 || n > 127) return;
    this.queue.push({ t: this.d.now(), n, v: Math.max(1, Math.min(127, Math.round(vel * 127))) });
    this.held.add(n);
    this.schedule();
  }
  noteOff(n: number): void {
    if (!this.held.delete(n) || !this.armed) return;
    this.queue.push({ t: this.d.now(), n, v: 0 });
    this.schedule();
  }
  /** On air or off. Off releases every note on the stream at once. */
  arm(on: boolean): void {
    if (this.armed === on) return;
    this.armed = on; this.held.clear(); this.queue = [];
    if (!on) this.panicNext = true;
    this.syncLocalVoice();
    this.dirty = true; this.changed();
    void this.flush();
  }
  /** All notes off on the stream, now. */
  panic(): void { this.held.clear(); this.queue = []; this.panicNext = true; this.dirty = true; void this.flush(); }
  setShow(on: boolean): void { if (this.show === on) return; this.show = on; this.dirty = true; this.changed(); this.schedule(); }
  setOpts(p: Partial<JamOpts>): void {
    this.opts = { ...this.opts, ...p };
    this.syncLocalVoice();
    this.dirty = true; this.changed(); this.schedule();
  }
  /** Local kekek voice follows hear: on while off air or hear=local; muted when on air with hear=stream. */
  syncLocalVoice(): void { jamLocalEnabled(localVoiceOn(this.armed, this.opts.hear)); }

  /** Call every ~100 ms: while a note is held, a beat goes out every BEAT_MS (the page's dead-cockpit check). */
  beat(): void { if (this.armed && this.held.size && this.d.now() - this.lastSent >= BEAT_MS) { this.dirty = true; this.schedule(); } }

  /** The tab is closing: off air and panic, sent with keepalive so it leaves even as the page goes. */
  closing(): void {
    if (!this.armed && !this.held.size) return;
    this.armed = false; this.held.clear(); this.queue = [];
    const b = this.batch(true);
    for (const id of this.d.targets()) void this.d.post(`/api/streams/${encodeURIComponent(id)}/jam`, b, true);
  }

  private batch(panic: boolean): JamWire {
    return { seq: ++this.seq, from: this.from, sent: this.d.now(), armed: this.armed, show: this.show, panic, opts: { ...this.opts }, notes: this.queue.splice(0, JAM_MAX_NOTES) };
  }
  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    this.d.frame(() => { this.scheduled = false; void this.flush(); });
  }
  /** Sends what is waiting as one batch to every running stream; one batch in flight at a time, so they arrive in order. */
  async flush(): Promise<void> {
    if (this.inflight) { this.again = true; return; }
    if (!this.queue.length && !this.panicNext && !this.dirty) return;
    const b = this.batch(this.panicNext);
    this.panicNext = false; this.dirty = false;
    this.inflight = true; this.lastSent = this.d.now();
    const ids = this.d.targets();
    try {
      const got = await Promise.all(ids.map((id) => this.d.post(`/api/streams/${encodeURIComponent(id)}/jam`, b).catch(() => false)));
      const ok = got.filter(Boolean).length;
      if (ok !== this.reach.ok || ids.length !== this.reach.of) { this.reach = { ok, of: ids.length }; this.changed(); }
    } finally { this.inflight = false; }
    if (this.again || this.queue.length || this.panicNext) { this.again = false; await this.flush(); }
  }
}

// ---------- the relay registry: which sender kekek plays through (the cockpit's, while it is open) ----------
type Reg = { sender: JamSender | null; subs: Set<() => void>; v: number };
const G = globalThis as unknown as { __ozoJamRelay?: Reg };
const reg: Reg = (G.__ozoJamRelay ??= { sender: null, subs: new Set(), v: 0 });
const bump = () => { reg.v++; for (const f of [...reg.subs]) f(); };
export const jamRelay = {
  get: (): JamSender | null => reg.sender,
  /** The cockpit's sender; returns a detach that takes it off air first. */
  attach(s: JamSender): () => void {
    if (reg.sender && reg.sender !== s) reg.sender.arm(false);
    reg.sender = s; s.syncLocalVoice(); bump();
    return () => {
      if (reg.sender === s) {
        s.arm(false);
        reg.sender = null;
        jamLocalEnabled(true); // cockpit left: local voice is the only path again
        bump();
      }
    };
  },
  subscribe(f: () => void): () => void { reg.subs.add(f); return () => { reg.subs.delete(f); }; },
  version: (): number => reg.v,
};
