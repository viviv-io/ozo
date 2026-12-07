// Taps: where capture and recording take sound from. Channels and buses in the shared context are tapped through the
// router; sound that lives in its own AudioContext (the broadcast stream mix) registers a MediaStream here, so a
// MediaStream is the one currency every tap offers.
export interface TapInfo { id: string; label: string; kind: 'channel' | 'bus' | 'external'; stream(): MediaStream }

const G = globalThis as unknown as { __ozoTaps?: { taps: Map<string, TapInfo>; subs: Set<() => void> } };
const reg = (G.__ozoTaps ??= { taps: new Map(), subs: new Set() });

/** Register a tap for sound outside the shared context. Returns the unregister function. */
export function registerTap(id: string, label: string, stream: () => MediaStream): () => void {
  reg.taps.set(id, { id, label, kind: 'external', stream });
  reg.subs.forEach((f) => f());
  return () => { if (reg.taps.get(id)?.stream === stream) { reg.taps.delete(id); reg.subs.forEach((f) => f()); } };
}
export function externalTaps(): TapInfo[] { return [...reg.taps.values()]; }
export function subscribeTaps(f: () => void): () => void { reg.subs.add(f); return () => { reg.subs.delete(f); }; }
export function notifyTaps(): void { reg.subs.forEach((f) => f()); }
