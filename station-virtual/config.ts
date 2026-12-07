// The virtual station's config and the pure pieces of the runner: which streams to render, where each goes, the
// headless browser's arguments, each ffmpeg target and the health of a stream. Tested; nothing here reads a key or
// spawns anything. Keys are named by their Keychain service only; the runner reads them at start and never prints one.
import { configFile as ozoConfigFile } from '../modules/legacy/names';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { findGenre } from '../modules/broadcast/chat/owner';
import { audioFlags, type LocalAudio } from '../modules/broadcast/config';
import { shownUrl, TWITCH_RTMPS, YOUTUBE_RTMP, type VideoOpts } from '../modules/broadcast/ffmpeg';
import { LOCKS, THEMES, type LockId, type ThemeId } from '../modules/broadcast/layout';
import { hideParam } from '../modules/broadcast/overlayPick';
import { MOODS } from '../modules/moods/model';
import { driftSpecParams } from '../modules/folof/drift';

export type Dest = 'twitch' | 'youtube' | 'file';
export interface VirtualStream {
  id: string;
  dest: Dest;
  /** The Keychain service that holds this stream's key (twitch and youtube only). */
  key: string | null;
  /** An RTMP(S) base address other than the platform default (no key in it). */
  url: string | null;
  theme: ThemeId; lockup: LockId; genre: string | null;
  /** A Holo look id to hold (null: the station's rotation). */
  look: string | null;
  /** A mood id (the voices layer's moods; null: the genre's own). */
  mood: string | null;
  /** A radio station slug (fm's /live/<station>): the stream's audio also goes out as HLS (AAC 128k, 6 s segments)
   *  into data/broadcast/radio/<station>/, and in live mode on to R2 when station.json turns the upload on. */
  radio?: string | null;
  /** The overlay pieces this stream hides, a comma list (modules/broadcast/overlayPick.ts; null: every piece shows).
   *  Picked on the Streams page before a launch (the owner, 7 Dec 2026), saved per stream, passed to the page as ?hide=. */
  hide?: string | null;
  /** A folof preset as the stream's picture (null: Holo), passed to the page as ?folof=. It follows folof's control
   *  channel (POST /api/folof/command) unless folofControl is false. */
  folof?: string | null;
  folofControl?: boolean;
  /** folof's drift in one line, in the overlay's terms: `voxel-shell:3,voxel-ecto-bloom:2 hold=90 meld=4` (passed to the
   *  page as ?drift=…&hold=…; a drift alone starts folof on its first look). `drift …` lines change it live. */
  drift?: string | null;
}
export interface VirtualConfig {
  /** Where ozo serves the broadcast page (loopback). */
  ozo: string;
  /** The Chromium-family browser to run headless (null: the first one installed of BROWSERS). */
  browser: string | null;
  streams: VirtualStream[];
}

export const configFile = (env = process.env, home = homedir()) => env.OZO_VIRTUAL_CONFIG ?? ozoConfigFile('virtual.json', env, home);
const DEFAULT_KEY: Record<Dest, string | null> = { twitch: 'ozo-twitch-stream-key', youtube: 'ozo-youtube-stream-key', file: null };
const loopback = (u: string) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname); } catch { return false; } };

