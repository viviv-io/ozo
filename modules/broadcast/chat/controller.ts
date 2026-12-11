// Chat control for the station: commands, reactions, and polls when the crowd is big. It reads chat from the test-chat
// simulator and (when on) YouTube, and hands the Broadcast page one small Effects snapshot. Viewers are short hashes;
// their text is read and dropped (kept in memory only for the optional local mood tag), never shown or logged.
//  - Direct mode (a few viewers): allow-listed commands act at once, within per-viewer and global limits.
//  - Poll mode (many viewers; thresholds with hysteresis): commands become votes or requests, and short polls (60-90 s)
//    pick the next song (3 of his), the next look (3 allowed) or the vibe. Winners wait for a musical boundary.
//  - Reactions: activity, emoji and mood colour the stream within gentle caps.
//  - Owner commands (owner.ts, registry.ts): the channel owner, checked from verified platform fields, acts at once
//    (genre, look, theme, drops, visuals...). An owner pick closes a running poll ("owner picked"); !lock keeps viewers
//    from changing the genre, look or theme. Each shows a short toast in the overlay and is logged on the dashboard.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, findLook, parseCommand, triggers, VIBES, type Command, type Look, type Vibe } from './commands';
import { Bucket, Limits } from './limits';
import { cleanName, GENRES_ON_AIR, ownerToast, parseOwner, QUIET, type OwnerCommand } from './owner';
import { def, OWNER_RATE } from './registry';
import { reply, sheet } from './cheatsheet';
import { CURATED as SYNCED } from '../../ozo-fm/stations';
import { THEMES, type ThemeId } from '../layout';
import { seeded, MockSource } from './mock';
import { Polls, three, type PollKind, type PollOption, type PollRecord, type PollView } from './poll';
import { modelMood, moodWord, Reactions } from './reactions';
import { installSalt, type ChatMessage, type ChatPlatform, type ChatSource, type SourceStatus } from './types';
import { TwitchSource, type WsFactory } from './twitch';
import { YouTubeSource } from './youtube';

export interface ChatSettings {
  /** The global switch: off means chat changes nothing at all. */
  enabled: boolean;
  commands: boolean;
  reactions: boolean;
  /** auto picks direct or poll by the crowd; direct or poll force one. */
  mode: 'auto' | 'direct' | 'poll';
  /** Into poll mode at or above either number; back to direct only below both of the lower ones. */
  pollUp: { chatters: number; rate: number };
  pollDown: { chatters: number; rate: number };
  /** In poll mode: a poll every few minutes, or sooner when this many requests pile up. */
  pollEveryMin: number;
  pollPile: number;
  pollSeconds: number;
  /** Optional mood tag from the local model (Ollama on this machine), once a minute. */
  ollama: boolean;
  /** 0..1: how much the stream holds back chat's reactions (Holo's calm). */
  calm: number;
  /** Minutes between theme polls (a viewer's !theme, or the dashboard). */
  themeCooldownMin: number;
  /** Minutes between the cheat sheet cycling in on stream (0: only on !commands). */
  sheetEveryMin: number;
}
export const CHAT_DEFAULTS: ChatSettings = { enabled: true, commands: true, reactions: true, mode: 'auto', pollUp: { chatters: 25, rate: 60 }, pollDown: { chatters: 15, rate: 35 }, pollEveryMin: 4, pollPile: 8, pollSeconds: 75, ollama: false, calm: 0, themeCooldownMin: 15, sheetEveryMin: 10 };

