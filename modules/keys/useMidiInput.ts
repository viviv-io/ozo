// Web MIDI input for any synth page, from ozo's one global MIDI setting (midiHub.ts, midiSettings.ts): once MIDI is
// on, every page plays with no per-page switching. INPUT ONLY: it never opens or sends to a MIDI output.
// `scope` names the page for an optional per-synth channel override (off by default). `start()` switches the global
// setting on (the browser may ask once).
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { type MidiEvent, parseMidi } from 'theory';
import { type MidiDevice, type MidiSnapshot, type MidiState, midiHub, midiSupported } from './midiHub';

export type { MidiDevice, MidiState };
export { midiSupported };
export interface MidiInputStatus { state: MidiState; devices: MidiDevice[]; error?: string }

/** The global MIDI snapshot, live. */
export function useMidiSnapshot(): MidiSnapshot {
  const hub = midiHub();
  return useSyncExternalStore(hub.watch, hub.get, hub.get);
}

/** `onRaw` (optional) sees every message's bytes too, for what the shared parser leaves out (the pitch wheel). */
export function useMidiInput(onEvent: (ev: MidiEvent, deviceId: string) => void, onRaw?: (data: Uint8Array, deviceId: string) => void, opts: { scope?: string } = {}) {
  const handler = useRef(onEvent); handler.current = onEvent;
  const raw = useRef(onRaw); raw.current = onRaw;
  const snap = useMidiSnapshot();
  const { scope } = opts;
  useEffect(() => midiHub().listen((data, input) => {
    const ev = parseMidi(data);
    if (ev) handler.current(ev, input.id);
    raw.current?.(data, input.id);
  }, scope), [scope]);
  const start = useCallback(() => { void midiHub().enable(); }, []);
  const status: MidiInputStatus = { state: snap.state, devices: snap.devices, error: snap.error };
  return { status, start, settings: snap.settings };
}
