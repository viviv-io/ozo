// The Streams page's pure pieces: what the manager sends, the health read-outs (bitrate against the platform cap,
// audio, picture) and the Go live phrase check. Tested.
import type { StreamStatus } from '../../../../station-virtual/core/types';
import { dark } from '../../broadcast/virtual';

export type Dest = 'twitch' | 'youtube' | 'kick' | 'file';
export interface Spec { id: string; dest: Dest; key: string | null; url: string | null; theme: string; lockup: string; genre: string | null; look: string | null; mood: string | null; hide?: string | null; folof?: string | null; drift?: string | null }
export interface Row { spec: Spec; status: StreamStatus | null; log: string[] }
export interface Streams { manager: boolean; rows: Row[]; problems: string[]; gpu: number | null; build: string; dirty: number; ready: string | null }
export interface Prepared { nonce: string; build: string; frameAt: number; frame: string; dest: string; phrase: string; expiresAt: number }
/** The destinations the page offers: each live one names the Keychain item its key is read from at Go live (the same
 *  defaults as station-virtual/config.ts DEFAULT_KEY; a test checks they match). Kick has no default ingest: each
 *  account has its own, the dashboard's Stream URL, so the page asks for it. */
export interface DestInfo { value: Dest; label: string; key: string | null; needsUrl: boolean }
export const DESTS: readonly DestInfo[] = [
  { value: 'file', label: 'File (never leaves this Mac)', key: null, needsUrl: false },
  { value: 'twitch', label: 'Twitch', key: 'ozo-twitch-stream-key', needsUrl: false },
  { value: 'youtube', label: 'YouTube', key: 'ozo-youtube-stream-key', needsUrl: false },
  { value: 'kick', label: 'Kick', key: 'ozo-kick-stream-key', needsUrl: true },
];
export const destInfo = (d: string) => DESTS.find((x) => x.value === d) ?? DESTS[0];
/** The Terminal command that stores a key (it asks for the value, so the key never shows or lands in a file). */
export const keychainCommand = (service: string) => `security add-generic-password -a "$USER" -s ${service} -w`;
/** A Kick Stream URL as the page takes it: rtmp(s)://host/app, no spaces, and no key in it (Kick's keys start sk_). */
export function ingestUrlProblem(url: string): string | null {
  const u = url.trim().replace(/\/+$/, '');
  if (!u) return 'Paste the Stream URL from the dashboard';
  if (!/^rtmps?:\/\/[^\s/]+\/[^\s]+$/.test(u)) return 'An rtmps://…/app address';
  if (/\/sk_|\/live_/i.test(u)) return 'That has the stream key in it: paste only the Stream URL';
  return null;
}
export interface Link { tailnet: boolean; name: string | null; url: string | null; why: string | null }

/** Twitch's ceiling for video plus audio; YouTube takes more, so the stricter one is the line drawn. */
export const CAP_KBPS = 6000;
export type Tone = 'live' | 'ok' | 'warn' | 'error' | 'neutral';

/** The bitrate read-out: what goes out against the cap. A test copies the page's own stream (often over the cap);
 *  live always re-encodes under it, so only live over the cap is a problem. */
export function capInfo(s: StreamStatus): { kbps: number | null; share: number; tone: Tone; text: string; value: string; note: string } {
  const kbps = s.outKbps ?? (s.kbps || null);
  if (kbps === null) return { kbps: null, share: 0, tone: 'neutral', text: 'no bitrate yet', value: '—', note: 'no bitrate yet' };
  const over = kbps > CAP_KBPS, live = s.mode === 'live';
  const value = `${(kbps / 1000).toFixed(1)} Mb/s`, of = `of ${CAP_KBPS / 1000} Mb/s`;
  const why = over && !live ? 'test copy: live re-encodes under the cap' : over ? 'over the cap' : '';
  return { kbps, share: Math.min(1, kbps / CAP_KBPS), tone: over ? (live ? 'error' : 'neutral') : 'ok', text: `${(kbps / 1000).toFixed(1)} ${of}${over && !live ? ` (${why})` : over ? ` — ${why}` : ''}`, value, note: why ? `${of} · ${why}` : of };
}
export const stateTone = (s: StreamStatus): Tone => (s.state === 'recording' ? (s.mode === 'live' ? 'live' : 'ok') : s.state === 'error' ? 'error' : s.state === 'stalled' ? 'warn' : 'neutral');
/** dBFS to a 0..1 meter (-60 dB at the bottom). */
export const audioShare = (db: number | null) => (db === null ? 0 : Math.max(0, Math.min(1, (db + 60) / 60)));
export function pictureInfo(s: StreamStatus): { tone: Tone; text: string; value: string; note: string } {
  if (s.holoLuma === null) return { tone: 'neutral', text: 'picture: waiting', value: 'waiting', note: '' };
  return dark(s.holoLuma, s.holoSpread)
    ? { tone: 'warn', text: `picture near black (luma ${s.holoLuma})`, value: 'near black', note: `luma ${s.holoLuma}` }
    : { tone: 'ok', text: `picture ok (luma ${s.holoLuma} ±${s.holoSpread})`, value: 'ok', note: `luma ${s.holoLuma} ±${s.holoSpread}` };
}
/** The Go live box: the answer is right once it matches the phrase (spaces and case aside). */
export const phraseOk = (typed: string, phrase: string) => typed.trim().replace(/\s+/g, ' ').toLowerCase() === phrase.toLowerCase();
export const fmtUptime = (s: number | undefined) => (s === undefined ? '' : s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);
/** Quick owner commands per stream (the same ones chat's owner has). */
export const QUICK = ['!drop', '!build', '!breakdown', '!keygen', '!hyperspace', '!confetti', '!skip'] as const;
