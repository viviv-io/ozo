// ozo fork (the stream cockpit, 8 Dec 2026): the flow engine's short pitched parts, each switchable on its own. An
// off part plays nothing (no oscillator starts); the random draws still happen, so the rest of the music is the same.
export const FLOW_PARTS = ['pluck', 'rim', 'chime', 'stab'] as const;
export type FlowPart = (typeof FLOW_PARTS)[number];
export type FlowParts = Record<FlowPart, boolean>;

/** Every part on: the engine as upstream. */
export const ALL_PARTS: FlowParts = { pluck: true, rim: true, chime: true, stab: true };

/** Parts from a partial setting (missing: on). */
export function readParts(p: Partial<Record<string, unknown>> | null | undefined): FlowParts {
  return Object.fromEntries(FLOW_PARTS.map((k) => [k, p?.[k] !== false])) as FlowParts;
}

/** Whether a drum lane may sound: the `rim` and `stab` lanes are parts; every other lane always may. */
export const laneAllowed = (parts: FlowParts, lane: string): boolean => (lane === 'rim' || lane === 'stab' ? parts[lane] : true);
