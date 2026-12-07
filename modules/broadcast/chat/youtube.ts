// YouTube Live Chat adapter: reads the stream's chat for commands, votes and reactions. Off until the owner adds a
// credential to the Keychain AND turns it on in station.json ("chat": { "youtube": { "enabled": true, ... } }).
//
// What the YouTube Data API docs said (checked 6 Dec 2026, developers.google.com/youtube/v3/live/docs and
// determine_quota_cost):
//  - liveChatMessages.list: 5 units a call; returns pollingIntervalMillis (wait at least that long), nextPageToken,
//    offlineAt once the stream has ended. An API key works for public chats; members-only or paygated chats and poll
//    tallies need OAuth.
//  - liveChatMessages.streamList: server streaming, also as HTTP GET /youtube/v3/liveChat/messages/stream (gRPC
//    transcoding, so the body is a JSON array that arrives piece by piece). 5 units a call; the server closes each
//    stream after about 10 s; reopen with the last nextPageToken. It omits pollingIntervalMillis. The docs recommend it
//    to cut polling. Preferred here, with list as the fallback when the stream fails.
//  - liveBroadcasts.list 1 unit (OAuth only, finds snippet.liveChatId); videos.list 1 unit (an API key is enough:
//    liveStreamingDetails.activeLiveChatId for the video id in station.json).
//  - Native polls exist: liveChatMessages.insert (20 units) with snippet.type pollEvent and pollDetails.metadata
//    {questionText ≤100, options[2..4] {optionText ≤35}}; liveChatMessages.transition (20 units) closes one; the
//    active poll comes back as activePollItem with tallies (OAuth). Supported below behind "nativePolls" (OAuth only).
//  - Default quota: 10,000 units a day shared by every call, reset at midnight Pacific. At 5 units a read that is 2,000
//    reads a day, about one every 43 s for a 24/7 stream: the adapter spaces its calls to stay inside "dailyBudget"
//    (default 8,000) and stops for the day if it reaches it. Messages are not lost by waiting: the page token resumes.
//  - Event types used: textMessageEvent, superChatEvent, superStickerEvent, newSponsorEvent, memberMilestoneChatEvent,
//    membershipGiftingEvent. New subscribers are not chat events, so there is no subscriber flourish from YouTube.
//
// Secrets: the API key or OAuth access token live only in the Keychain (services below), are read at start, held in
// memory, sent only to googleapis.com, and redacted from every error. OAuth access tokens expire after about an hour;
// refreshing them is not built (add a fresh one, or use an API key for a public stream).
import { cleanName } from './owner';
import { existsSync, readFileSync } from 'node:fs';
import { configFile } from '../config';
import { redact } from '../ffmpeg';
import { readSecret } from '../keychain';
import { userHash, type ChatKind, type ChatMessage, type ChatRole, type ChatSource, type SourceStatus } from './types';

export const CHAT_SERVICES = { apiKey: 'ozo-youtube-api-key', oauth: 'ozo-youtube-oauth-token' } as const;
export const COST = { list: 5, streamList: 5, insert: 20, transition: 20, broadcasts: 1, videos: 1 } as const;
export const DAILY_LIMIT = 10_000;
const API = 'https://youtube.googleapis.com/youtube/v3';

export interface YouTubeChatConfig { enabled: boolean; videoId: string | null; dailyBudget: number; nativePolls: boolean; stream: boolean }
export function readChatConfig(file = configFile()): YouTubeChatConfig {
  let y: Partial<YouTubeChatConfig> = {};
  try { if (existsSync(file)) y = (JSON.parse(readFileSync(file, 'utf8')) as { chat?: { youtube?: Partial<YouTubeChatConfig> } }).chat?.youtube ?? {}; } catch { /* defaults */ }
  return { enabled: y.enabled === true, videoId: typeof y.videoId === 'string' ? y.videoId : null, dailyBudget: Math.min(DAILY_LIMIT, Number(y.dailyBudget) > 0 ? Number(y.dailyBudget) : 8000), nativePolls: y.nativePolls === true, stream: y.stream !== false };
}

/** YouTube's quota day (midnight Pacific). */
export const pacificDay = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(t));
/** The shortest gap between reads that keeps a day of reads inside the budget. */
export const budgetGapMs = (budget: number, cost = COST.list) => Math.ceil(86_400_000 / Math.max(1, Math.floor(budget / cost)));

interface Item { id?: string; snippet?: { type?: string; publishedAt?: string; displayMessage?: string; textMessageDetails?: { messageText?: string }; superChatDetails?: { userComment?: string }; superStickerDetails?: unknown; memberMilestoneChatDetails?: { userComment?: string }; pollDetails?: unknown }; authorDetails?: { channelId?: string; displayName?: string; isChatOwner?: boolean; isChatModerator?: boolean } }
interface ListResponse { items?: Item[]; nextPageToken?: string; pollingIntervalMillis?: number; offlineAt?: string; activePollItem?: Item; error?: { code?: number; message?: string } }