/** Cleans a config (from JSON): unknown fields dropped, bad streams reported, ids unique. */
export function parseConfig(raw: unknown): { config: VirtualConfig; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, problems: string[] = [];
  const ozo = typeof r.ozo === 'string' && loopback(r.ozo) ? r.ozo.replace(/\/+$/, '') : 'http://127.0.0.1:5847';
  if (typeof r.ozo === 'string' && !loopback(r.ozo)) problems.push('ozo must be a loopback address: using http://127.0.0.1:5847');
  const browser = typeof r.browser === 'string' && r.browser ? r.browser : null;
  const streams: VirtualStream[] = [], seen = new Set<string>();
  for (const [i, x] of (Array.isArray(r.streams) ? r.streams : []).entries()) {
    const s = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const id = typeof s.id === 'string' ? s.id : '';
    if (!/^[a-z0-9-]{1,24}$/.test(id)) { problems.push(`stream ${i + 1}: id must be a-z, 0-9 and -, up to 24`); continue; }
    if (seen.has(id)) { problems.push(`stream ${id}: the id is used twice`); continue; }
    const dest = (['twitch', 'youtube', 'file'] as const).find((d) => d === s.dest);
    if (!dest) { problems.push(`stream ${id}: dest must be twitch, youtube or file`); continue; }
    const url = typeof s.url === 'string' && /^rtmps?:\/\/[^\s]+$/.test(s.url) ? s.url.replace(/\/+$/, '') : null;
    if (typeof s.url === 'string' && !url) problems.push(`stream ${id}: url must be an rtmp:// or rtmps:// address (without the key)`);
    const theme = THEMES.find((t) => t.id === String(s.theme ?? '').toUpperCase())?.id ?? 'D';
    const lockup = LOCKS.find((l) => l.id === String(s.lockup ?? '').toUpperCase())?.id ?? 'L3';
    const genre = typeof s.genre === 'string' ? findGenre(s.genre)?.id ?? null : null;
    if (typeof s.genre === 'string' && !genre) problems.push(`stream ${id}: no genre "${s.genre}"`);
    const key = dest === 'file' ? null : typeof s.key === 'string' && /^[a-z0-9._-]{1,64}$/i.test(s.key) ? s.key : DEFAULT_KEY[dest];
    const look = typeof s.look === 'string' && /^[a-z0-9-]{1,48}$/.test(s.look) ? s.look : null;
    const mood = typeof s.mood === 'string' && s.mood in MOODS ? s.mood : null;
    if (typeof s.mood === 'string' && s.mood && !mood) problems.push(`stream ${id}: no mood "${s.mood}"`);
    const radio = typeof s.radio === 'string' && /^[a-z0-9-]{1,32}$/.test(s.radio) ? s.radio : null;
    if (typeof s.radio === 'string' && s.radio && !radio) problems.push(`stream ${id}: radio must be a station slug (a-z, 0-9, -)`);
    const hide = typeof s.hide === 'string' ? hideParam(s.hide.split(',')) : Array.isArray(s.hide) ? hideParam(s.hide.map(String)) : null;
    const folof = typeof s.folof === 'string' && /^[a-z0-9-]{1,48}$/.test(s.folof) ? s.folof : null;
    if (typeof s.folof === 'string' && s.folof && !folof) problems.push(`stream ${id}: folof must be a folof preset id`);
    const folofControl = s.folofControl === false ? false : undefined;
    const drift = typeof s.drift === 'string' && s.drift.trim() && driftSpecParams(s.drift) ? s.drift.trim().replace(/\s+/g, ' ') : null;
    if (typeof s.drift === 'string' && s.drift.trim() && !drift) problems.push(`stream ${id}: drift must read like voxel-shell:3,prism-drift:1 hold=90 meld=4`);
    seen.add(id); streams.push({ id, dest, key, url, theme, lockup, genre, look, mood, ...(radio ? { radio } : {}), ...(hide ? { hide } : {}), ...(folof ? { folof } : {}), ...(folofControl === false ? { folofControl } : {}), ...(drift ? { drift } : {}) });
  }
  return { config: { ozo, browser, streams }, problems };
}
export function readConfig(file = configFile()): { config: VirtualConfig; problems: string[]; found: boolean } {
  if (!existsSync(file)) return { ...parseConfig({}), found: false };
  try { return { ...parseConfig(JSON.parse(readFileSync(file, 'utf8'))), found: true }; }
  catch (e) { return { ...parseConfig({}), problems: [`could not read the config: ${(e as Error).message}`], found: true }; }
}

/** One stream from JSON (the dashboard's add and edits): cleaned, or the first problem. */
export function validateStream(raw: unknown): { spec: VirtualStream | null; problem: string | null } {
  const { config, problems } = parseConfig({ streams: [raw] });
  return problems.length ? { spec: null, problem: problems[0].replace(/^stream \d+: /, '') } : { spec: config.streams[0] ?? null, problem: config.streams[0] ? null : 'not a valid stream' };
}
/** The config file's other fields (ozo, browser), kept as they are when the stream list is written back. */
export function readRaw(file = configFile()): Record<string, unknown> {
  try { const r = JSON.parse(readFileSync(file, 'utf8')); return r && typeof r === 'object' ? r : {}; } catch { return {}; }
}
/** A stream as it is saved: empty fields left out (the key only by its Keychain name). */
export function savedStream(s: VirtualStream): Record<string, unknown> {
  const o: Record<string, unknown> = { id: s.id, dest: s.dest };
  if (s.key) o.key = s.key;
  if (s.url) o.url = s.url;
  o.theme = s.theme; o.lockup = s.lockup;
  if (s.genre) o.genre = s.genre;
  if (s.look) o.look = s.look;
  if (s.mood) o.mood = s.mood;
  if (s.radio) o.radio = s.radio;
  if (s.hide) o.hide = s.hide;
  if (s.folof) o.folof = s.folof;
  if (s.folofControl === false) o.folofControl = false;
  if (s.drift) o.drift = s.drift;
  return o;
}

/** Chromium-family browsers at their standard install places, in order of preference. */
export const BROWSERS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
] as const;
export const findBrowser = (cfg: VirtualConfig, exists: (p: string) => boolean = existsSync) => (cfg.browser && exists(cfg.browser) ? cfg.browser : BROWSERS.find((b) => exists(b)) ?? null);

