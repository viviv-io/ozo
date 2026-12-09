// MIDI into the instruments: the theory package's parser for keys, the pedal and all-notes-off, plus the pitch wheel
// (14-bit, centre 8192) and the mod wheel (CC 1), which the shared parser leaves out. Input only: nothing is sent to a device.
import { type MidiEvent, parseMidi } from 'theory';

export type InstrumentMidi = MidiEvent | { kind: 'bend'; semis: number; channel: number } | { kind: 'wheel'; value: number; channel: number };

/** Pitch wheel bytes (LSB, MSB) to semitones over a +/- `range` bend. Centre is exactly 0; full up is +range. */
export function bendSemis(lsb: number, msb: number, range = 2): number {
  const v = ((msb & 0x7f) << 7) | (lsb & 0x7f);
  const d = v - 8192;
  return d === 0 ? 0 : (d > 0 ? d / 8191 : d / 8192) * range;
}

export function mapMidi(data: ArrayLike<number>, range = 2): InstrumentMidi | null {
  const status = data[0] ?? 0;
  if ((status & 0xf0) === 0xe0) return { kind: 'bend', semis: bendSemis(data[1] ?? 0, data[2] ?? 0x40, range), channel: status & 0x0f };
  // The mod wheel (CC 1). Other controllers stay with MIDI learn.
  if ((status & 0xf0) === 0xb0 && (data[1] ?? 0) === 1) return { kind: 'wheel', value: Math.min(1, Math.max(0, (data[2] ?? 0) / 127)), channel: status & 0x0f };
  return parseMidi(data);
}