const KIND: Record<string, ChatKind> = { textMessageEvent: 'text', superChatEvent: 'superchat', superStickerEvent: 'superchat', newSponsorEvent: 'member', memberMilestoneChatEvent: 'member', membershipGiftingEvent: 'member' };

/** Split a JSON array that arrives in pieces into its objects (the streamList body). */
export class ArraySplitter {
  private buf = ''; private depth = 0; private inStr = false; private esc = false; private start = -1;
  push(text: string): unknown[] {
    const out: unknown[] = [];
    const base = this.buf.length; this.buf += text;
    for (let i = base; i < this.buf.length; i++) {
      const c = this.buf[i];
      if (this.inStr) { if (this.esc) this.esc = false; else if (c === '\\') this.esc = true; else if (c === '"') this.inStr = false; continue; }
      if (c === '"') this.inStr = true;
      else if (c === '{') { if (this.depth++ === 0) this.start = i; }
      else if (c === '}' && --this.depth === 0 && this.start >= 0) {
        try { out.push(JSON.parse(this.buf.slice(this.start, i + 1))); } catch { /* skip a broken piece */ }
        this.buf = this.buf.slice(i + 1); i = -1; this.start = -1;
      }
    }
    if (this.depth === 0 && this.start < 0) this.buf = '';
    return out;
  }
}

export interface YouTubeDeps { fetch?: typeof fetch; secret?: (s: string) => string | null; config?: () => YouTubeChatConfig; now?: () => number; sleep?: (ms: number) => Promise<void>; salt: string }

export class YouTubeSource implements ChatSource {
  readonly name = 'YouTube live chat';
  private f: typeof fetch; private now: () => number;
  private on: ((m: ChatMessage) => void) | null = null;
  private running = false;
  private key: string | null = null; private token: string | null = null;
  chatId: string | null = null;
  private page: string | undefined;
  private used = 0; private calls = 0; private day = '';
  private why = 'off'; private lastError: string | null = null; private interval = 0;
  private streamOk = true;
  activePoll: Item | null = null;
  constructor(private d: YouTubeDeps) { this.f = d.fetch ?? fetch; this.now = d.now ?? Date.now; }

  private cfg() { return (this.d.config ?? readChatConfig)(); }
  private secrets = () => [this.key, this.token];
  private count(cost: number) {
    const day = pacificDay(this.now());
    if (day !== this.day) { this.day = day; this.used = 0; this.calls = 0; }
    this.used += cost; this.calls++;
  }
  private overBudget() { const day = pacificDay(this.now()); return day === this.day && this.used >= this.cfg().dailyBudget; }
  private fail(e: unknown) { this.lastError = redact(e instanceof Error ? e.message : String(e), this.secrets()).replace(/key=[^&\s]+/g, 'key=****'); return this.lastError; }