export interface Effects {
  /** Bumps whenever anything changes, so the page can skip a repaint. */
  seq: number;
  mode: 'direct' | 'poll';
  /** A look chat asked for (an allowed id) and its counter, so the page applies each request once. */
  look: string | null; lookSeq: number;
  vibe: Vibe;
  /** Small offsets on top of the station's own settings (all capped). */
  intensity: number; speed: number; energy: number; hue: number;
  /** Counters: the page fires one burst or flourish per step. */
  bursts: number; flourishes: number;
  vowel: string | null;
  overlay: { text: string; poll?: PollView } | null;
  /** A theme chat or the owner picked (until the saved setting catches up), and its counter. */
  theme: ThemeId | null; themeSeq: number;
  /** Owner commands for the page, newest last (the page applies each seq once). */
  owner: OwnerEvent[];
  /** A short line in the overlay (an owner command), and until when (ms epoch). */
  toast: { text: string; until: number } | null;
  /** A genre the owner queued: plays when the next Generate starts. */
  queue: { id: string; name: string } | null;
  locked: boolean;
  /** A list card on stream (!stations, !looks, !commands, or the cheat sheet cycling in), its counter and end (ms). */
  list: { kind: 'stations' | 'looks' | 'commands'; seq: number; until: number } | null;
}
export interface OwnerEvent { seq: number; at: number; cmd: OwnerCommand }
export interface OwnerLogLine { t: number; what: string; ok: boolean; platform: ChatPlatform }
export interface ChatStatus {
  settings: ChatSettings; mode: 'direct' | 'poll'; rate: number; chatters: number; mood: string; moodValue: number;
  last: { t: number; what: string; platform: ChatPlatform | null }[]; poll: PollView | null; history: PollRecord[]; sources: SourceStatus[]; requests: Record<PollKind, number>; effects: Effects;
  /** Owner commands (and refusals) for the dashboard; markers; whether "Your commands" is open (!help). */
  owner: OwnerLogLine[]; markers: { t: number; note: string }[]; help: boolean; helpSeq: number; locked: boolean;
  themePollIn: number;
  /** What viewers asked for lately (stations, looks, vibes, genres), newest first: fixed words and names only. */
  asks: { t: number; what: string; platform: ChatPlatform | null; done: boolean }[];
}
export interface ControllerDeps {
  looks: () => Look[]; songs: () => { id: string; title: string }[]; dataDir: string; now?: () => number; youtube?: boolean; twitch?: boolean; ws?: WsFactory; fetch?: typeof fetch; rand?: () => number;
  /** station.json "chat": { "ownerMods": true } lets moderators use owner commands (off by default). */
  ownerMods?: () => boolean;
  /** The theme on screen now (for the theme poll's choices). */
  theme?: () => ThemeId;
  /** A viewer's `!more <genre>`: a vote for the genre blend (blend.ts). Answers whether it counted. */
  genreVote?: (user: string, words: string) => 'counted' | 'off' | 'not-in-blend';
  /** A viewer's station (a direct pick or a poll winner): the stream tunes to it. Returns whether it did. */
  stationPick?: (id: string) => boolean;
  /** The station the stream plays now (null: its own mix), so a station poll offers others. */
  tuned?: () => string | null;
  /** Sends one line to the platform's chat (only when a linked account allows it); fixed words only. */
  reply?: (platform: ChatPlatform, text: string) => void;
  /** An owner command was taken (the autopilot hands control back). */
  onOwner?: (kind: string) => void;
}
const OWNER_EVENTS = 24, NAME_MS = 600_000;

const VIBE_NUDGE: Record<Vibe, number> = { calm: -1, steady: 0, drive: 1 };

export class ChatController {
  settings: ChatSettings = { ...CHAT_DEFAULTS };
  readonly sim: MockSource;
  readonly youtube: YouTubeSource | null;
  readonly twitch: TwitchSource | null;
  readonly reactions = new Reactions();
  readonly limits: Limits;
  readonly polls = new Polls();
  private now: () => number;
  private rand: () => number;
  private mode: 'direct' | 'poll' = 'direct';
  private modeSince = 0;
  private users = new Map<string, number>();
  private requests: Record<PollKind, number> = { song: 0, look: 0, vibe: 0, theme: 0, station: 0, owner: 0 };
  private asks: ChatStatus['asks'] = [];
  private lastSheet = 0; private lastReply = -Infinity;
  private ownerBucket: Bucket;
  private ownerLast = new Map<string, number>();
  private ownerSeq = 0;
  private ownerLog: OwnerLogLine[] = [];
  private markers: { t: number; note: string }[] = [];
  private names = new Map<string, { name: string; at: number }>();
  private optOut = new Set<string>();
  private help = false; private helpSeq = 0;
  private lastThemePoll = -Infinity;
  private lastPoll = 0;
  private texts: string[] = [];
  private lastModel = 0;
  private log: { t: number; what: string; platform: ChatPlatform | null }[] = [];
  private overlayText: { text: string; until: number } | null = null;
  private fx: Effects = { seq: 0, mode: 'direct', look: null, lookSeq: 0, vibe: 'steady', intensity: 0, speed: 0, energy: 0, hue: 0, bursts: 0, flourishes: 0, vowel: null, overlay: null, theme: null, themeSeq: 0, owner: [], toast: null, queue: null, locked: false, list: null };
  private song: string | null = null;
  private logFile: string;

