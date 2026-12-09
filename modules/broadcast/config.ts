// The station's machine settings: ~/.config/ozo/station.json (or $OZO_STATION_CONFIG), outside every repo. Addresses,
// host names and station names live only there, never in code or docs. Everything is off by default.
//
// {
//   "remote":  { "enabled": false, "listen": ["<this machine's private address>"], "port": 47139, "allow": ["<address or a.b.c.d/nn>"] },
//   "stations": [{ "name": "<label>", "url": "http://<address>:47139" }],
//   "youtube": { "url": "rtmps://a.rtmps.youtube.com:443/live2" },   (the old rtmp://a.rtmp.youtube.com/live2 is read as this)
//   "twitch":  { "url": "rtmps://ingest.global-contribute.live-video.net/app", "ingests": [{ "name": "<label>", "url": "rtmps://<ingest>/app" }], "channel": "<login>" },
//   "kick":    { "channel": "<slug>" },   (viewer count + cards; Kick ingest URL stays on each stream's url)
//   "uploadMbps": null,
//   "radio":   { "enabled": false, "dir": null, "r2": { "enabled": false, "bucket": null, "prefix": null } },
//   "watchdogSeconds": 10, "reloadHours": 4, "chrome": null,
//   "localAudio": "muted"           ("on" lets the station's browsers play on this Mac; the stream carries the sound either way)
//   "chat": { "ownerMods": false }   (moderators may use owner commands; off: the owner only)
//   "streams": { "tailnet": false }  (the Streams page from this Mac's tailnet name too; off: this Mac only)
// }
import { configFile as ozoConfigFile } from '../legacy/names';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { secureIngest, TWITCH_RTMPS, YOUTUBE_RTMPS } from './ffmpeg';

export type LocalAudio = 'muted' | 'on';
/** Chromium flags that keep a station browser silent on this Mac. --mute-audio alone still opens the speakers (it
 *  plays zeros: the audio service showed up in CoreAudio's list of processes playing, 7 Dec 2026); with
 *  --disable-audio-output the browser renders sound into a fake output and never opens a device at all. The page's
 *  recorder (a MediaStreamAudioDestinationNode) still gets the sound, so the stream carries it. */
export const MUTE_AUDIO = '--mute-audio', NO_AUDIO_OUTPUT = '--disable-audio-output';
/** The flags for a station browser's local sound: muted unless the setting says "on". */
export const audioFlags = (localAudio: LocalAudio = 'muted'): string[] => (localAudio === 'on' ? [] : [MUTE_AUDIO, NO_AUDIO_OUTPUT]);

export interface StationConfig {
  remote: { enabled: boolean; listen: string[]; port: number; allow: string[] };
  stations: { name: string; url: string }[];
  youtube: { url: string };
  /** Twitch: the ingest in use, and others to pick from (names and addresses from Twitch's ingest list). */
  /** channel: the Twitch login the station streams as (chat joins it, the viewer count reads it, cards show it). */
  twitch: { url: string; ingests: { name: string; url: string }[]; channel: string | null };
  /** Kick channel slug for viewer counts (kick.com/<slug>). */
  kick: { channel: string | null };
  /** This machine's measured upload, in Mb/s (for the headroom figure); null when not measured. */
  uploadMbps: number | null;
  radio: { enabled: boolean; dir: string | null; r2: { enabled: boolean; bucket: string | null; prefix: string | null } };
  watchdogSeconds: number;
  reloadHours: number;
  /** A Chrome or Chromium binary for `bun run station` (else it looks in the usual places). */
  chrome: string | null;
  /** "Hear it here" in the station's own window until a choice is saved there (default off: the station is headless). */
  monitor: boolean;
  /** Sound out of this Mac from the station's browsers (the stream window and every headless stream): "muted" (the
   *  default) starts each one with --mute-audio, so nothing reaches the speakers or any output device; the page's
   *  recorder still carries the sound into the stream. "on" only for listening on this Mac (or the quick stream's
   *  BlackHole capture). Anything but "on" is muted. */
  localAudio: LocalAudio;
  /** Chat: moderators may use the owner commands too (default off: the owner only). */
  chat: { ownerMods: boolean };
  /** The Streams page (#/command/streams): tailnet also lets it answer on this Mac's tailnet name (default off). */
  streams: { tailnet: boolean };
}
export const CONFIG_DEFAULTS: StationConfig = {
  remote: { enabled: false, listen: [], port: 47139, allow: [] },
  stations: [],
  youtube: { url: YOUTUBE_RTMPS },
  twitch: { url: TWITCH_RTMPS, ingests: [], channel: null },
  kick: { channel: null },
  uploadMbps: null,
  radio: { enabled: false, dir: null, r2: { enabled: false, bucket: null, prefix: null } },
  watchdogSeconds: 10, reloadHours: 4, chrome: null, monitor: false, localAudio: 'muted', chat: { ownerMods: false }, streams: { tailnet: false },
};
export const configFile = (env = process.env, home = homedir()) => env.OZO_STATION_CONFIG ?? ozoConfigFile('station.json', env, home);

