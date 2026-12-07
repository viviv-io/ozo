// Minimal helpers that features.ts imports (same signatures as iris-lab's color.ts).
export function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}
export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
