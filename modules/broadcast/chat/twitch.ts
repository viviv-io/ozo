// Twitch chat: read over IRC on a WebSocket (wss://irc-ws.chat.twitch.tv:443). Off unless station.json has
// "chat": { "twitch": { "enabled": true, "channel": "<channel>" } }. It reads anonymously (as justinfan<number>, no
// PASS line) until an account is linked: an OAuth token in the Keychain (service ozo-twitch-chat-token) plus
// "login" in station.json. The token is read at connect, kept in memory, sent only to Twitch, and redacted from every
// error and status. It reads; it sends a chat line only for the cheat sheet's short replies (!stations, !looks,
// !commands), and only with a linked account and "reply": true in station.json (off by default). Fixed words only.
//  - Tags (twitch.tv/tags) give roles: broadcaster is the owner, mod the moderators. Viewers are hashed from user-id.
//  - Bits (a cheer) count like a Super Chat; sub, resub, subgift and submysterygift (USERNOTICE) are subscribers.
//    Both fire a flourish. PING gets PONG; RECONNECT, a close or an error reconnects with backoff.
import { existsSync, readFileSync } from 'node:fs';
import { configFile } from '../config';
import { backoff, redact } from '../ffmpeg';
import { readSecret } from '../keychain';
import { cleanName } from './owner';
import { userHash, type ChatKind, type ChatMessage, type ChatRole, type ChatSource, type SourceStatus } from './types';

export const TWITCH_TOKEN_SERVICE = 'ozo-twitch-chat-token';
export const TWITCH_IRC = 'wss://irc-ws.chat.twitch.tv:443';

