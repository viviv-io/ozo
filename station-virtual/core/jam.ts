// Jam on air (8 Dec 2026, the owner: "plug my midi controller in ... so I can jam with the stream"): the one message the
// cockpit's kekek sends a stream's page, checked here before the manager passes it on. Notes only: a note number, a
// velocity (0 is a release) and the sender's time in ms. Never device names, never sysex, never anything typed. Pure,
// no imports, so the manager core stays liftable and the page and the cockpit share the same shape.

export type JamQuantize = 0 | 8 | 16;
export type JamCurve = 'soft' | 'linear' | 'hard';
export const JAM_CURVES: readonly JamCurve[] = ['soft', 'linear', 'hard'];
/** Where the owner hears the jam: local = kekek interactive; stream = late speaker tap only; bus = neither (program-bus
 *  Hear it here already carries jam once — avoid doubling into speakers with Keys on stream). */
export type JamHear = 'local' | 'stream' | 'bus';
export const JAM_HEARS: readonly JamHear[] = ['local', 'stream', 'bus'];

export interface JamOpts {
  /** Out-of-key notes move to the nearest note of the station's scale. */
  snap: boolean;
  /** 0 off, 16 a sixteenth, 8 an eighth, on the stream's bar grid. */
  quantize: JamQuantize;
  curve: JamCurve;
  /** A wawaw preset name for the stream's jam voice (the page checks it against its list). */
  sound: string | null;
  /** Hear the jam locally (default), through the late speaker tap, or only on the program bus (no local / no tap). */
  hear: JamHear;
}
export interface JamNote {
  /** The sender's clock, ms (performance.timeOrigin + performance.now()). */
  t: number;
  /** MIDI note 0..127. */
  n: number;
  /** Velocity 1..127; 0 releases the note. */
  v: number;
}
export interface JamWire {
  /** Counts up per batch from one sender; a page drops a batch it has already seen. */
  seq: number;
  /** Who sent it (a random id per cockpit page), so two cockpits don't drop each other's batches. */
  from: string;
  /** When the batch left, sender clock (ms). */
  sent: number;
  /** On air: off means release everything now and play nothing. */
  armed: boolean;
  /** The Control spotlight (the keys overlay) may show. */
  show: boolean;
  /** All notes off on the stream, at once. */
  panic: boolean;
  opts: JamOpts;
  notes: JamNote[];
}
/** At most this many notes in one batch (a frame's worth is a handful). */
export const JAM_MAX_NOTES = 64;
export const JAM_DEFAULT_OPTS: JamOpts = { snap: true, quantize: 0, curve: 'linear', sound: null, hear: 'local' };

const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A jam batch read defensively (a POST body, or what the page receives): null when it isn't one. Bad notes are dropped,
 *  extra fields are left behind, and a batch is cut to JAM_MAX_NOTES. */
export function cleanJam(raw: unknown): JamWire | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const seq = int(r.seq, 0, Number.MAX_SAFE_INTEGER), sent = fin(r.sent);
  if (seq === null || sent === null) return null;
  const from = typeof r.from === 'string' && /^[a-z0-9]{1,16}$/.test(r.from) ? r.from : 'x';
  const o = (r.opts && typeof r.opts === 'object' ? r.opts : {}) as Record<string, unknown>;
  const q = o.quantize === 8 || o.quantize === 16 ? o.quantize : 0;
  const curve = JAM_CURVES.includes(o.curve as JamCurve) ? (o.curve as JamCurve) : 'linear';
  const sound = typeof o.sound === 'string' && /^[A-Za-z0-9 ]{1,32}$/.test(o.sound) ? o.sound : null;
  const hear = o.hear === 'stream' || o.hear === 'bus' ? o.hear : 'local';
  const notes: JamNote[] = [];
  if (Array.isArray(r.notes)) for (const x of r.notes.slice(0, JAM_MAX_NOTES)) {
    const e = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const t = fin(e.t), n = int(e.n, 0, 127), v = int(e.v, 0, 127);
    if (t !== null && n !== null && v !== null) notes.push({ t, n, v });
  }
  return {
    seq, from, sent, armed: r.armed === true, show: r.show === true, panic: r.panic === true,
    opts: { snap: o.snap !== false, quantize: q, curve, sound, hear }, notes,
  };
}
