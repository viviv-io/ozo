// Jam monitor: hear yourself at interactive latency while on air, without doubling through "Hear it here".
// Local kekek (jamSound, latencyHint interactive) is the monitor. The stream still gets the notes for the audience;
// when hear is "local" the stream keeps jam out of its speaker monitor so a late loopback does not stack on top.
import type { JamHear } from '../../station-virtual/core/jam';

export type { JamHear };

/** Play the local jam voice only while Hear Here is on (hear=local). Off air and on air share one switch so the
 *  Mixer “Hear Here” pill matches the audible monitor (8 Dec 2026: off meant silent, on must be interactive). */
export function localVoiceOn(_armed: boolean, hear: JamHear): boolean {
  return hear === 'local';
}

/** Feed the stream page's jam strip into Hear-it-here speakers only when hear is stream. */
export function jamToSpeakers(hear: JamHear): boolean {
  return hear === 'stream';
}

/** Normalise a wire or prefs value; missing or unknown → local (the low-latency default). */
export function readHear(v: unknown): JamHear {
  return v === 'stream' ? 'stream' : 'local';
}
