// Start voice queue: the plain parts the page shares with the server (no Node imports, so the browser can load it).
export const PROMPT = '/voice-queue';
export const PARCEL_SLUG = 'voice-queue';
/** The viviv-docs page for the voice-queue Parcel. */
export const PARCEL_URL = `http://127.0.0.1:1112/docs/parcels/${PARCEL_SLUG}`;
/** Statuses still waiting on the owner. */
export const LEFT = ['heard', 'triage'] as const;

export interface Counts { data: 'ok' | 'missing'; total: number; heard: number; triage: number; left: number }
export interface Launched { started: boolean; via: 'desktop' | 'terminal' | null; message: string }

/** "4 left for triage", "Nothing left for triage". */
export const leftLine = (n: number) => (n === 0 ? 'Nothing left for triage' : `${n} left for triage`);
