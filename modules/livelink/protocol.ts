// Live link wire format: one small JSON object per UDP datagram on 127.0.0.1, both ways.
//   device -> ozo  {"v":1,"type":"live", tempo, playing, beat, sig:[n,d], scene, clip, selected, track, level:[l,r], ...}
//   ozo -> device  {"v":1,"type":"ack"}            (once a second while the device is heard: the device shows "linked")
//                  {"v":1,"type":"note", pitch, velocity}   (velocity 0 is a note off)
//                  {"v":1,"type":"panic"}          (every note off)
// Pure functions only: the server half (index.ts) and the tests use them.

export interface LiveState {
  /** Beats per minute. */
  tempo: number;
  playing: boolean;
  /** Song position in beats (quarter notes) when the datagram was sent. */
  beat: number;
  /** Time signature, numerator and denominator. */
  sig: [number, number];
  /** Selected scene's name, the clip playing on the device's track, the highlighted clip, the device's track. */
  scene: string;
  clip: string;
  selected: string;
  track: string;
  /** The device's track output meter, left and right, 0..1. */
  level: [number, number];
  /** The device's own version, for later changes to the format. */
  device: string;
}

export const EMPTY: LiveState = { tempo: 120, playing: false, beat: 0, sig: [4, 4], scene: '', clip: '', selected: '', track: '', level: [0, 0], device: '' };

const n = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const s = (v: unknown) => (typeof v === 'string' ? v.slice(0, 120) : '');

/** Reads a device datagram; null when it is not one (wrong shape, too big, not JSON). Fields are clamped. */
export function parseLive(buf: Uint8Array | string): LiveState | null {
  const text = typeof buf === 'string' ? buf : new TextDecoder().decode(buf);
  if (text.length > 4096) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || o.type !== 'live') return null;
  const sig = Array.isArray(o.sig) ? o.sig : [];
  const level = Array.isArray(o.level) ? o.level : [];
  return {
    tempo: n(o.tempo, 120, 20, 999), playing: Boolean(o.playing), beat: n(o.beat, 0, -1e6, 1e7),
    sig: [n(sig[0], 4, 1, 99), n(sig[1], 4, 1, 99)], scene: s(o.scene), clip: s(o.clip), selected: s(o.selected), track: s(o.track),
    level: [n(level[0], 0, 0, 1), n(level[1], 0, 0, 1)], device: s(o.device),
  };
}

export interface NoteOut { pitch: number; velocity: number }

/** A note for the device, or null when it is out of range. */
export function noteMessage(pitch: unknown, velocity: unknown): string | null {
  if (typeof pitch !== 'number' || !Number.isInteger(pitch) || pitch < 0 || pitch > 127) return null;
  const v = typeof velocity === 'number' && Number.isFinite(velocity) ? Math.round(Math.min(127, Math.max(0, velocity))) : 100;
  return JSON.stringify({ v: 1, type: 'note', pitch, velocity: v });
}

export const ACK = JSON.stringify({ v: 1, type: 'ack' });
export const PANIC = JSON.stringify({ v: 1, type: 'panic' });

/** Where the song is now, from the last datagram: beats move on at the tempo while Live plays. */
export function beatAt(st: LiveState, receivedAt: number, now: number): number {
  return st.playing ? st.beat + ((now - receivedAt) / 60000) * st.tempo : st.beat;
}

/** The short status line: "Live linked · 140 bpm". */
export function chipText(linked: boolean, st: LiveState): string {
  if (!linked) return 'Live not linked';
  const bpm = Math.round(st.tempo * 100) / 100;
  return `Live linked · ${bpm} bpm${st.playing ? '' : ' · stopped'}`;
}

export const DEFAULT_PORT = 47141;
const LOOP = /^(127(\.\d{1,3}){3}|::1|::ffff:127(\.\d{1,3}){3}|localhost)$/i;
/** The link only ever talks to this machine. */
export const isLoopback = (host: string) => LOOP.test(host.replace(/^\[|\]$/g, ''));