  constructor(private d: ControllerDeps) {
    this.now = d.now ?? Date.now;
    this.rand = d.rand ?? seeded((this.now() >>> 0) || 1);
    this.limits = new Limits(undefined, this.now());
    this.ownerBucket = new Bucket(OWNER_RATE.burst, OWNER_RATE.perMinute, this.now());
    this.logFile = join(d.dataDir, 'chat-log.jsonl');
    this.sim = new MockSource(this.now);
    this.sim.start((m) => this.receive(m));
    const salt = d.youtube === false && d.twitch === false ? '' : installSalt(join(d.dataDir, 'chat-salt'));
    this.youtube = d.youtube === false ? null : new YouTubeSource({ salt, fetch: d.fetch, now: this.now });
    this.youtube?.start((m) => this.receive(m));
    this.twitch = d.twitch === false ? null : new TwitchSource({ salt, ws: d.ws });
    this.twitch?.start((m) => this.receive(m));
    this.modeSince = this.now();
  }
  /** The looks viewers may ask for now. */
  looks(): Look[] { return this.d.looks(); }
  get sources(): ChatSource[] { return [this.sim, ...(this.youtube ? [this.youtube] : []), ...(this.twitch ? [this.twitch] : [])]; }

  private note(what: string, user?: string, platform: ChatPlatform | null = null) {
    const e = { t: this.now(), what, platform };
    this.log.unshift(e); if (this.log.length > 50) this.log.pop();
    try { mkdirSync(dirname(this.logFile), { recursive: true }); appendFileSync(this.logFile, JSON.stringify({ ...e, user: user ?? null }) + '\n'); } catch { /* never stops chat */ }
  }
  private ask(what: string, platform: ChatPlatform | null, done: boolean) { this.asks.unshift({ t: this.now(), what, platform, done }); if (this.asks.length > 30) this.asks.pop(); }
  /** A list card on stream for a few seconds (the cheat sheet a little longer). */
  showList(kind: 'stations' | 'looks' | 'commands', ms = kind === 'commands' ? 14_000 : 9_000) { this.fx.list = { kind, seq: (this.fx.list?.seq ?? 0) + 1, until: this.now() + ms }; this.fx.seq++; if (kind === 'commands') this.lastSheet = this.now(); }
  /** The bot's reply, at most one every 15 s (Twitch's limits are far above this). */
  private say(platform: ChatPlatform, text: string) { const now = this.now(); if (!this.d.reply || now - this.lastReply < 15_000) return; this.lastReply = now; this.d.reply(platform, text); }
  private flash(text: string, ms = 8000) { this.overlayText = { text, until: this.now() + ms }; this.fx.seq++; }

  /** One chat message from any source. */
  receive(m: ChatMessage) {
    const now = this.now();
    this.users.set(m.userHash, now);
    if (m.name) { this.names.set(m.userHash, { name: m.name, at: now }); if (this.names.size > 5000) this.names.delete(this.names.keys().next().value!); }
    if (!this.settings.enabled) return;
    // the owner first: verified role only (never a name); moderators only when station.json allows
    if (m.role === 'owner' || (m.role === 'moderator' && this.d.ownerMods?.())) {
      const o = parseOwner(m.text, this.d.looks());
      if (o) { this.ownerCommand(o, m); return; }
    }
    this.texts.push(m.text.slice(0, 200)); if (this.texts.length > 60) this.texts.shift();
    if (this.settings.reactions) this.reactions.add(m.text, m.kind, now);
    if (!this.settings.commands) return;
    const c = parseCommand(m.text, this.d.looks());
    if (c) this.command(c, m);
  }

