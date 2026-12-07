// Radio: the station's audio as HLS (AAC, 6 s fMP4 segments) in a local folder, copied on to Cloudflare R2 under
// <prefix>/<station>/ so fm's /live/<station> player can play it (it reads <base>/<station>/index.m3u8).
//
// - Credentials come from the Keychain (service ozo-r2-credentials, falling back to ava-r2-credentials; a JSON {accountId, accessKeyId, secretAccessKey},
//   an R2 token with write access to one bucket only), read at upload time and kept in memory. Never logged.
// - Order: init.mp4 when it changed, every new seg-*.m4s, then index.m3u8, and the playlist only once its init
//   segment and every segment it names are up, so a listener never sees a file that is not there yet. Segments are
//   immutable; the playlist and the init segment (rewritten under the same name when the encoder restarts) get a 1 s cache.
// - Off unless station.json says "radio.r2.enabled": true with a bucket, and the key is there. Nothing in this file
//   runs on its own: the station runner starts an uploader only in live mode, after the owner's go-live phrase.
// - Old segments: a bucket lifecycle rule deletes them after a day (lifecycleRule below; the owner applies it, since
//   the one-bucket write token can't change bucket settings).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { StationConfig } from './config';
import { HLS_NAMES } from './ffmpeg';
import { readSecret, SERVICES } from './keychain';

export interface R2Credentials { accountId: string; accessKeyId: string; secretAccessKey: string }
export interface UploadPlan { enabled: boolean; why: string; credentials: string; bucket: string | null; prefix: string | null }

/** The Keychain value, checked: all three fields, plain ids. null for anything else (never echoed). */
export function parseCredentials(raw: string | null): R2Credentials | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    const ok = (k: string) => typeof j[k] === 'string' && (j[k] as string).length > 0;
    if (!ok('accountId') || !ok('accessKeyId') || !ok('secretAccessKey')) return null;
    if (!/^[a-f0-9]{16,64}$/i.test(j.accountId as string)) return null;
    return { accountId: j.accountId as string, accessKeyId: j.accessKeyId as string, secretAccessKey: j.secretAccessKey as string };
  } catch { return null; }
}
export const r2Endpoint = (accountId: string) => `https://${accountId}.r2.cloudflarestorage.com`;

/** A station's slug as fm addresses it (/live/<station>): a-z, 0-9 and -. */
export const stationSlug = (s: string) => (/^[a-z0-9-]{1,32}$/.test(s) ? s : null);
/** The object key for one file: <prefix>/<station>/<name> (an empty prefix is left out). */
export const objectKey = (prefix: string | null, station: string, name: string) => [prefix?.replace(/^\/+|\/+$/g, ''), station, name].filter(Boolean).join('/');

export const PLAYLIST = HLS_NAMES.playlist;
export const INIT = HLS_NAMES.init;
export const SEGMENT_RX = /^seg-\d+\.m4s$/;
export const CACHE = { segment: 'public, max-age=86400, immutable', init: 'public, max-age=1, must-revalidate', playlist: 'public, max-age=1, must-revalidate' } as const;
export const TYPES = { segment: 'video/iso.segment', init: 'audio/mp4', playlist: 'application/vnd.apple.mpegurl' } as const;
/** Which kind of radio file a name is (null: not one to upload). */
export const kindOf = (name: string): keyof typeof TYPES | null => (name === PLAYLIST ? 'playlist' : name === INIT ? 'init' : SEGMENT_RX.test(name) ? 'segment' : null);

export function uploadPlan(cfg: StationConfig, hasKey: () => boolean = () => readSecret(SERVICES.r2) !== null): UploadPlan {
  const r2 = cfg.radio.r2, base = { credentials: SERVICES.r2, bucket: r2.bucket, prefix: r2.prefix };
  if (!r2.enabled) return { enabled: false, why: 'R2 upload is off (station.json radio.r2.enabled)', ...base };
  if (!r2.bucket) return { enabled: false, why: 'R2 upload has no bucket (station.json radio.r2.bucket)', ...base };
  if (!hasKey()) return { enabled: false, why: `R2 upload has no credentials in the Keychain (${SERVICES.r2})`, ...base };
  return { enabled: true, why: `uploading to ${r2.bucket}/${r2.prefix ? r2.prefix + '/' : ''}<station>/`, ...base };
}

/** The files a playlist names: its init segment (#EXT-X-MAP) and its segments. */
export const listed = (m3u8: string) => m3u8.split('\n').map((l) => l.trim()).flatMap((l) => {
  if (l.startsWith('#EXT-X-MAP:')) { const m = /URI="([^"]+)"/.exec(l); return m ? [m[1]!] : []; }
  return l && !l.startsWith('#') ? [l] : [];
});

/** What to upload now, in order: the init segment when it changed, segments not yet up (oldest first), then the
 *  playlist when it changed and every file it names is up or in this batch. `done` maps a name to the mtime it was
 *  uploaded at. */
