// ozo fm's broadcast stations (/live/<id>): HLS that Nova encodes (AAC 128 kbps, 6 s segments, about an hour's
// rolling window) and uploads under live/<id>/ to the bucket named in live.config.json. This file is pure: where a
// station's playlist is, and whether what came back is on air. LivePage.tsx plays it (Safari natively, elsewhere a
// small MIT player library, hls.js light, loaded only then).
declare const __FM_LIVE_BASE__: string;

/** Where the HLS folders are: live.config.json's base (the bucket's public address), "/hls" on this origin by default. */
export const LIVE_BASE: string = typeof __FM_LIVE_BASE__ === 'string' && __FM_LIVE_BASE__ ? __FM_LIVE_BASE__ : '/hls';

/** A station's playlist address. */
export const playlistUrl = (id: string, base = LIVE_BASE): string => `${base.replace(/\/+$/, '')}/${encodeURIComponent(id)}/index.m3u8`;

export type AirState = 'on-air' | 'stale' | 'ended' | 'missing' | 'invalid';
export interface Air {
  state: AirState;
  /** Seconds since the newest segment was made (null when it can't be told). */
  age: number | null;
  /** A master playlist's first variant, to read instead (relative to the master). */
  variant?: string;
  segments: number;
  target: number;
}

/** How old a playlist may get before the station counts as off air: three segments, and never under 30 s. */
export const staleAfter = (target: number): number => Math.max(30, 3 * (target || 6));

/**
 * Reads an HLS playlist: on air when it is a live media playlist (no ENDLIST) with segments, and its newest segment
 * is recent. The age comes from the last #EXT-X-PROGRAM-DATE-TIME plus the segments after it, else from the file's
 * Last-Modified time (the bucket sets it on each upload).
 */
export function readPlaylist(text: string | null, nowMs: number, lastModifiedMs: number | null = null): Air {
  if (text === null) return { state: 'missing', age: null, segments: 0, target: 0 };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines[0] !== '#EXTM3U') return { state: 'invalid', age: null, segments: 0, target: 0 };
  const inf = lines.findIndex((l) => l.startsWith('#EXT-X-STREAM-INF'));
  if (inf >= 0) {
    const v = lines.slice(inf + 1).find((l) => !l.startsWith('#'));
    return v ? { state: 'on-air', age: null, variant: v, segments: 0, target: 0 } : { state: 'invalid', age: null, segments: 0, target: 0 };
  }
  const target = Number(/^#EXT-X-TARGETDURATION:(\d+(?:\.\d+)?)/.exec(lines.find((l) => l.startsWith('#EXT-X-TARGETDURATION')) ?? '')?.[1] ?? 0);
  let segments = 0, pdt: number | null = null, after = 0, pending = 0;
  for (const l of lines) {
    const d = /^#EXTINF:(\d+(?:\.\d+)?)/.exec(l);
    if (d) { pending = Number(d[1]); continue; }
    const p = /^#EXT-X-PROGRAM-DATE-TIME:(.+)$/.exec(l);
    if (p) { const t = Date.parse(p[1]!.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')); // ffmpeg writes -0500; Safari wants -05:00
      if (Number.isFinite(t)) { pdt = t; after = 0; } continue; }
    if (!l.startsWith('#')) { segments++; after += pending; pending = 0; }
  }
  if (!segments) return { state: 'invalid', age: null, segments: 0, target };
  if (lines.includes('#EXT-X-ENDLIST')) return { state: 'ended', age: null, segments, target };
  // pdt marks the start of the segment it precedes; `after` then counts that segment and the ones after it.
  const newest = pdt !== null ? pdt + after * 1000 : lastModifiedMs;
  const age = newest === null ? null : Math.max(0, (nowMs - newest) / 1000);
  return { state: age !== null && age > staleAfter(target) ? 'stale' : 'on-air', age, segments, target };
}

/** The line shown for each state. */
export function airWords(a: Air): string {
  switch (a.state) {
    case 'on-air': return 'On air';
    case 'stale': return `Off air: nothing new for ${Math.round((a.age ?? 0) / 60)} min`;
    case 'ended': return 'Off air: the broadcast has ended';
    case 'missing': return 'Off air: not broadcasting right now';
    default: return 'Off air: the stream could not be read';
  }
}

/** Fetch and read a station's playlist (no cache, so a stale copy never says on air). A master playlist is followed
 *  to its first variant once. Network trouble counts as missing. */
export async function checkAir(id: string, base = LIVE_BASE, now = Date.now): Promise<Air & { url: string }> {
  let url = playlistUrl(id, base);
  for (let hop = 0; hop < 2; hop++) {
    let text: string | null = null, lm: number | null = null;
    try {
      const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
      if (r.ok) { text = await r.text(); const h = r.headers.get('Last-Modified'); lm = h ? Date.parse(h) : null; }
    } catch { /* offline or blocked */ }
    const a = readPlaylist(text, now(), Number.isFinite(lm) ? lm : null);
    if (a.variant && hop === 0) { url = new URL(a.variant, new URL(url, location.href)).href; continue; }
    return { ...a, url };
  }
  return { state: 'invalid', age: null, segments: 0, target: 0, url };
}
