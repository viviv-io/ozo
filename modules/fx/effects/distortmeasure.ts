// Test-only measurement for the distortion family (distort, drivefilter). Kept out of testkit.ts so the shared kit
// stays the lead's.
import type { EffectDef } from '../core';
import { BLOCK, SR, make, noise } from '../testkit';

/** Percent of one core from process CPU time (robust when the machine is loaded by other work). */
export function cpuTimePercent(def: EffectDef, values: Record<string, number>, seconds = 2): number {
  const d = make(def, values);
  const L = noise(BLOCK, 0.3, 3), R = noise(BLOCK, 0.3, 4);
  const blocks = Math.ceil((seconds * SR) / BLOCK);
  for (let b = 0; b < 200; b++) d.process(L, R, BLOCK);
  const t0 = process.cpuUsage();
  for (let b = 0; b < blocks; b++) d.process(L, R, BLOCK);
  const t = process.cpuUsage(t0);
  return ((t.user + t.system) / 1000 / (seconds * 1000)) * 100;
}
