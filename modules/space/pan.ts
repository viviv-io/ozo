// Pure pan maths for the Space module (no audio, so the tests run in Bun): per-voice spread, a drum kit's pan map,
// tracker channel pans, the mid/side and equal-power laws.

/** Equal-power gains [left, right] for a pan -1..1 (-3 dB each in the centre). */
export function equalPower(pan: number): [number, number] {
  const a = ((Math.min(1, Math.max(-1, pan)) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

/**
 * Where a voice sits, -1..1. `mode` (SPREAD_MODES): 0 alternate (slot parity, L then R, widening with the slot),
 * 1 round-robin (slots spread evenly across the field), 2 pitch (low notes left, high right, like sitting at a piano),
 * 3 centre. `spread` 0..1 scales it; notes below `lowNote` (MIDI) stay centred whatever the mode, so bass never wanders.
 */
export function voicePan(mode: number, slot: number, note: number, slots: number, spread: number, lowNote = 40): number {
  if (spread <= 0 || mode === 3 || note < lowNote) return 0;
  let p: number;
  if (mode === 0) p = (slot % 2 === 0 ? -1 : 1) * (0.45 + 0.55 * ((Math.floor(slot / 2) % 3) / 2));
  else if (mode === 1) p = slots <= 1 ? 0 : (((slot * 5) % slots) / (slots - 1)) * 2 - 1;
  else p = Math.max(-1, Math.min(1, (note - 64) / 24));
  // Fade in the spread over the octave above lowNote, so the field widens with pitch.
  const fade = Math.min(1, (note - lowNote) / 12);
  return Math.max(-1, Math.min(1, p * spread * fade));
}

/** A real kit, seen from the drummer's stool: hi-hat left, ride and floor tom right; kick and snare centre.
 *  The audience view mirrors it. Values are -1..1 before `spread`. */
export const DRUMMER_VIEW: Readonly<Record<string, number>> = {
  kick: 0, snare: 0.04, clap: 0.08, rim: 0.06, chh: -0.42, ohh: -0.38, tomH: -0.22, tomM: 0.12, tomL: 0.5,
  cow: -0.3, crash: -0.62, ride: 0.6, tex: 0.3,
};

/** Kit pans for a view (KIT_VIEWS: 0 off, 1 drummer, 2 audience), or null to keep the kit's own pans. The kick
 *  always stays at 0. `spread` 0..1.5 scales the map. */
export function kitPans(view: number, spread = 1): Record<string, number> | null {
  if (view !== 1 && view !== 2) return null;
  const s = view === 2 ? -1 : 1;
  return Object.fromEntries(Object.entries(DRUMMER_VIEW).map(([k, v]) => [k, k === 'kick' ? 0 : Math.max(-1, Math.min(1, v * s * spread))]));
}

/** Tracker channel pans (TRACKER_PANS): 0 soft modern spread, 1 hard LRRL like an Amiga, 2 half LRRL, 3 centre. */
export function trackerPans(mode: number, channels: number): number[] {
  return Array.from({ length: channels }, (_, i) => {
    const lrrl = (i % 4 === 0 || i % 4 === 3) ? -1 : 1;
    if (mode === 1) return lrrl;
    if (mode === 2) return lrrl * 0.5;
    if (mode === 3) return 0;
    return channels <= 1 ? 0 : (((i * 3) % channels) / (channels - 1) - 0.5) * 0.7;
  });
}

/** Mid/side width on one stereo sample: width 0 is mono, 1 unchanged, 2 double the side. */
export function msWidth(l: number, r: number, width: number): [number, number] {
  const m = (l + r) / 2, s = ((l - r) / 2) * width;
  return [m + s, m - s];
}