  private pollOptions(kind: PollKind): PollOption[] {
    if (kind === 'vibe') return VIBES.map((v) => ({ id: v, label: v }));
    if (kind === 'theme') { const cur = this.fx.theme ?? this.d.theme?.() ?? 'D'; return three(THEMES.filter((t) => t.id !== cur), this.rand).map((t) => ({ id: t.id, label: t.name })); }
    if (kind === 'owner') return [];
    if (kind === 'station') { const cur = this.d.tuned?.() ?? null; return three(SYNCED.filter((x) => x.id !== cur), this.rand).map((x) => ({ id: x.id, label: x.title })); }
    if (kind === 'look') return three(this.d.looks(), this.rand).map((l) => ({ id: l.id, label: l.name }));
    return three(this.d.songs(), this.rand).map((s) => ({ id: s.id, label: s.title }));
  }
  /** Start a poll now (the dashboard's button, or the schedule). */
  startPoll(kind: PollKind, options?: PollOption[]): PollView | null {
    if (kind === 'theme' && this.themePollIn() > 0) return null;
    if (this.fx.locked && (kind === 'look' || kind === 'vibe' || kind === 'theme' || kind === 'station')) return null;
    const p = this.polls.start(kind, options ?? this.pollOptions(kind), this.now(), this.settings.pollSeconds * 1000);
    if (!p) return null;
    if (kind === 'theme') this.lastThemePoll = this.now();
    this.requests[kind] = 0; this.lastPoll = this.now(); this.fx.seq++;
    this.note(`poll started: ${kind === 'owner' ? 'the owner asks' : `next ${kind}`} (${p.options.map((o) => o.label).join(' / ')})`);
    return p.view(this.now());
  }

