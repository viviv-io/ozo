// starfield sky: the native bridge. The Mac, iPhone and iPad shell (viviv-io/starfield, app/) hosts sky.html (the sky
// behind) and sky-events.html (the events above) in WKWebViews. Messages go out through
// window.webkit.messageHandlers.starfieldSky; native calls back in through window.starfieldSky.event / setLook.
import type { SkyEvent } from './events';
import type { SkyMood } from './director';

export type BridgeMessage =
  | { type: 'hit'; rect: [number, number, number, number] | null }   // the clickable label and helper, CSS px
  | { type: 'open'; url: string }
  | { type: 'count'; count: number }
  | { type: 'event'; event: SkyEvent | null; mood: SkyMood };

interface Handler { postMessage(m: unknown): void }
const handler = (): Handler | undefined => (globalThis as { webkit?: { messageHandlers?: { starfieldSky?: Handler } } }).webkit?.messageHandlers?.starfieldSky;
/** Inside the native shell (its message handler is there). */
export const native = () => !!handler();
export function post(m: BridgeMessage): void { try { handler()?.postMessage(m); } catch { /* the shell went away */ } }

/** What native may call: an event message (the same shape the events page posts, or a bare SkyEvent) and a look. */
export interface SkyApi { event(e: unknown): void; setLook(json: unknown): void }
export function expose(api: SkyApi): () => void {
  const g = globalThis as { starfieldSky?: SkyApi };
  g.starfieldSky = api;
  return () => { if (g.starfieldSky === api) delete g.starfieldSky; };
}

/** Read an incoming event message: {type:'event', event, mood} or a bare SkyEvent (or null to clear). */
export function readEventMessage(raw: unknown): { event: SkyEvent | null; mood?: SkyMood } {
  const o = (typeof raw === 'string' ? safeJson(raw) : raw) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return { event: null };
  const mood = (['idle', 'waiting', 'listening', 'done'] as const).find((m) => m === o.mood);
  const e = (o.type === 'event' ? o.event : o) as Partial<SkyEvent> | null;
  const ok = !!e && typeof e.id === 'string' && (e.kind === 'comet' || e.kind === 'flare' || e.kind === 'wormhole') && typeof e.x === 'number' && typeof e.y === 'number' && typeof e.start === 'number';
  return { event: ok ? (e as SkyEvent) : null, mood };
}
function safeJson(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }

/** A rect rounded to whole px, or null; equal rects are not posted twice. */
export function sameRect(a: [number, number, number, number] | null, b: [number, number, number, number] | null): boolean {
  if (!a || !b) return a === b;
  return a.every((v, i) => Math.abs(v - b[i]!) < 2);
}
