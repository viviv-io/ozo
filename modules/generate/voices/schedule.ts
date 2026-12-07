// Note bookkeeping for one part, against Generate's clock. Every note-on gets its note-off: offs are queued and handed
// to the engine in time order as the scheduler's horizon reaches them; a cap keeps the part's voice count down (the
// oldest note is released first, with its envelope, so nothing clicks); releaseAll at a bar line leaves nothing held.
// Pure: the engine is anything with timed noteOn/noteOff, so tests run it on a fake.

export interface TimedEngine {
  noteOnAt(note: number, velocity: number, t: number): void;
  noteOffAt(note: number, t: number): void;
}

interface Held { note: number; on: number; off: number | null }

export class PartPlayer {
  private held: Held[] = [];
  /** Engine calls so far (tests and the state's voice count). */
  ons = 0;
  offs = 0;

  constructor(private engine: TimedEngine, public cap: number) {}

  /** A note of known length: on at t, off at t + dur (sent once the horizon reaches it). */
  play(note: number, velocity: number, t: number, dur: number): void {
    this.hold(note, velocity, t);
    const h = this.held[this.held.length - 1];
    if (h && h.note === note && h.on === t) h.off = t + Math.max(0.01, dur);
  }

  /** A note held until release() or releaseAll(). */
  hold(note: number, velocity: number, t: number): void {
    this.flush(t);
    // The same note again: end the old one first (engines retrigger in place, but the bookkeeping stays one-to-one).
    const same = this.held.find((h) => h.note === note);
    if (same) this.end(same, t);
    while (this.sounding(t).length >= Math.max(1, this.cap)) this.end(this.sounding(t)[0]!, t);
    this.engine.noteOnAt(note, velocity, t);
    this.ons++;
    this.held.push({ note, on: t, off: null });
  }

  release(note: number, t: number): void {
    this.flush(t);
    const h = this.held.find((x) => x.note === note);
    if (h) this.end(h, t);
  }

  /** Every note off at t (a voice or genre switch on a bar line). Queued offs later than t are pulled forward. */
  releaseAll(t: number): void {
    this.flush(t);
    for (const h of [...this.held]) this.end(h, t);
  }

  /** Hand the engine every queued off before `horizon`, in time order. Call from the scheduler's pump. */
  pump(horizon: number): void { this.flush(horizon); }

  /** Notes on at t and not yet released. */
  sounding(t: number): Held[] { return this.held.filter((h) => h.on <= t && (h.off === null || h.off > t)); }
  get pending(): number { return this.held.length; }

  private flush(upTo: number): void {
    const due = this.held.filter((h) => h.off !== null && h.off <= upTo).sort((a, b) => a.off! - b.off!);
    for (const h of due) this.end(h, h.off!);
  }

  private end(h: Held, t: number): void {
    const i = this.held.indexOf(h);
    if (i < 0) return;
    this.held.splice(i, 1);
    this.engine.noteOffAt(h.note, Math.max(h.on, Math.min(t, h.off ?? t)));
    this.offs++;
  }
}