  private command(c: Command, m: ChatMessage) {
    const now = this.now(), looks = this.d.looks();
    const p = this.polls.current;
    // a vote, or a command that matches an option of the open poll, is a vote
    if (p && p.state === 'open') {
      let choice = c.kind === 'vote' ? c.choice : 0;
      if (c.kind === 'vibe' && p.kind === 'vibe') choice = p.options.findIndex((o) => o.id === c.vibe) + 1;
      if (c.kind === 'look' && p.kind === 'look') choice = p.options.findIndex((o) => o.id === c.id) + 1;
      if (c.kind === 'station' && p.kind === 'station') choice = p.options.findIndex((o) => o.id === c.id) + 1;
      if (choice > 0) { if (p.vote(m.userHash, choice, now)) this.fx.seq++; return; }
    }
    if (c.kind === 'vote') return;
    // opting out of (or back into) shout-outs: always allowed, no limit, nothing on screen
    if (c.kind === 'nospotlight') { this.optOut.add(m.userHash); this.note('a viewer opted out of shout-outs', m.userHash, m.platform); return; }
    if (c.kind === 'spotlightok') { this.optOut.delete(m.userHash); this.note('a viewer allowed shout-outs again', m.userHash, m.platform); return; }
    // !lock: viewers don't change the look, vibe or theme (votes in a running owner poll still count)
    if (this.fx.locked && (c.kind === 'look' || c.kind === 'vibe' || c.kind === 'theme' || c.kind === 'station')) return;
    if (c.kind === 'theme') { if (this.startPoll('theme')) this.note('!theme', m.userHash, m.platform); return; }
    // the lists: on stream for a few seconds and a short reply in chat (one cooldown each, for everyone)
    if (c.kind === 'stations' || c.kind === 'looks' || c.kind === 'commands') {
      if (!this.limits.check(m.userHash, 'viewer', c.kind, now).ok) return;
      this.showList(c.kind); this.say(m.platform, reply(c.kind, sheet(looks))); this.note(describe(c, looks), m.userHash, m.platform);
      return;
    }
    // !more: a vote toward a genre in the blend, in direct and poll mode alike (votes add up; they never switch outright)
    if (c.kind === 'more' || c.kind === 'genre') {
      if (this.fx.locked || !this.limits.check(m.userHash, 'viewer', 'more', now).ok) return;
      const r = this.d.genreVote?.(m.userHash, c.q) ?? 'off';
      if (r === 'counted') { this.fx.seq++; this.note(describe(c, looks), m.userHash, m.platform); }
      this.ask(`!genre ${c.q}`, m.platform, r === 'counted');
      return;
    }
    // moderators skip viewer limits and polls only when they are trusted with owner commands too (ownerMods)
    const boss = m.role === 'owner' || (m.role === 'moderator' && Boolean(this.d.ownerMods?.()));
    const lim = this.limits.check(m.userHash, boss ? m.role : 'viewer', c.kind, now);
    if (this.mode === 'poll' && !boss) {
      // many viewers: a request towards the next poll of that kind
      const kind: PollKind | null = c.kind === 'look' ? 'look' : c.kind === 'vibe' ? 'vibe' : c.kind === 'next' ? 'song' : c.kind === 'station' ? 'station' : null;
      if (kind && lim.ok) { this.requests[kind]++; if (kind !== 'song') this.ask(`${describe(c, looks)} (a vote toward the next poll)`, m.platform, false); }
      return;
    }
    if (!lim.ok) return;
    switch (c.kind) {
      case 'look': this.fx.look = c.id; this.fx.lookSeq++; this.flash(`chat picked the look: ${looks.find((l) => l.id === c.id)?.name ?? c.id}`); this.ask(describe(c, looks), m.platform, true); break;
      case 'vibe': this.fx.vibe = c.vibe; this.flash(`chat set the vibe: ${c.vibe}`); this.ask(describe(c, looks), m.platform, true); break;
      case 'station': {
        const name = SYNCED.find((x) => x.id === c.id)?.title ?? c.id, done = this.d.stationPick?.(c.id) ?? false;
        this.ask(`!station ${name}`, m.platform, done);
        if (!done) return;
        this.flash(`chat picked the station: ${name}`); break;
      }
      case 'vowel': this.fx.vowel = c.vowel; this.fx.seq++; break;
      case 'next': if (!this.startPoll('song')) return; break;
    }
    this.note(describe(c, looks), m.userHash, m.platform);
  }

  /** Call at a musical boundary: 'phrase' applies a look or vibe winner, 'track' applies any (a song too). */
  boundary(at: 'phrase' | 'track'): { kind: PollKind; id: string; label: string } | null {
    const p = this.polls.current;
    if (at === 'track' && this.fx.queue) this.fx.seq++;
    if (!p || p.state !== 'pending' || (p.kind === 'song' && at !== 'track')) return null;
    const w = this.polls.applyAtBoundary();
    if (!w) return null;
    if (this.fx.locked && (w.kind === 'look' || w.kind === 'vibe' || w.kind === 'theme' || w.kind === 'station')) { this.note(`poll winner not applied (locked): ${w.option.label}`); return null; }
    if (w.kind === 'look') { this.fx.look = w.option.id; this.fx.lookSeq++; }
    else if (w.kind === 'vibe') this.fx.vibe = w.option.id as Vibe;
    else if (w.kind === 'theme') { this.fx.theme = w.option.id as ThemeId; this.fx.themeSeq++; }
    else if (w.kind === 'song') this.song = w.option.id;
    else if (w.kind === 'station') this.d.stationPick?.(w.option.id);
    this.flash(`chat chose: ${w.option.label}`);
    this.note(`poll winner applied: ${w.kind} ${w.option.label}`);
    return { kind: w.kind, id: w.option.id, label: w.option.label };
  }
  /** The song chat chose, once (the station's rotation plays it next if it is still on air). */
  takeSong(): string | null { const s = this.song; this.song = null; return s; }

  chatters(windowMs = 300_000) { const since = this.now() - windowMs; let n = 0; for (const [u, t] of this.users) { if (t >= since) n++; else this.users.delete(u); } return n; }