export interface TwitchConfig { enabled: boolean; channel: string | null; login: string | null; reply?: boolean }
const NAME = /^[a-z0-9_]{3,25}$/;
export function readTwitchConfig(file = configFile()): TwitchConfig {
  let t: Partial<TwitchConfig> = {};
  try { if (existsSync(file)) t = (JSON.parse(readFileSync(file, 'utf8')) as { chat?: { twitch?: Partial<TwitchConfig> } }).chat?.twitch ?? {}; } catch { /* defaults */ }
  const ch = typeof t.channel === 'string' ? t.channel.replace(/^#/, '').toLowerCase() : '';
  const login = typeof t.login === 'string' ? t.login.toLowerCase() : '';
  return { enabled: t.enabled === true, channel: NAME.test(ch) ? ch : null, login: NAME.test(login) ? login : null, reply: t.reply === true };
}

// ---------- IRC lines ----------
export interface IrcLine { tags: Record<string, string>; prefix: string; command: string; params: string[]; trailing: string | null }
const unescapeTag = (v: string) => v.replace(/\\(.)/g, (_, c: string) => ({ s: ' ', ':': ';', '\\': '\\', r: '\r', n: '\n' } as Record<string, string>)[c] ?? c);
export function parseIrc(raw: string): IrcLine | null {
  let s = raw.replace(/\r$/, ''); if (!s) return null;
  const tags: Record<string, string> = {};
  if (s.startsWith('@')) {
    const i = s.indexOf(' '); if (i < 0) return null;
    for (const kv of s.slice(1, i).split(';')) { const j = kv.indexOf('='); if (j < 0) tags[kv] = ''; else tags[kv.slice(0, j)] = unescapeTag(kv.slice(j + 1)); }
    s = s.slice(i + 1);
  }
  let prefix = '';
  if (s.startsWith(':')) { const i = s.indexOf(' '); if (i < 0) return null; prefix = s.slice(1, i); s = s.slice(i + 1); }
  let trailing: string | null = null;
  const t = s.indexOf(' :'); if (t >= 0) { trailing = s.slice(t + 2); s = s.slice(0, t); }
  const [command, ...params] = s.split(' ').filter(Boolean);
  return command ? { tags, prefix, command: command.toUpperCase(), params, trailing } : null;
}

const SUBS = new Set(['sub', 'resub', 'subgift', 'submysterygift', 'giftpaidupgrade', 'primepaidupgrade']);
/** One IRC line to a chat message (or null for anything that isn't chat, a cheer or a subscription). */
export function toMessage(l: IrcLine, salt: string, now: number): ChatMessage | null {
  if (l.command !== 'PRIVMSG' && l.command !== 'USERNOTICE') return null;
  let kind: ChatKind = 'text';
  if (l.command === 'USERNOTICE') { if (!SUBS.has(l.tags['msg-id'] ?? '')) return null; kind = 'subscriber'; }
  else if (Number(l.tags.bits) > 0) kind = 'superchat';
  const badges = l.tags.badges ?? '';
  // the owner from verified tags only: the broadcaster badge, or the sender's id equal to the channel's (room) id
  const uid = l.tags['user-id'] ?? '', room = l.tags['room-id'] ?? '';
  // Shared Chat: a message from a partner channel (source-room-id not ours) is always a viewer's here
  const src = l.tags['source-room-id'] ?? '', guest = src !== '' && src !== room;
  const role: ChatRole = guest ? 'viewer' : /(^|,)broadcaster\//.test(badges) || (uid !== '' && uid === room) ? 'owner' : l.tags.mod === '1' || /(^|,)moderator\//.test(badges) ? 'moderator' : 'viewer';
  const who = l.tags['user-id'] || l.tags.login || l.prefix.split('!')[0] || 'unknown';
  return { id: l.tags.id ?? `tw-${now}`, at: Number(l.tags['tmi-sent-ts']) || now, userHash: userHash(salt, 'twitch:' + who), text: l.trailing ?? '', kind, role, platform: 'twitch', name: cleanName(l.tags['display-name'] || l.tags.login || l.prefix.split('!')[0] || '') || undefined };
}

// ---------- the socket ----------
export interface WsLike { send(data: string): void; close(): void; onopen: (() => void) | null; onmessage: ((e: { data: unknown }) => void) | null; onclose: (() => void) | null; onerror: ((e: unknown) => void) | null }
export type WsFactory = (url: string) => WsLike;
export interface TwitchDeps { salt: string; ws?: WsFactory; secret?: (s: string) => string | null; config?: () => TwitchConfig; now?: () => number; schedule?: (f: () => void, ms: number) => unknown; rand?: () => number }

export class TwitchSource implements ChatSource {
  readonly name = 'Twitch chat';
  private on: ((m: ChatMessage) => void) | null = null;
  private sock: WsLike | null = null;
  private running = false;
  private token: string | null = null;
  private why = 'off'; private lastError: string | null = null;
  private attempt = 0; reconnects = 0;
  private account = false;
  private joined = false;
  constructor(private d: TwitchDeps) {}
  private cfg() { return (this.d.config ?? readTwitchConfig)(); }
  private now() { return (this.d.now ?? Date.now)(); }
  private fail(e: unknown) { this.lastError = redact(e instanceof Error ? e.message : String(e), [this.token, this.token ? `oauth:${this.token}` : null]).replace(/oauth:[^\s'"]+/gi, 'oauth:****'); }

  start(on: (m: ChatMessage) => void) {
    this.on = on;
    if (this.running) return;
    const c = this.cfg();
    if (!c.enabled) { this.why = 'off in station.json (chat.twitch.enabled)'; return; }
    if (!c.channel) { this.why = 'no channel in station.json (chat.twitch.channel)'; return; }
    this.running = true;
    this.connect();
  }

  /** The lines sent on connect: tags and commands, then PASS/NICK (an account) or NICK justinfan (anonymous), then JOIN. */
  loginLines(c: TwitchConfig, token: string | null, rand = this.d.rand ?? Math.random): string[] {
    const caps = 'CAP REQ :twitch.tv/tags twitch.tv/commands';
    if (token && c.login) return [caps, `PASS oauth:${token.replace(/^oauth:/i, '')}`, `NICK ${c.login}`, `JOIN #${c.channel}`];
    return [caps, `NICK justinfan${10000 + Math.floor(rand() * 89999)}`, `JOIN #${c.channel}`];
  }

  private connect() {
    if (!this.running) return;
    const c = this.cfg();
    this.token = c.login ? (this.d.secret ?? readSecret)(TWITCH_TOKEN_SERVICE) : null;
    this.account = Boolean(this.token && c.login);
    this.why = 'connecting'; this.joined = false;
    let s: WsLike;
    try { s = (this.d.ws ?? ((u) => new WebSocket(u) as unknown as WsLike))(TWITCH_IRC); } catch (e) { this.fail(e); this.retry(); return; }
    this.sock = s;
    s.onopen = () => { for (const l of this.loginLines(c, this.token)) s.send(l); };
    s.onmessage = (e) => { for (const raw of String(e.data).split('\n')) this.line(raw, s); };
    s.onerror = (e) => { this.fail((e as { message?: string })?.message ?? 'socket error'); };
    s.onclose = () => { if (this.sock === s) { this.sock = null; this.retry(); } };
  }
  private retry() {
    if (!this.running) return;
    const wait = backoff(this.attempt++, this.d.rand);
    this.reconnects++;
    this.why = `reconnecting in ${Math.round(wait / 1000)} s`;
    (this.d.schedule ?? setTimeout)(() => this.connect(), wait);
  }
  private line(raw: string, s: WsLike) {
    const l = parseIrc(raw); if (!l) return;
    switch (l.command) {
      case 'PING': s.send(`PONG :${l.trailing ?? 'tmi.twitch.tv'}`); return;
      case 'RECONNECT': this.why = 'Twitch asked to reconnect'; try { s.close(); } catch { /* closing */ } return;
      case 'NOTICE': if (/login|auth/i.test(l.trailing ?? '')) { this.fail(`Twitch: ${l.trailing}`); this.why = 'login failed: add a fresh token, or remove it to read anonymously'; } return;
      case 'JOIN': case '366': this.joined = true; this.attempt = 0; this.why = this.account ? 'reading (account)' : 'reading (anonymous)'; this.lastError = null; return;
    }
    const m = toMessage(l, this.d.salt, this.now());
    if (m) this.on?.(m);
  }
  /** One line to the channel's chat: only with a linked account, "reply": true, and while joined. No newlines, no
   *  slash or dot commands, at most 480 characters. Returns whether it went. */
  say(text: string): boolean {
    const c = this.cfg(), s = this.sock;
    if (!c.reply || !this.account || !this.joined || !s || !c.channel) return false;
    const t = text.replace(/[\r\n\u0000-\u001f]+/g, ' ').replace(/^[/.]+/, '').trim().slice(0, 480);
    if (!t) return false;
    try { s.send(`PRIVMSG #${c.channel} :${t}`); return true; } catch (e) { this.fail(e); return false; }
  }
  stop() { this.running = false; this.on = null; this.token = null; const s = this.sock; this.sock = null; try { s?.close(); } catch { /* closed */ } this.why = 'off'; }
  status(): SourceStatus { return { name: this.name, on: this.running && this.joined, why: this.why, lastError: this.lastError, mode: this.account ? 'account' : 'anonymous', reconnects: this.reconnects }; }
}