export function pending(files: readonly { name: string; mtimeMs: number }[], done: ReadonlyMap<string, number>, playlistText: string | null): string[] {
  const changed = (f: { name: string; mtimeMs: number }) => done.get(f.name) !== f.mtimeMs;
  const init = files.filter((f) => f.name === INIT && changed(f)).map((f) => f.name);
  const segs = files.filter((f) => SEGMENT_RX.test(f.name) && changed(f)).map((f) => f.name).sort();
  const first = [...init, ...segs];
  const pl = files.find((f) => f.name === PLAYLIST);
  if (!pl || !changed(pl) || playlistText === null) return first;
  const have = new Set([...done.keys(), ...first]);
  return listed(playlistText).every((n) => have.has(n)) ? [...first, PLAYLIST] : first;
}

/** One PUT: the object key, the local file, its type and cache header. */
export type Put = (key: string, file: string, o: { type: string; cacheControl: string }) => Promise<void>;

/** PUT through a short-lived presigned address, so the Cache-Control header can be set (Bun's S3 writer has none). */
export function r2Put(c: R2Credentials, bucket: string): Put {
  const client = new Bun.S3Client({ accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, endpoint: r2Endpoint(c.accountId), bucket });
  return async (key, file, o) => {
    const url = client.presign(key, { method: 'PUT', expiresIn: 60 });
    const r = await fetch(url, { method: 'PUT', body: Bun.file(file), headers: { 'Content-Type': o.type, 'Cache-Control': o.cacheControl } });
    if (!r.ok) throw new Error(`R2 refused ${key.split('/').pop()}: HTTP ${r.status}`);
  };
}

/** One pass over the folder: uploads what `pending` names, in order, and records it in `done`. Stops at the first
 *  failure (the next pass retries). Throws when the upload is off. */
export async function uploadSegments(cfg: StationConfig, dir: string, o: { station?: string; put?: Put; done?: Map<string, number>; hasKey?: () => boolean } = {}): Promise<{ uploaded: string[] }> {
  const plan = uploadPlan(cfg, o.hasKey);
  if (!plan.enabled) throw new Error(plan.why);
  const station = stationSlug(o.station ?? '');
  if (!station) throw new Error('radio: the station needs a slug (a-z, 0-9, -)');
  let put = o.put;
  if (!put) {
    const c = parseCredentials(readSecret(SERVICES.r2));
    if (!c) throw new Error(`radio: the Keychain item ${SERVICES.r2} is not {accountId, accessKeyId, secretAccessKey}`);
    put = r2Put(c, plan.bucket!);
  }
  const done = o.done ?? new Map<string, number>();
  const files = readdirSync(dir).flatMap((name) => { try { return [{ name, mtimeMs: statSync(join(dir, name)).mtimeMs }]; } catch { return []; } });
  let text: string | null = null; try { text = readFileSync(join(dir, PLAYLIST), 'utf8'); } catch { /* not written yet */ }
  const uploaded: string[] = [];
  for (const name of pending(files, done, text)) {
    const f = files.find((x) => x.name === name)!;
    const kind = kindOf(name)!;
    await put(objectKey(plan.prefix, station, name), join(dir, name), { type: TYPES[kind], cacheControl: CACHE[kind] });
    done.set(name, f.mtimeMs); uploaded.push(name);
  }
  // forget what ffmpeg has deleted locally (the bucket's lifecycle rule clears it there)
  const here = new Set(files.map((f) => f.name));
  for (const k of done.keys()) if (!here.has(k)) done.delete(k);
  return { uploaded };
}

/** Keeps a station's folder copied to R2: a pass every second, backing off on failure (1 s up to 30 s). */
export class RadioUploader {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private done = new Map<string, number>();
  private fails = 0;
  uploaded = 0; lastError: string | null = null; lastAt: number | null = null;
  constructor(private cfg: StationConfig, private dir: string, private station: string, private o: { put?: Put; log?: (l: string) => void; hasKey?: () => boolean } = {}) {}
  start() { if (!this.timer) this.tick(0); return this; }
  stop() { if (this.timer) clearTimeout(this.timer); this.timer = null; }
  private tick(ms: number) {
    this.timer = setTimeout(async () => {
      try {
        const r = await uploadSegments(this.cfg, this.dir, { station: this.station, put: this.o.put, done: this.done, hasKey: this.o.hasKey });
        this.uploaded += r.uploaded.length; if (r.uploaded.length) this.lastAt = Date.now();
        if (this.fails) this.o.log?.(`radio ${this.station}: uploading again`);
        this.fails = 0; this.lastError = null;
      } catch (e) {
        this.fails++; this.lastError = (e as Error).message;
        if (this.fails === 1 || this.fails % 10 === 0) this.o.log?.(`radio ${this.station}: ${this.lastError}`);
      }
      if (this.timer) this.tick(this.fails ? Math.min(30_000, 1000 * 2 ** this.fails) : 1000);
    }, ms);
  }
}

/** The bucket rule that deletes a station's old segments: anything under <prefix>/ older than `days`. As S3
 *  lifecycle JSON (R2 accepts it), for the owner to apply with an admin token or in the dashboard. */
export function lifecycleRule(prefix: string | null, days = 1) {
  const p = prefix?.replace(/^\/+|\/+$/g, '');
  return { Rules: [{ ID: 'ozo-radio-expire-segments', Status: 'Enabled', Filter: { Prefix: p ? `${p}/` : '' }, Expiration: { Days: days } }] };
}
