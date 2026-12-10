// "Hear it here": the output's own sound to this machine's speakers (the capture and the meters get it either way).
// On by default and saved per machine (localStorage). It is also the sound path the quick stream script captures
// through BlackHole. The station's own window can start with it off (station.json "monitor": false, passed as
// #/broadcast?monitor=0), which only applies until a choice is saved on that machine.
//
// Ramp constants follow labs MixGraph (source→bus→master click-safe setTargetAtTime), not a bare gain jump.
import { MIX_RAMP, MIX_RAMP_MUTE, rampGain } from '../../../modules/streams/mixRamp';

export const MONITOR_KEY = 'ozo.broadcast:monitor';
export const MONITOR_LEVEL = 0.8;
/** Click-free Hear on (MixGraph default τ). */
export const MONITOR_RAMP = MIX_RAMP;
/** Faster Hear off when switching to backup listen. */
export const MONITOR_RAMP_OFF = MIX_RAMP_MUTE;

/** The monitor at start: a saved choice wins, then the window's ?monitor=0|1, then on. */
export function monitorDefault(hashQuery: string, stored: string | null): boolean {
  if (stored === '1' || stored === '0') return stored === '1';
  const q = new URLSearchParams(hashQuery).get('monitor');
  if (q === '1' || q === '0') return q === '1';
  return true;
}

/** Turns the monitor gain on or off without a click: MixGraph-style exponential ramp, never a jump. */
export function applyMonitor(gain: Pick<AudioParam, 'setTargetAtTime'>, now: number, on: boolean) {
  rampGain(gain, on ? MONITOR_LEVEL : 0, now, on ? MONITOR_RAMP : MONITOR_RAMP_OFF);
}