  /** Once a second. */
  tick() {
    const now = this.now(), s = this.settings;
    this.sim.tick(now);
    this.reactions.tick(now);
    const closed = this.polls.tick(now);
    if (closed) { this.fx.seq++; this.note(closed.winner ? `poll closed: ${closed.winner.label} won (${closed.tally().reduce((a, b) => a + b, 0)} votes)` : 'poll closed with no votes'); }
    // direct or poll, with hysteresis and at least a minute in each
    const n = this.chatters(), r = this.reactions.rate;
    const want = s.mode !== 'auto' ? s.mode : this.mode === 'direct'
      ? (n >= s.pollUp.chatters || r >= s.pollUp.rate ? 'poll' : 'direct')
      : (n < s.pollDown.chatters && r < s.pollDown.rate ? 'direct' : 'poll');
    if (want !== this.mode && (s.mode !== 'auto' || now - this.modeSince >= 60_000)) { this.mode = want; this.modeSince = now; this.fx.seq++; this.note(`chat control: ${want} mode (${n} chatters, ${Math.round(r)}/min)`); }
    // scheduled polls
    if (this.mode === 'poll' && s.enabled && s.commands && !this.polls.current) {
      const kinds = (Object.keys(this.requests) as PollKind[]).sort((a, b) => this.requests[b] - this.requests[a]);
      const top = kinds[0];
      const auto = (this.fx.locked ? ['song'] : ['vibe', 'look', 'song', ...(this.d.stationPick ? ['station'] : [])]) as PollKind[];
      if (this.requests[top] >= s.pollPile || now - this.lastPoll >= s.pollEveryMin * 60_000) this.startPoll(this.requests[top] && auto.includes(top) ? top : auto[Math.floor(this.rand() * auto.length)]);
    }
    // the cheat sheet cycles in now and then (not over a poll or another list)
    if (s.enabled && s.commands && s.sheetEveryMin > 0 && now - this.lastSheet >= s.sheetEveryMin * 60_000 && !this.polls.current && !(this.fx.list && this.fx.list.until > now)) {
      if (this.lastSheet === 0) this.lastSheet = now; else this.showList('commands');
    }
    if (s.ollama && now - this.lastModel >= 60_000 && this.texts.length) {
      this.lastModel = now;
      void modelMood(this.texts, this.d.fetch).then((v) => { this.reactions.modelMood = v; });
    } else if (!s.ollama) this.reactions.modelMood = null;
  }

  effects(): Effects {
    const now = this.now(), s = this.settings;
    const on = s.enabled && s.reactions;
    const nd = this.reactions.nudges(s.calm);
    const v = s.enabled ? VIBE_NUDGE[this.fx.vibe] : 0;
    const cap = (x: number, c: number) => Math.max(-c, Math.min(c, x));
    const p = this.polls.current, view = p ? p.view(now) : null;
    let overlay: Effects['overlay'] = null;
    if (s.enabled && view) {
      const lead = [...view.options].sort((a, b) => b.votes - a.votes)[0];
      overlay = { text: view.state === 'pending' ? `chat chose ${view.winner?.label}: next up` : view.total ? `chat is steering: ${lead.votes} vote${lead.votes === 1 ? '' : 's'} for ${lead.label}` : `vote: !vote 1, 2 or 3 for the next ${view.kind}`, poll: view };
    } else if (s.enabled && this.overlayText && this.overlayText.until > now) overlay = { text: this.overlayText.text };
    const toast = this.fx.toast && this.fx.toast.until > now ? this.fx.toast : null;
    return {
      ...this.fx, mode: this.mode, vibe: s.enabled ? this.fx.vibe : 'steady',
      look: s.enabled ? this.fx.look : null,
      intensity: cap((on ? nd.intensity : 0) + 0.12 * v, 0.3), speed: cap((on ? nd.speed : 0) + 0.15 * v, 0.35), energy: cap((on ? nd.energy : 0) + 0.1 * v, 0.25),
      hue: on ? nd.hue : 0, bursts: on ? nd.bursts : this.fx.bursts, flourishes: on ? nd.flourishes : this.fx.flourishes, overlay,
      owner: [...this.fx.owner], toast, queue: this.fx.queue ? { ...this.fx.queue } : null,
      list: s.enabled && this.fx.list && this.fx.list.until > now ? { ...this.fx.list } : null,
    };
  }

