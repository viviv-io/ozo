// "Hear it here": the output's own sound to this machine's speakers (the capture and the meters get it either way).
// On by default and saved per machine (localStorage). It is also the sound path the quick stream script captures
// through BlackHole. The station's own window can start with it off (station.json "monitor": false, passed as
// #/broadcast?monitor=0), which only applies until a choice is saved on that machine.
export const MONITOR_KEY = 'ozo.broadcast:monitor';
export const MONITOR_LEVEL = 0.8;
/** The time constant of the click-free ramp when the monitor turns on or off (seconds). */
export const MONITOR_RAMP = 0.05;

/** The monitor at start: a saved choice wins, then the window's ?monitor=0|1, then on. */
export function monitorDefault(hashQuery: string, stored: string | null): boolean {
  if (stored === '1' || stored === '0') return stored === '1';
  const q = new URLSearchParams(hashQuery).get('monitor');
  if (q === '1' || q === '0') return q === '1';
  return true;
}

/** Turns the monitor gain on or off without a click: a short exponential ramp, never a jump. */
export function applyMonitor(gain: Pick<AudioParam, 'setTargetAtTime'>, now: number, on: boolean) {
  gain.setTargetAtTime(on ? MONITOR_LEVEL : 0, now, MONITOR_RAMP);
}