/** The page one stream renders: the broadcast view with the stream's own look and ingest port. */
export function pageUrl(cfg: VirtualConfig, s: VirtualStream, port: number, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ virtual: s.id, ingest: String(port), theme: s.theme, lockup: s.lockup, monitor: '0' });
  if (s.genre) q.set('genre', s.genre);
  if (s.look) q.set('look', s.look);
  if (s.mood) q.set('mood', s.mood);
  if (s.hide) q.set('hide', s.hide);
  if (s.folof) q.set('folof', s.folof);
  if ((s.folof || s.drift) && s.folofControl === false) q.set('control', '0');
  if (s.drift) for (const [k, v] of Object.entries(driftSpecParams(s.drift) ?? {})) q.set(k, v);
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  return `${cfg.ozo}/#/broadcast?${q}`;
}

/** Browser flags that keep a stream's browser on this Mac (tested by stream-privacy-check with lsof). */
export const LOOPBACK_ONLY = ['--disable-background-networking', '--disable-domain-reliability', '--no-pings', '--proxy-server=127.0.0.1:9', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1, EXCLUDE localhost'] as const;
/** The headless browser's arguments: its own throwaway profile, 1080p, sound without a click, never throttled, and
 *  muted on this Mac by default (station.json localAudio): the page's recorder still sends its sound to the stream. */
export function browserArgs(url: string, profile: string, headful = false, localAudio: LocalAudio = 'muted'): string[] {
  return [
    ...(headful ? ['--window-position=-4000,0', `--app=${url}`] : ['--headless=new']), `--user-data-dir=${profile}`, '--window-size=1920,1080', '--force-device-scale-factor=1',
    '--autoplay-policy=no-user-gesture-required', ...audioFlags(localAudio),
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-component-update',
    '--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist',
    // this Mac only: the page needs nothing else, and the browser's own update, telemetry and ad-list calls (headless
    // Brave was seen reaching out on its own, 6 Dec 2026) are cut off: no proxy answers, and no name resolves but
    // loopback. The stream itself leaves through ffmpeg and the key relay, never through the browser.
    ...LOOPBACK_ONLY,
    ...(headful ? [] : [url]),
  ];
}

/** Where a stream's ffmpeg writes. Test mode: always a local file. Live: the platform's RTMP(S) with the key, which
 *  only the runner holds; `shown` is what may be printed. */
export function target(s: VirtualStream, mode: 'test' | 'live', outDir: string, stamp: string, key: string | null): { url: string; shown: string; secret: string | null } {
  const file = join(outDir, `${s.id}-${stamp}.flv`);
  if (mode === 'test' || s.dest === 'file') return { url: file, shown: `file: data/broadcast/virtual/${s.id}-${stamp}.flv`, secret: null };
  if (!key) throw new Error(`stream ${s.id}: no key in the Keychain (${s.key})`);
  const base = s.url ?? (s.dest === 'twitch' ? TWITCH_RTMPS : YOUTUBE_RTMP);
  return { url: `${base}/${key}`, shown: shownUrl(base), secret: key };
}

/** Seconds the Holo layer may stay near black before the runner acts (swaps the look, or fails a pinned one). */
export const DARK_SECONDS = 10;
export { gpuBusy, health, treeUsage, type Health, type StreamStatus, type VirtualStatus } from './core/types';

export { DARK, dark } from '../src/pages/broadcast/virtual';

/** The live encode per platform: video plus audio stays under the platform's cap (Twitch: 6000 kbps in all), constant
 *  bitrate, 2 s keyframes, 30 fps. Live always re-encodes (h264_videotoolbox, hardware), since the page's recorder
 *  overshoots its own target (7 to 8 Mb/s measured) and runs at a variable frame rate. */
export const LIVE_KBPS: Record<Exclude<Dest, 'file'>, { video: number; audio: number }> = { twitch: { video: 5800, audio: 160 }, youtube: { video: 6000, audio: 160 } };
export interface Encoding { opts: Omit<VideoOpts, 'input'>; label: string; kbps: number | null }
/** How a stream is encoded: test copies the page's H.264 unless asked to encode like live (--encode). */
export function encoding(s: VirtualStream, mode: 'test' | 'live', encode = false): Encoding {
  const dest = s.dest === 'file' ? 'twitch' : s.dest;
  if (mode === 'test' && !encode) return { opts: { copyVideo: true }, label: "video copied from the page (the recorder's own rate, about 7-8 Mb/s)", kbps: null };
  const k = LIVE_KBPS[dest];
  return {
    opts: { copyVideo: false, cbr: true, videoKbps: k.video, audioKbps: k.audio, keyframeSeconds: 2, fps: 30, width: 1920, height: 1080, encoder: 'h264_videotoolbox' },
    label: `h264_videotoolbox CBR ${k.video}k + AAC ${k.audio}k = ${((k.video + k.audio) / 1000).toFixed(2)} Mb/s, 2 s keyframes, 1080p30 (${dest}'s limits)`,
    kbps: k.video + k.audio,
  };
}
