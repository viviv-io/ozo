// Docs counts for the Command center (dev build only): how many Parcels the private docs app holds, how many have an approved public
// copy, and how many copies wait for a review. Read from the docs app's own bridge (GET /api/public on 127.0.0.1:1112), on this Mac only.
export const DOCS_ORIGIN = process.env.OZO_DOCS_ORIGIN ?? 'http://127.0.0.1:1112';

export interface DocsPublic {
  ok: boolean;
  private: number; public: number; published: number; waiting: number;
  privateUrl: string; publicUrl: string;
  error?: string;
}

/** The counts and both links. Never throws: when the docs app is not running, ok is false and the links still point at it. */
export async function docsPublic(fetcher: typeof fetch = fetch, origin = DOCS_ORIGIN): Promise<DocsPublic> {
  const base: DocsPublic = { ok: false, private: 0, public: 0, published: 0, waiting: 0, privateUrl: `${origin}/public`, publicUrl: '' };
  try {
    const u = new URL(origin);
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname)) return { ...base, error: 'the docs app must be on this Mac' };
    const res = await fetcher(`${origin}/api/public`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return { ...base, error: `the docs app answered ${res.status}` };
    const j = (await res.json()) as { summary?: Record<string, unknown>; siteUrl?: unknown; privateUrl?: unknown };
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
    const local = (v: unknown, d: string) => (typeof v === 'string' && /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}\//.test(v) ? v : d);
    return {
      ok: true, private: n(j.summary?.private), public: n(j.summary?.public), published: n(j.summary?.published), waiting: n(j.summary?.waiting),
      privateUrl: local(j.privateUrl, base.privateUrl), publicUrl: local(j.siteUrl, ''),
    };
  } catch {
    return { ...base, error: 'the docs app is not running' };
  }
}
