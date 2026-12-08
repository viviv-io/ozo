// Ozomatic server routes: Unsplash search (full flavour only). Access key from env — never from the repo.
import { fail, json, type Ctx } from '../../server/http';
import { NET } from '../mode';
import { CURATED_QUERIES, parseSearch, type PhotoCredit } from './unsplash';

const KEY = () => (process.env.UNSPLASH_ACCESS_KEY ?? process.env.OZO_UNSPLASH_ACCESS_KEY ?? '').trim();

async function searchUnsplash(query: string, perPage = 12): Promise<Response> {
  const key = KEY();
  if (!key) {
    return json({
      ok: false,
      needKey: true,
      error: 'Set UNSPLASH_ACCESS_KEY (or OZO_UNSPLASH_ACCESS_KEY) in the environment. See modules/ozomatic/README.md.',
      curated: CURATED_QUERIES,
    });
  }
  const q = query.trim().slice(0, 80) || CURATED_QUERIES[0];
  const url = new URL('https://api.unsplash.com/search/photos');
  url.searchParams.set('query', q);
  url.searchParams.set('per_page', String(Math.max(1, Math.min(30, perPage))));
  url.searchParams.set('orientation', 'landscape');
  const r = await fetch(url, {
    headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!r.ok) {
    const text = await r.text().catch(() => '');
    return json({ ok: false, error: `Unsplash ${r.status}: ${text.slice(0, 160) || r.statusText}` }, r.status === 401 || r.status === 403 ? 502 : 502);
  }
  const body = await r.json();
  const parsed = parseSearch(body, q);
  return json(parsed);
}

async function trackDownload(photo: PhotoCredit): Promise<void> {
  const key = KEY();
  if (!key || !photo.downloadLocation) return;
  try {
    await fetch(photo.downloadLocation, {
      headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' },
      signal: AbortSignal.timeout(8_000),
    });
  } catch { /* attribution ping is best-effort */ }
}

export async function routes(c: Ctx): Promise<Response | null> {
  const { p, m, q, req } = c;
  if (p === '/api/ozomatic/unsplash' && m === 'GET') {
    if (!NET) return fail('Unsplash needs the full (online) flavour', 403);
    const query = q.get('q') ?? q.get('query') ?? '';
    const per = Number(q.get('n') ?? '12');
    return searchUnsplash(query, Number.isFinite(per) ? per : 12);
  }
  if (p === '/api/ozomatic/unsplash/use' && m === 'POST') {
    if (!NET) return fail('Unsplash needs the full (online) flavour', 403);
    try {
      const body = await req.json() as { id?: string; downloadLocation?: string; photographer?: string; photographerUrl?: string; photoUrl?: string; url?: string; thumb?: string };
      if (!body?.id || !body.url || !body.photographer) return fail('photo id, url and photographer needed');
      const photo: PhotoCredit = {
        id: String(body.id).slice(0, 64),
        url: String(body.url),
        thumb: String(body.thumb ?? body.url),
        photographer: String(body.photographer).slice(0, 120),
        photographerUrl: String(body.photographerUrl ?? 'https://unsplash.com'),
        photoUrl: String(body.photoUrl ?? 'https://unsplash.com'),
        downloadLocation: typeof body.downloadLocation === 'string' ? body.downloadLocation : undefined,
      };
      void trackDownload(photo);
      return json({ ok: true });
    } catch (e) {
      return fail(e);
    }
  }
  if (p === '/api/ozomatic/curated' && m === 'GET') {
    return json({ queries: CURATED_QUERIES, hasKey: Boolean(KEY()), net: NET });
  }
  return null;
}
