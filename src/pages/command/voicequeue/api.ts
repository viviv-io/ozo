// The Start voice queue card's way out. Inside starfield (the Mac app) the button asks the app through its
// starfieldVoiceQueue message handler, which answers with what it opened; in a plain browser on this Mac it asks the dev
// server (POST /api/voice-queue/start, with X-Starfield-Confirm; the server refuses any other page or machine).
import { get } from '../../../api';
import type { Counts, Launched } from '../../../../modules/voice-queue/model';
export type { Counts, Launched };
export { leftLine, PARCEL_URL } from '../../../../modules/voice-queue/model';

type Reply = { postMessage(m: unknown): Promise<unknown> };
const app = (): Reply | undefined => (globalThis as { webkit?: { messageHandlers?: { starfieldVoiceQueue?: Reply } } }).webkit?.messageHandlers?.starfieldVoiceQueue;
/** Whether the page is inside starfield's Mac app (the app adds the handler only to its own pages). */
export const inApp = () => Boolean(app());

export const load = () => get<Counts & { parcel: string }>('/api/voice-queue');

export async function start(): Promise<Launched> {
  const h = app();
  if (h) {
    try {
      const r = await h.postMessage('start') as Partial<Launched> | null;
      return { started: Boolean(r?.started), via: r?.via ?? null, message: r?.message ?? 'Asked starfield to open it.' };
    } catch (e) { return { started: false, via: null, message: e instanceof Error ? e.message : String(e) }; }
  }
  const r = await fetch('/api/voice-queue/start', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Starfield-Confirm': '1' }, body: '{}' });
  const j = await r.json().catch(() => ({})) as Partial<Launched> & { error?: string };
  if (typeof j.started === 'boolean') return { started: j.started, via: j.via ?? null, message: j.message ?? '' };
  return { started: false, via: null, message: j.error ?? `HTTP ${r.status}` };
}
