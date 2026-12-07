// Chat on the station: shared shapes. A viewer is only ever a short hash; chat text never reaches the screen.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type ChatKind = 'text' | 'superchat' | 'member' | 'subscriber';
export type ChatRole = 'viewer' | 'moderator' | 'owner';
export type ChatPlatform = 'youtube' | 'twitch' | 'sim';
export interface ChatMessage {
  id: string;
  at: number;
  /** sha1(salt + channel id), first 8 hex characters. Never a name. */
  userHash: string;
  /** Read for commands and mood only; never shown, never logged. */
  text: string;
  kind: ChatKind;
  role: ChatRole;
  /** Where it came from (shown on the dashboard; never who). */
  platform: ChatPlatform;
  /** The sender's public chat name, cleaned (letters, digits, _). Held in memory only, for !spotlight of someone
   *  chatting now; never logged, never shown unless the owner spotlights them and they haven't opted out. */
  name?: string;
}
export interface SourceStatus {
  name: string;
  on: boolean;
  why: string;
  /** Quota units used today (YouTube's day ends at midnight Pacific), and the budget the adapter keeps to. */
  quota?: { used: number; budget: number; limit: number; calls: number; day: string };
  lastError?: string | null;
  intervalMs?: number;
  mode?: string;
  reconnects?: number;
}
export interface ChatSource {
  readonly name: string;
  start(onMessage: (m: ChatMessage) => void): void;
  stop(): void;
  status(): SourceStatus;
}

/** A per-install salt (kept in the station's ignored data folder) so hashes can't be matched across installs. */
export function installSalt(file: string): string {
  try { if (existsSync(file)) { const s = readFileSync(file, 'utf8').trim(); if (s.length >= 16) return s; } } catch { /* make a new one */ }
  const s = randomBytes(16).toString('hex');
  try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, s, { mode: 0o600 }); } catch { /* memory only */ }
  return s;
}
export const userHash = (salt: string, channelId: string) => createHash('sha1').update(salt + ':' + channelId).digest('hex').slice(0, 8);
