// The shared studio's server guard, loaded before anything else (main.ts). The studio runs in the browser alone: there
// is no ozo server behind it, so any call a shared module still makes to the owner's API ("/api/...") is answered here,
// on the page, with "not in the shared build" (503, empty lists), and never leaves the browser. Event streams to
// "/api/..." get an inert stand-in that never connects. The CSP (public/_headers) also limits connections to this
// origin, so nothing could reach another host even if a call slipped through.
export const NOT_SHARED = 'Not in the shared build';
const isApi = (u: string | URL | Request) => {
  const href = typeof u === 'string' ? u : u instanceof URL ? u.href : u.url;
  try { const url = new URL(href, location.href); return url.origin === location.origin && url.pathname.startsWith('/api/'); } catch { return false; }
};
/** The body every refused call gets: an error plus the empty lists pages read, so a list shows empty, not broken. */
export const refusal = () => new Response(JSON.stringify({ error: NOT_SHARED, items: [], sounds: [], songs: [], kits: [], entries: [], hits: [], servers: [] }), { status: 503, statusText: NOT_SHARED, headers: { 'Content-Type': 'application/json' } });

const G = globalThis as typeof globalThis & { __studioGuard?: boolean };
if (!G.__studioGuard) {
  G.__studioGuard = true;
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => (isApi(input) ? Promise.resolve(refusal()) : realFetch(input, init))) as typeof fetch;
  if (typeof EventSource !== 'undefined') {
    const Real = EventSource;
    class Guarded extends EventTarget {
      static readonly CONNECTING = 0; static readonly OPEN = 1; static readonly CLOSED = 2;
      readonly CONNECTING = 0; readonly OPEN = 1; readonly CLOSED = 2;
      readonly url: string; readonly withCredentials = false; readyState = 2;
      onopen: ((e: Event) => void) | null = null; onmessage: ((e: MessageEvent) => void) | null = null; onerror: ((e: Event) => void) | null = null;
      constructor(url: string | URL) { super(); this.url = String(url); }
      close() { this.readyState = 2; }
    }
    globalThis.EventSource = function (url: string | URL, init?: EventSourceInit) {
      return isApi(url) ? new Guarded(url) : new Real(url, init);
    } as unknown as typeof EventSource;
  }
}
