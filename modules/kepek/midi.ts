// kepek to a Standard MIDI File: one channel per engine (in order of first use), tempo from the state. Uses the
// capture module's writer, so the file reads back with the same reader.
import { type TimedMidi, encodeMidi } from '../capture/core/midi';
import { renderSong } from './song';
import { type KepekState, MOTION_TARGET, type WellNote } from './well';

export function notesToMidi(notes: readonly WellNote[], bpm: number, name = 'welew'): Uint8Array {
  const chans = new Map<string, number>();
  const ev: TimedMidi[] = [];
  const sec = (b: number) => (b * 60) / bpm;
  for (const n of notes) {
    if (n.target === MOTION_TARGET) continue; // visual events are not MIDI notes
    if (!chans.has(n.target)) chans.set(n.target, Math.min(15, chans.size >= 9 ? chans.size + 1 : chans.size)); // skip channel 10
    const ch = chans.get(n.target)!;
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
    ev.push({ t: sec(n.beat), data: Uint8Array.of(0x90 | ch, n.note, vel) });
    ev.push({ t: sec(n.beat + n.dur), data: Uint8Array.of(0x80 | ch, n.note, 0) });
  }
  ev.sort((a, b) => a.t - b.t || (a.data[0]! & 0xf0) - (b.data[0]! & 0xf0));
  return encodeMidi(ev, { bpm, name });
}

/** The first `bars` bars (4/4) of a state, rendered offline from its seed. */
export function kepekMidi(state: KepekState, bars: number, name = 'welew'): Uint8Array {
  return notesToMidi(renderSong(state, bars * 4), state.bpm, name);
}
