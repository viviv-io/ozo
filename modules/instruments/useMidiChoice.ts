// MIDI in for an Instruments or synth-demo page: now just the global MIDI setting (modules/keys/midiHub.ts), so a
// page never needs MIDI switched on by itself. Kept as a name so pages read the same; `scope` gives the page an
// optional channel override (off by default). The old per-page memory (midiChoice.ts) is migrated by midiSettings.ts.
import type { MidiEvent } from 'theory';
import { useMidiInput } from '../keys/useMidiInput';

export function useMidiChoice(onEvent: (ev: MidiEvent, deviceId: string) => void, onRaw?: (data: Uint8Array, deviceId: string) => void, scope?: string) {
  return useMidiInput(onEvent, onRaw, { scope });
}