  private async call(path: string, params: Record<string, string>, cost: number, init: RequestInit = {}): Promise<Response> {
    const u = new URL(API + path);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    const headers: Record<string, string> = { Accept: 'application/json', ...(init.headers as Record<string, string> | undefined) };
    if (this.token) headers.Authorization = `Bearer ${this.token}`; else if (this.key) u.searchParams.set('key', this.key);
    this.count(cost);
    const r = await this.f(u, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(35_000) });
    if (r.status === 401) throw new Error('YouTube refused the credential (401): add a fresh one to the Keychain');
    if (r.status === 403) { const j = (await r.json().catch(() => ({}))) as ListResponse; throw new Error(`YouTube said 403: ${j.error?.message ?? 'forbidden'}`); }
    if (!r.ok) throw new Error(`YouTube answered ${r.status}`);
    return r;
  }

  /** Read the credentials and find the chat. False (with a reason in status) when it can't run. */
  async prepare(): Promise<boolean> {
    const c = this.cfg(), sec = this.d.secret ?? readSecret;
    if (!c.enabled) { this.why = 'off in station.json (chat.youtube.enabled)'; return false; }
    this.token = sec(CHAT_SERVICES.oauth); this.key = this.token ? null : sec(CHAT_SERVICES.apiKey);
    if (!this.token && !this.key) { this.why = `no credential in the Keychain (${CHAT_SERVICES.apiKey} or ${CHAT_SERVICES.oauth})`; return false; }
    try {
      if (this.token && !c.videoId) {
        const j = (await (await this.call('/liveBroadcasts', { part: 'snippet', broadcastStatus: 'active', broadcastType: 'all' }, COST.broadcasts)).json()) as { items?: { snippet?: { liveChatId?: string } }[] };
        this.chatId = j.items?.find((i) => i.snippet?.liveChatId)?.snippet?.liveChatId ?? null;
      } else if (c.videoId) {
        const j = (await (await this.call('/videos', { part: 'liveStreamingDetails', id: c.videoId }, COST.videos)).json()) as { items?: { liveStreamingDetails?: { activeLiveChatId?: string } }[] };
        this.chatId = j.items?.[0]?.liveStreamingDetails?.activeLiveChatId ?? null;
      } else { this.why = 'an API key needs chat.youtube.videoId in station.json'; return false; }
    } catch (e) { this.why = 'could not find the live chat: ' + this.fail(e); return false; }
    if (!this.chatId) { this.why = 'no live chat found (is the stream live?)'; return false; }
    this.why = 'reading';
    return true;
  }

  private take(items: Item[] | undefined) {
    for (const it of items ?? []) {
      const s = it.snippet ?? {}, type = s.type ?? '';
      if (type === 'pollEvent') { this.activePoll = it; continue; }
      const kind = KIND[type]; if (!kind) continue;
      const a = it.authorDetails ?? {};
      const role: ChatRole = a.isChatOwner ? 'owner' : a.isChatModerator ? 'moderator' : 'viewer';
      const text = s.textMessageDetails?.messageText ?? s.superChatDetails?.userComment ?? s.memberMilestoneChatDetails?.userComment ?? s.displayMessage ?? '';
      this.on?.({ id: it.id ?? '', at: Date.parse(s.publishedAt ?? '') || this.now(), userHash: userHash(this.d.salt, a.channelId ?? 'unknown'), text, kind, role, platform: 'youtube', name: cleanName(a.displayName ?? '') || undefined });
    }
  }
  private ended(j: ListResponse) { if (j.offlineAt) { this.why = 'the stream is offline'; this.running = false; return true; } return false; }

  /** One read. Returns how long to wait before the next one. */
  async step(): Promise<number> {
    const c = this.cfg(), gap = budgetGapMs(c.dailyBudget);
    if (this.overBudget()) { this.why = 'daily quota budget reached: waiting for midnight Pacific'; return 10 * 60_000; }
    const params: Record<string, string> = { liveChatId: this.chatId!, part: 'id,snippet,authorDetails', maxResults: '500' };
    if (this.page) params.pageToken = this.page;
    const t0 = this.now();
    try {
      if (c.stream && this.streamOk) {
        const r = await this.call('/liveChat/messages/stream', params, COST.streamList);
        const sp = new ArraySplitter(), dec = new TextDecoder();
        for await (const part of r.body as unknown as AsyncIterable<Uint8Array>) {
          for (const o of sp.push(dec.decode(part, { stream: true })) as ListResponse[]) {
            if (o.nextPageToken) this.page = o.nextPageToken;
            if (o.activePollItem) this.activePoll = o.activePollItem;
            this.take(o.items);
            if (this.ended(o)) return 0;
          }
        }
        this.interval = Math.max(0, gap - (this.now() - t0));
      } else {
        const j = (await (await this.call('/liveChat/messages', params, COST.list)).json()) as ListResponse;
        if (j.nextPageToken) this.page = j.nextPageToken;
        if (j.activePollItem) this.activePoll = j.activePollItem;
        this.take(j.items);
        if (this.ended(j)) return 0;
        this.interval = Math.max(j.pollingIntervalMillis ?? 0, gap);
      }
      this.lastError = null; this.why = 'reading';
      return this.interval;
    } catch (e) {
      this.fail(e);
      if (c.stream && this.streamOk && !/40[13]/.test(this.lastError ?? '')) { this.streamOk = false; return 1000; } // fall back to list
      return Math.max(gap, 30_000);
    }
  }

  start(on: (m: ChatMessage) => void) {
    this.on = on;
    if (this.running) return;
    this.running = true;
    const sleep = this.d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    void (async () => {
      if (!(await this.prepare())) { this.running = false; return; }
      while (this.running) { const w = await this.step(); if (this.running) await sleep(w); }
    })();
  }
  stop() { this.running = false; this.on = null; this.key = null; this.token = null; }

  /** A native YouTube poll (OAuth, nativePolls on): 2-4 options. Returns its message id, or null when not allowed. */
  async createPoll(question: string, options: string[]): Promise<string | null> {
    if (!this.cfg().nativePolls || !this.token || !this.chatId) return null;
    try {
      const r = await this.call('/liveChat/messages', { part: 'snippet' }, COST.insert, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ snippet: { liveChatId: this.chatId, type: 'pollEvent', pollDetails: { metadata: { questionText: question.slice(0, 100), options: options.slice(0, 4).map((o) => ({ optionText: o.slice(0, 35) })) } } } }) });
      return ((await r.json()) as { id?: string }).id ?? null;
    } catch (e) { this.fail(e); return null; }
  }
  async closePoll(id: string): Promise<boolean> {
    if (!this.token) return false;
    try { await this.call('/liveChat/messages/transition', { id, status: 'closed' }, COST.transition, { method: 'POST' }); return true; } catch (e) { this.fail(e); return false; }
  }

  status(): SourceStatus {
    const c = this.cfg();
    return { name: this.name, on: this.running, why: this.why, lastError: this.lastError, intervalMs: this.interval, mode: c.stream && this.streamOk ? 'streamList' : 'list',
      quota: { used: this.day === pacificDay(this.now()) ? this.used : 0, budget: c.dailyBudget, limit: DAILY_LIMIT, calls: this.calls, day: this.day || pacificDay(this.now()) } };
  }
}
