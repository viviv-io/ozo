// The Streams page's pure pieces: what the manager sends, the health read-outs (bitrate against the platform cap,
// audio, picture) and the Go live phrase check. Tested.
import type { StreamStatus } from '../../../../station-virtual/core/types';
import { dark } from '../../broadcast/virtual';

export interface Spec { id: string; dest: 'twitch' | 'youtube' | 'file'; key: string | null; url: string | null; theme: string; lockup: string; genre: string | null; look: string | null; mood: string | null; hide?: string | null; folof?: string | null; drift?: string | null }
export interface Row { spec: Spec; status: StreamStatus | null; log: string[] }
export interface Streams { manager: boolean; rows: Row[]; problems: string[]; gpu: number | null; build: string; dirty: number; ready: string | null }
export interface Prepared { nonce: string; build: string; frameAt: number; frame: string; dest: string; phrase: string; expiresAt: number }
export interface Link { tailnet: boolean; name: string | null; url: string | null; why: string | null }

/** Twitch's ceiling for video plus audio; YouTube takes more, so the stricter one is the line drawn. */
export const CAP_KBPS = 6000;
export type Tone = 'live' | 'ok' | 'warn' | 'error' | 'neutral';

/** The bitrate read-out: what goes out against the cap. A test copies the page's own stream (often over the cap);
 *  live always re-encodes under it, so only live over the cap is a problem. */
export function capInfo(s: StreamStatus): { kbps: number | null; share: number; tone: Tone; text: string } {
  const kbps = s.outKbps ?? (s.kbps || null);
  if (kbps === null) return { kbps: null, share: 0, tone: 'neutral', text: 'no bitrate yet' };
  const over = kbps > CAP_KBPS, live = s.mode === 'live';
  return { kbps, share: Math.min(1, kbps / CAP_KBPS), tone: over ? (live ? 'error' : 'neutral') : 'ok', text: `${(kbps / 1000).toFixed(1)} of ${CAP_KBPS / 1000} Mb/s${over && !live ? ' (test copy: live re-encodes under the cap)' : over ? ' — over the cap' : ''}` };
}
export const stateTone = (s: StreamStatus): Tone => (s.state === 'recording' ? (s.mode === 'live' ? 'live' : 'ok') : s.state === 'error' ? 'error' : s.state === 'stalled' ? 'warn' : 'neutral');
/** dBFS to a 0..1 meter (-60 dB at the bottom). */
export const audioShare = (db: number | null) => (db === null ? 0 : Math.max(0, Math.min(1, (db + 60) / 60)));
export function pictureInfo(s: StreamStatus): { tone: Tone; text: string } {
  if (s.holoLuma === null) return { tone: 'neutral', text: 'picture: waiting' };
  return dark(s.holoLuma, s.holoSpread) ? { tone: 'warn', text: `picture near black (luma ${s.holoLuma})` } : { tone: 'ok', text: `picture ok (luma ${s.holoLuma} ±${s.holoSpread})` };
}
/** The Go live box: the answer is right once it matches the phrase (spaces and case aside). */
export const phraseOk = (typed: string, phrase: string) => typed.trim().replace(/\s+/g, ' ').toLowerCase() === phrase.toLowerCase();
export const fmtUptime = (s: number | undefined) => (s === undefined ? '' : s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);
/** Quick owner commands per stream (the same ones chat's owner has). */
export const QUICK = ['!drop', '!build', '!breakdown', '!keygen', '!hyperspace', '!confetti', '!skip'] as const;
