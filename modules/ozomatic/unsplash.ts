// Unsplash search helpers and photographer credit lines. No secrets here — the access key stays in env on the server.

export interface PhotoCredit {
  /** Unsplash photo id. */
  id: string;
  /** Regular (display) image URL from Unsplash. */
  url: string;
  /** Smaller preview URL. */
  thumb: string;
  photographer: string;
  /** Photographer's Unsplash profile (utm params added for attribution). */
  photographerUrl: string;
  /** Photo page on Unsplash (utm params added). */
  photoUrl: string;
  /** Optional download endpoint Unsplash asks clients to ping on use. */
  downloadLocation?: string;
  alt?: string;
}

const APP_NAME = 'ozo';
const utm = (url: string) => {
  try {
    const u = new URL(url);
    u.searchParams.set('utm_source', APP_NAME);
    u.searchParams.set('utm_medium', 'referral');
    return u.toString();
  } catch {
    return url;
  }
};

/** Plain credit for UI and stream overlays: "Photo by Name on Unsplash". */
export function creditLine(c: Pick<PhotoCredit, 'photographer'>): string {
  const name = (c.photographer || 'Unknown').trim() || 'Unknown';
  return `Photo by ${name} on Unsplash`;
}

/** Linked credit bits for the page (name → profile, Unsplash → photo). */
export function creditParts(c: PhotoCredit): { line: string; name: string; nameHref: string; unsplashHref: string } {
  return {
    line: creditLine(c),
    name: (c.photographer || 'Unknown').trim() || 'Unknown',
    nameHref: utm(c.photographerUrl || 'https://unsplash.com'),
    unsplashHref: utm(c.photoUrl || 'https://unsplash.com'),
  };
}

/** Curated search seeds for fun streamable stacks (no trademarked show titles). */
export const CURATED_QUERIES = [
  'neon lights night',
  'abstract light leak',
  'kaleidoscope pattern',
  'mirror reflection city',
  'prism glass color',
  'tunnel architecture',
  'aurora sky',
  'laser fog stage',
] as const;

export type UnsplashSearchResult =
  | { ok: true; query: string; photos: PhotoCredit[] }
  | { ok: false; error: string; needKey?: boolean };

/** Parse one Unsplash API photo object into a credit-bearing record. */
export function parsePhoto(raw: unknown): PhotoCredit | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const id = typeof p.id === 'string' ? p.id : '';
  const urls = p.urls && typeof p.urls === 'object' ? p.urls as Record<string, unknown> : null;
  const user = p.user && typeof p.user === 'object' ? p.user as Record<string, unknown> : null;
  const links = p.links && typeof p.links === 'object' ? p.links as Record<string, unknown> : null;
  const userLinks = user?.links && typeof user.links === 'object' ? user.links as Record<string, unknown> : null;
  const url = typeof urls?.regular === 'string' ? urls.regular : typeof urls?.full === 'string' ? urls.full : '';
  const thumb = typeof urls?.small === 'string' ? urls.small : typeof urls?.thumb === 'string' ? urls.thumb : url;
  const photographer = typeof user?.name === 'string' ? user.name : typeof user?.username === 'string' ? user.username : '';
  const photographerUrl = typeof userLinks?.html === 'string' ? userLinks.html : typeof user?.username === 'string' ? `https://unsplash.com/@${user.username}` : '';
  const photoUrl = typeof links?.html === 'string' ? links.html : id ? `https://unsplash.com/photos/${id}` : '';
  const downloadLocation = typeof links?.download_location === 'string' ? links.download_location : undefined;
  if (!id || !url || !photographer) return null;
  return {
    id,
    url,
    thumb: thumb || url,
    photographer,
    photographerUrl: photographerUrl || 'https://unsplash.com',
    photoUrl: photoUrl || 'https://unsplash.com',
    downloadLocation,
    alt: typeof p.alt_description === 'string' ? p.alt_description : undefined,
  };
}

/** Parse an Unsplash search JSON body. */
export function parseSearch(body: unknown, query: string): UnsplashSearchResult {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Bad Unsplash answer.' };
  const results = (body as { results?: unknown }).results;
  if (!Array.isArray(results)) return { ok: false, error: 'Bad Unsplash answer.' };
  const photos = results.map(parsePhoto).filter((p): p is PhotoCredit => !!p);
  return { ok: true, query, photos };
}