  setSettings(patch: Partial<ChatSettings>) {
    const s = this.settings;
    for (const k of ['enabled', 'commands', 'reactions', 'ollama'] as const) if (typeof patch[k] === 'boolean') s[k] = patch[k]!;
    if (patch.mode && ['auto', 'direct', 'poll'].includes(patch.mode)) s.mode = patch.mode;
    for (const k of ['pollEveryMin', 'pollPile', 'pollSeconds', 'calm', 'themeCooldownMin', 'sheetEveryMin'] as const) if (typeof patch[k] === 'number' && isFinite(patch[k]!)) s[k] = patch[k]!;
    s.themeCooldownMin = Math.max(1, Math.min(120, s.themeCooldownMin)); s.sheetEveryMin = Math.max(0, Math.min(120, s.sheetEveryMin));
    s.pollSeconds = Math.max(60, Math.min(90, s.pollSeconds)); s.calm = Math.max(0, Math.min(1, s.calm)); s.pollEveryMin = Math.max(1, s.pollEveryMin); s.pollPile = Math.max(1, s.pollPile);
    for (const k of ['pollUp', 'pollDown'] as const) if (patch[k]) s[k] = { chatters: Math.max(1, Number(patch[k]!.chatters ?? s[k].chatters)), rate: Math.max(1, Number(patch[k]!.rate ?? s[k].rate)) };
    // keep the hysteresis gap: down below up
    s.pollDown = { chatters: Math.min(s.pollDown.chatters, s.pollUp.chatters - 1), rate: Math.min(s.pollDown.rate, s.pollUp.rate - 1) };
    this.fx.seq++;
    this.note(`settings: chat ${s.enabled ? 'on' : 'off'}, commands ${s.commands ? 'on' : 'off'}, reactions ${s.reactions ? 'on' : 'off'}, mode ${s.mode}`);
  }

  status(): ChatStatus {
    const now = this.now(), p = this.polls.current;
    return { settings: this.settings, mode: this.mode, rate: this.reactions.rate, chatters: this.chatters(), mood: moodWord(this.reactions.mood), moodValue: this.reactions.mood,
      last: this.log.slice(0, 12), poll: p ? p.view(now) : null, history: this.polls.history.slice(0, 12), sources: this.sources.map((s) => s.status()), requests: { ...this.requests }, effects: this.effects(),
      owner: this.ownerLog.slice(0, 30), markers: this.markers.slice(0, 30), help: this.help, helpSeq: this.helpSeq, locked: this.fx.locked, themePollIn: this.themePollIn(), asks: this.asks.slice(0, 20) };
  }
  /** Seconds until a theme poll may start again (0: now). */
  themePollIn() { return Math.max(0, Math.ceil((this.lastThemePoll + this.settings.themeCooldownMin * 60_000 - this.now()) / 1000)); }
  /** The dashboard's "Your commands" card, opened or closed by !help or its own button. */
  setHelp(open: boolean) { this.help = open; this.helpSeq++; }

