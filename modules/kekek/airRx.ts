// Jam on air, the stream page's half (pure: no audio, no DOM). It takes the cockpit's note batches (cleanJam's shape)
// and works out what the jam voice plays and when:
//  - timing: each note carries the sender's time; the page maps it onto its own clock with the smallest delay seen
//    lately (the loopback trip with no queueing) plus a fixed LOOKAHEAD, so notes keep their spacing however the
//    batches arrive. A note that comes later than that plays at once;
//  - order: batches from one sender are taken once, in order (an old or repeated seq is dropped);
//  - snap to key (the station's scale), quantize to the stream's bar grid (a note's release moves with it), velocity
//    curve;
//  - safety: a hard cap of MAX_VOICES sounding notes (the oldest is released for a new one), panic and disarm release
//    everything at once, and held notes with no word from the cockpit for IDLE_MS are released (a cockpit that died).
import { JAM_DEFAULT_OPTS, type JamOpts, type JamWire } from '../../station-virtual/core/jam';
import { quantizeAt, snapToKey, velocityCurve, type Grid } from './jamMath';

/** The fixed delay every note is scheduled at, past the quickest trip seen (ms). */
export const LOOKAHEAD_MS = 40;
/** Simultaneous jam notes on the stream, at most. */
export const MAX_VOICES = 8;
/** Held notes are released when the cockpit has said nothing for this long (it sends a beat every 400 ms while any is held). */
export const IDLE_MS = 1500;
/** How long the trip estimate remembers (ms). */
const WINDOW_MS = 5000;
/** A release never comes sooner than this after its note (ms). */
const MIN_NOTE_MS = 20;

export type JamAction =
  | { kind: 'on'; note: number; vel: number; at: number }
  | { kind: 'off'; note: number; at: number }
  | { kind: 'all-off'; at: number };

export interface RxEnv {
  /** The page's clock now (ms, the same clock as arrivals). */
  now: number;
  /** The station's scale now (pitch classes), or null when the page doesn't know it (no snapping then). */
  keyPcs: readonly number[] | null;
  /** The stream's bar grid in the page's ms clock, or null (no quantizing then). */
  grid: Grid | null;
}

interface Sounding { note: number; at: number; shift: number; seq: number }

export class JamRx {
  armed = false;
  show = false;
  opts: JamOpts = { ...JAM_DEFAULT_OPTS };
  /** The page's time of the last batch, and of the last note on or off (the overlay fades from it). */
  lastWord = -Infinity;
  lastNote = -Infinity;
  private seen = new Map<string, number>();
  private trips: [number, number][] = [];
  /** Input note → what sounds for it. */
  private sounding = new Map<number, Sounding>();
  private count = 0;

  /** The delay now added to a sender time to reach the page's clock (before the lookahead), or null before any batch. */
  offset(): number | null { return this.trips.length ? Math.min(...this.trips.map((x) => x[1])) : null; }

  receive(w: JamWire, arrival: number, env: RxEnv): JamAction[] {
    const last = this.seen.get(w.from);
    if (last !== undefined && w.seq <= last) return [];
    this.seen.set(w.from, w.seq);
    this.lastWord = arrival;
    this.trips.push([arrival, arrival - w.sent]);
    while (this.trips.length > 1 && this.trips[0]![0] < arrival - WINDOW_MS) this.trips.shift();
    const off = this.offset()!;
    this.opts = { ...w.opts }; this.show = w.show;
    const out: JamAction[] = [];
    const wasArmed = this.armed; this.armed = w.armed;
    if (w.panic || (wasArmed && !w.armed)) { out.push(...this.release(env.now)); }
    if (!w.armed) return out;
    const earliest = env.now + 1;
    for (const e of [...w.notes].sort((a, b) => a.t - b.t)) {
      const local = e.t + off + LOOKAHEAD_MS;
      if (e.v > 0) out.push(...this.on(e.n, e.v, local, earliest, env));
      else out.push(...this.off(e.n, local, earliest));
    }
    return out;
  }

  private on(input: number, v: number, local: number, earliest: number, env: RxEnv): JamAction[] {
    const out: JamAction[] = [];
    const note = this.opts.snap && env.keyPcs ? snapToKey(input, env.keyPcs) : input;
    const at = quantizeAt(local, env.grid, this.opts.quantize, earliest);
    const vel = velocityCurve(v / 127, this.opts.curve);
    // the same key again, or another key snapped onto the same note: release that first
    for (const [k, s] of [...this.sounding]) if (k === input || s.note === note) { out.push({ kind: 'off', note: s.note, at }); this.sounding.delete(k); }
    // the voice cap: the oldest note gives way
    while (this.sounding.size >= MAX_VOICES) {
      let oldest: [number, Sounding] | null = null;
      for (const x of this.sounding) if (!oldest || x[1].seq < oldest[1].seq) oldest = x;
      out.push({ kind: 'off', note: oldest![1].note, at }); this.sounding.delete(oldest![0]);
    }
    this.sounding.set(input, { note, at, shift: at - local, seq: ++this.count });
    this.lastNote = Math.max(this.lastNote, at);
    out.push({ kind: 'on', note, vel, at });
    return out;
  }

  private off(input: number, local: number, earliest: number): JamAction[] {
    const s = this.sounding.get(input);
    if (!s) return [];
    this.sounding.delete(input);
    const at = Math.max(local + s.shift, s.at + MIN_NOTE_MS, earliest);
    this.lastNote = Math.max(this.lastNote, at);
    return [{ kind: 'off', note: s.note, at }];
  }

  private release(now: number): JamAction[] {
    this.sounding.clear();
    this.lastNote = Math.max(this.lastNote, now);
    return [{ kind: 'all-off', at: now }];
  }

  /** Every frame (or so): held notes with no word from the cockpit for IDLE_MS are released. */
  tick(now: number): JamAction[] {
    if (this.sounding.size && now - this.lastWord > IDLE_MS) return this.release(now);
    return [];
  }

  /** The tab, the page or the stream is going: release everything. */
  panic(now: number): JamAction[] { return this.release(now); }

  /** The notes sounding now (output notes, after snapping), lowest first, for the keys overlay. */
  held(): number[] { return [...new Set([...this.sounding.values()].map((s) => s.note))].sort((a, b) => a - b); }
}