export function readConfig(file = configFile()): StationConfig {
  let raw: Partial<StationConfig> = {};
  try { if (existsSync(file)) raw = JSON.parse(readFileSync(file, 'utf8')); } catch { /* a broken file means defaults */ }
  const c = CONFIG_DEFAULTS;
  return {
    remote: { ...c.remote, ...raw.remote, enabled: raw.remote?.enabled === true, listen: (raw.remote?.listen ?? []).filter((x) => typeof x === 'string'), allow: (raw.remote?.allow ?? []).filter((x) => typeof x === 'string') },
    stations: (raw.stations ?? []).filter((s) => s && typeof s.url === 'string').map((s) => ({ name: String(s.name ?? s.url), url: s.url })),
    // YouTube's old plain-rtmp address is read as its rtmps one (secureIngest), so the key never goes in the clear
    youtube: { url: typeof raw.youtube?.url === 'string' && /^rtmps?:\/\//.test(raw.youtube.url) ? secureIngest(raw.youtube.url) : c.youtube.url },
    twitch: { url: typeof raw.twitch?.url === 'string' && /^rtmps?:\/\//.test(raw.twitch.url) ? raw.twitch.url : c.twitch.url, ingests: (raw.twitch?.ingests ?? []).filter((i) => i && typeof i.url === 'string' && /^rtmps?:\/\//.test(i.url)).map((i) => ({ name: String(i.name ?? i.url), url: i.url })), channel: twitchLogin(raw.twitch?.channel) },
    kick: { channel: kickSlug((raw as { kick?: { channel?: unknown } }).kick?.channel) },
    uploadMbps: Number(raw.uploadMbps) > 0 ? Number(raw.uploadMbps) : null,
    radio: { ...c.radio, ...raw.radio, enabled: raw.radio?.enabled === true, r2: { ...c.radio.r2, ...raw.radio?.r2, enabled: raw.radio?.r2?.enabled === true } },
    watchdogSeconds: Number(raw.watchdogSeconds) > 0 ? Number(raw.watchdogSeconds) : c.watchdogSeconds,
    reloadHours: Number(raw.reloadHours) > 0 ? Number(raw.reloadHours) : c.reloadHours,
    chrome: typeof raw.chrome === 'string' ? raw.chrome : null,
    monitor: raw.monitor === true,
    localAudio: raw.localAudio === 'on' ? 'on' : 'muted',
    chat: { ownerMods: (raw.chat as { ownerMods?: unknown } | undefined)?.ownerMods === true },
    streams: { tailnet: (raw.streams as { tailnet?: unknown } | undefined)?.tailnet === true },
  };
}

// ---------- the remote allow-list: exact addresses or IPv4 ranges (a.b.c.d/nn) ----------
const v4 = (ip: string) => { const m = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip); return m ? m.slice(1).reduce((a, x) => (a << 8) + Number(x), 0) >>> 0 : null; };
export function allowed(ip: string, list: readonly string[]): boolean {
  if (/^(127\.|::1$|::ffff:127\.)/.test(ip)) return true;
  for (const e of list) {
    const [net, bits] = e.split('/');
    if (bits === undefined) { if (e === ip || `::ffff:${e}` === ip) return true; continue; }
    const a = v4(ip), b = v4(net), n = Number(bits);
    if (a === null || b === null || !(n >= 0 && n <= 32)) continue;
    const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
    if ((a & mask) === (b & mask)) return true;
  }
  return false;
}

/** A Twitch login as Twitch allows them (4-25 of a-z, 0-9, _), or null. */
export function twitchLogin(v: unknown): string | null {
  const s = typeof v === 'string' ? v.replace(/^#|^https?:\/\/(www\.)?twitch\.tv\//, '').toLowerCase().trim() : '';
  return /^[a-z0-9_]{3,25}$/.test(s) ? s : null;
}
/** A Kick channel slug (kick.com/<slug>), or null. */
export function kickSlug(v: unknown): string | null {
  const s = typeof v === 'string' ? v.replace(/^#|^https?:\/\/(www\.)?kick\.com\//, '').toLowerCase().trim() : '';
  return /^[a-z0-9_-]{3,25}$/.test(s) ? s : null;
}