  // ---------- owner commands ----------
  private ownerNote(what: string, ok: boolean, platform: ChatPlatform) {
    this.ownerLog.unshift({ t: this.now(), what, ok, platform }); if (this.ownerLog.length > 60) this.ownerLog.pop();
    this.note(`owner: ${what}`, undefined, platform);
  }
  /** Someone chatting in the last 10 minutes, by their public name, who hasn't opted out. */
  private chatting(name: string): string | null {
    const since = this.now() - NAME_MS, want = cleanName(name).toLowerCase();
    for (const [h, v] of this.names) if (v.at >= since && v.name.toLowerCase() === want) return this.optOut.has(h) ? null : v.name;
    return null;
  }
  private ownerCommand(o: NonNullable<ReturnType<typeof parseOwner>>, m: ChatMessage) {
    const now = this.now();
    if (!o.ok) { this.ownerNote(`refused: ${o.error}`, false, m.platform); return; }
    const c = o.cmd, d = def(c.kind === 'help' ? 'help' : c.kind, 'owner');
    // a typo loop can't spam: the same command waits out its short cooldown, and all owner commands share a bucket
    const key = c.kind, cd = (d?.cooldown ?? 2) * 1000;
    if (now - (this.ownerLast.get(key) ?? -Infinity) < cd) { this.ownerNote(`!${c.kind} waits ${Math.ceil((cd - (now - this.ownerLast.get(key)!)) / 1000)} s`, false, m.platform); return; }
    if (!this.ownerBucket.take(now)) { this.ownerNote(`!${c.kind}: too many owner commands this minute`, false, m.platform); return; }
    this.ownerLast.set(key, now);
    this.d.onOwner?.(c.kind);
    const looks = this.d.looks();
    switch (c.kind) {
      case 'spotlight': { const n = this.chatting(c.name); if (!n) { this.ownerNote(`spotlight: nobody called ${c.name} is chatting now (or they opted out)`, false, m.platform); return; } c.name = n; break; }
      case 'card': if (c.name) { const n = this.chatting(c.name); if (!n) { this.ownerNote(`card: nobody called ${c.name} is chatting now (or they opted out)`, false, m.platform); return; } c.big = c.big.replace('{name}', n.toUpperCase()).slice(0, 40); c.name = null; } break;
      case 'lock': this.fx.locked = true; break;
      case 'unlock': this.fx.locked = false; break;
      case 'help': this.setHelp(!this.help); this.ownerNote(this.help ? 'help: Your commands opened' : 'help: Your commands closed', true, m.platform); return;
      case 'marker': this.markers.unshift({ t: now, note: c.note }); if (this.markers.length > 200) this.markers.pop(); this.ownerNote(`marker: ${c.note || '(no note)'}`, true, m.platform); return;
      case 'poll': {
        this.polls.cancel(now, 'owner picked');
        const v = this.polls.start('owner', c.options.map((label, i) => ({ id: `o${i + 1}`, label })), now, this.settings.pollSeconds * 1000);
        if (!v) { this.ownerNote('poll: could not start', false, m.platform); return; }
        this.lastPoll = now; this.fx.seq++;
        break;
      }
      case 'theme': this.fx.theme = c.id; this.fx.themeSeq++; break;
      case 'look': this.fx.look = c.id; this.fx.lookSeq++; break;
      case 'queue': { const g = GENRES_ON_AIR.find((x) => x.id === c.id)!; this.fx.queue = { id: g.id, name: g.name }; break; }
    }
    // the owner's pick wins over a running poll of the same thing
    const p = this.polls.current, picks: Partial<Record<OwnerCommand['kind'], PollKind[]>> = { genre: ['vibe', 'song'], look: ['look'], theme: ['theme'], skip: ['song'], queue: ['song'] };
    if (p && picks[c.kind]?.includes(p.kind)) { this.polls.cancel(now, 'owner picked'); this.flash('owner picked', 5000); }
    const toast = ownerToast(c, looks);
    if (!QUIET.has(c.kind) && toast) this.fx.toast = { text: toast, until: now + 4000 };
    this.fx.owner.push({ seq: ++this.ownerSeq, at: now, cmd: c }); if (this.fx.owner.length > OWNER_EVENTS) this.fx.owner.shift();
    this.fx.seq++;
    this.ownerNote(toast || `!${c.kind}`, true, m.platform);
  }
  get locked() { return this.fx.locked; }
  /** The station took the queued genre (a new Generate started). */
  takeQueue() { const q = this.fx.queue; this.fx.queue = null; if (q) this.fx.seq++; return q; }
  stop() { for (const s of this.sources) s.stop(); }
}

/** Fire a burst or not, for an emoji button on the simulator (kept to the allow-list's emoji). */
export const SIM_EMOJI = ['🔥', '🌙', '💜', '✨', '🎉', '🌊'] as const;
export const isTrigger = (e: string) => triggers(e).length > 0;
export { findLook };
