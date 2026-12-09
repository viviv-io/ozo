// Jam monitor: hear yourself at interactive latency while on air, without doubling through "Hear it here".
// Local kekek (jamSound, latencyHint interactive) is the monitor. The stream still gets the notes for the audience;
// when hear is "local" the stream keeps jam out of its speaker monitor so a late loopback does not stack on top.
// hear "bus": program-bus Hear it here is on — jam stays in capture only (no local voice, no speaker tap).
import type { JamHear } from '../../station-virtual/core/jam';

export type { JamHear };

/** Play the local jam voice only while hear is local (not stream, not bus). */
export function localVoiceOn(_armed: boolean, hear: JamHear): boolean {
  return hear === 'local';
}

/** Feed the stream page's jam strip into the late speaker tap only when hear is stream (not when program bus already plays the mix). */
export function jamToSpeakers(hear: JamHear): boolean {
  return hear === 'stream';
}

/** Normalise a wire or prefs value; missing or unknown → local (the low-latency default). */
export function readHear(v: unknown): JamHear {
  return v === 'stream' || v === 'bus' ? v : 'local';
}
