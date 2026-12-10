// Click-safe AudioParam ramps for Streams / Hear / backup switching.
// Copied from labs ozo/1.0 demo MixGraph (`demo-shell/temp/daw/graph.ts` ramp()) —
// setTargetAtTime, never a bare `.value =` jump on a live path.

/** Default MixGraph fader time constant (seconds). */
export const MIX_RAMP = 0.02;
/** Faster mute/solo / Hear off (labs applySoloMute). */
export const MIX_RAMP_MUTE = 0.01;

/** Labs MixGraph-style exponential approach. Safe no-op if setTargetAtTime is missing. */
export function rampGain(
  param: Pick<AudioParam, 'setTargetAtTime'> | null | undefined,
  value: number,
  now: number,
  timeConstant = MIX_RAMP,
): void {
  if (!param) return;
  const v = Math.min(1, Math.max(0, value));
  const t = Math.max(0.001, timeConstant);
  try {
    param.setTargetAtTime(v, now, t);
  } catch {
    /* AudioParam may be closed with the context */
  }
}
