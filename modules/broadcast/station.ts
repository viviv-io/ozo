// The station: one broadcast at a time. It takes the page's chunks over a WebSocket and fans them out to the sinks
// (test, a local FLV file, or YouTube; plus the radio's HLS when it is on), restarts ffmpeg with backoff when it
// drops (asking the page for a fresh recorder, since a new ffmpeg needs a new stream header), watches for chunks that
// stop coming, keeps an hour of numbers for the charts and writes the event log. It never holds the key longer than a
// start, and never returns or logs it.
import { existsSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { alerts } from './alerts';
import type { StationConfig } from './config';
import { RunningCredits } from './credits';
import { EventLog } from './events';
import { Viewers } from './viewers';
import { readChatConfig } from './chat/youtube';
import { CARDS, type ScreenCard, type ScreenState, type StreamOutPick } from './layout';
import { lookRows } from './looks';
import { backoff, canCopy, DEFAULTS, flvArgs, hlsArgs, inputOf, plainRtmp, rtmpUrl, shownUrl, teeArgs } from './ffmpeg';
import { startRelay, type Relay } from './relay';
import type { Feed } from './feed';
import { addCommand, SERVICES } from './keychain';
import { freshMinutes, fresh, nextSlot, type RotTrack, type Slot } from './rotation';
import { FfmpegSink, TestSink, type Sink, type Spawner } from './sinks';
import type { DestinationHealth, HistoryPoint, NextSlot, PageReport, SinkKind, StationState, StationStatus } from './types';

export interface PageConn { id?: string; send(text: string): void; close(code?: number, reason?: string): void }
export interface StationDeps {
  dataDir: string;
  config: () => StationConfig;
  feed: Feed | null;
  secret: (service: string) => string | null;
  ffmpeg: () => string | null;
  spawn?: Spawner;
  /** For tests: the key relay (relay.ts), which keeps the key out of ffmpeg's argv. */
  relay?: (target: string) => Pick<Relay, 'url' | 'tcUrl' | 'close'>;
  now?: () => number;
  /** For tests: the network (viewer counts) and the YouTube video id. */
  fetch?: typeof fetch;
  youtubeVideoId?: () => string | null;
  /** For tests: make the sinks yourself. */
  makeSinks?: (kind: SinkKind, mime: string) => Sink[];
  /** Chat's say in the rotation: a winning song to play next (once), and the track boundary that applies votes. */
  chat?: { boundary(kind: 'phrase' | 'track'): void; takeSong(): string | null };
}

export class Station {
  want = false;
  sink: SinkKind = 'test';
  radio = false;
  startedAt: number | null = null;
  liveSince: number | null = null;
  chunks = 0; bytes = 0; lastChunkAt: number | null = null;
  reconnects = 0; lastError: string | null = null;
  mime: string | null = null;
  gen = 0;
  private accepting = false;
  private sinks: Sink[] = [];
  private page: PageConn | null = null;
  private report: PageReport | null = null;
  /** The stream page's last report (its look, levels), for the sound likes. */
  get pageReport(): PageReport | null { return this.report; }
  private window: [number, number][] = [];
  private history: HistoryPoint[] = [];
  private attempt = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private healthyAt = 0;
  private stalledSince: number | null = null;
  private keyCache: { t: number; youtube: boolean; twitch: boolean; token: boolean } = { t: 0, youtube: false, twitch: false, token: false };
  private key: string | null = null;
  private key2: string | null = null;
  private destHealth = new Map<string, { state: DestinationHealth['state']; lastError: string | null }>();
  private ffmpegMB: number | null = null;
  private upcoming: NextSlot | null = null;
  private lastKind: Slot['kind'] | null = null;
  readonly log: EventLog;
  readonly credits: RunningCredits;
  /** The newest frame of the output, a small JPEG the page sends every few seconds (the clean-feed preview). */
  frame: { t: number; jpeg: Uint8Array } | null = null;
  /** The card on screen (starting soon, be right back, ending), set from the dashboard; null shows the stream. */
  card: ScreenCard | null = null;
  /** The output page's "Hear it here", as the page reports it or the dashboard sets it (null: no page yet). */
  monitor: boolean | null = null;
  monitorSeq = 0;
  /** The dashboard's pick of the stream mix's output device, relayed to the page once (sinkSeq). */
  outPick: StreamOutPick | null = null;
  outPickSeq = 0;
  readonly viewers: Viewers;
  private now: () => number;

  constructor(private d: StationDeps) {
    this.now = d.now ?? Date.now;
    this.viewers = new Viewers({
      secret: d.secret, now: this.now, fetch: d.fetch,
      ids: () => {
        const cfg = d.config();
        return {
          twitch: cfg.twitch.channel,
          youtube: d.youtubeVideoId ? d.youtubeVideoId() : readChatConfig().videoId,
          kick: cfg.kick.channel,
        };
      },
    });
    this.log = new EventLog(join(d.dataDir, 'events.jsonl'), () => [this.key, this.key2]);
    this.credits = new RunningCredits(join(d.dataDir, 'credits.md'));
  }

  // ---------- control ----------
  start(o: { sink?: SinkKind; radio?: boolean } = {}) {
    const sink = o.sink ?? 'test';
    if (!['test', 'file', 'youtube', 'twitch', 'both'].includes(sink)) throw new Error('unknown sink');
    if (sink !== 'test' && !this.d.ffmpeg()) throw new Error('ffmpeg is not installed: only the test sink can run');
    if ((sink === 'youtube' || sink === 'both') && !this.d.secret(SERVICES.youtube)) throw new Error(`no YouTube stream key in the Keychain: run ${addCommand(SERVICES.youtube)}`);
    if ((sink === 'twitch' || sink === 'both') && !this.d.secret(SERVICES.twitch)) throw new Error(`no Twitch stream key in the Keychain: run ${addCommand(SERVICES.twitch)}`);
    if (this.want) this.halt('restart');
    this.want = true; this.sink = sink; this.radio = Boolean(o.radio ?? this.d.config().radio.enabled) && Boolean(this.d.ffmpeg());
    this.startedAt = this.now(); this.liveSince = null; this.chunks = 0; this.bytes = 0; this.lastChunkAt = null;
    this.reconnects = 0; this.lastError = null; this.attempt = 0; this.window = [];
    this.credits.reset(this.now());
    const where = { youtube: 'live on YouTube', twitch: 'live on Twitch', both: 'live on YouTube and Twitch', file: 'to a local file', test: 'to the test sink' }[sink];
    this.destHealth = new Map();
    this.log.add('start', `going ${where}${this.radio ? ' with the radio' : ''}`);
    this.go();
  }
  stop(why = 'stopped') {
    if (!this.want) return;
    this.want = false;
    this.halt(why);
    this.page?.send(JSON.stringify({ type: 'stop' }));
    this.log.add('stop', why);
  }
  private halt(_why: string) {
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    for (const s of this.sinks) s.stop();
    this.sinks = []; this.accepting = false; this.key = null; this.key2 = null; this.liveSince = null;
  }
  /** Ask the page for a new recorder (gen); the sinks start when its first chunk is announced. */
  private go() {
    this.gen++;
    this.accepting = false;
    this.page?.send(JSON.stringify({ type: 'go', gen: this.gen }));
  }

  private makeSinks(mime: string): Sink[] {
    if (this.d.makeSinks) return this.d.makeSinks(this.sink, mime);
    const bin = this.d.ffmpeg();
    const out: Sink[] = [];
    const secrets = () => [this.key, this.key2];
    const ev = (name: string) => ({ exit: (why: string) => this.dropped(why), warn: (l: string) => {
      if (!/error|failed|invalid|refused|timed out/i.test(l)) return;
      this.log.add('warn', `${name}: ${l}`);
      // which destination the trouble is on (tee keeps the others going)
      for (const id of ['youtube', 'twitch'] as const) if (new RegExp(id === 'youtube' ? 'youtube' : 'live-video\\.net|twitch', 'i').test(l)) this.destHealth.set(id, { state: 'failing', lastError: l });
    } });
    const video = { input: inputOf(mime), copyVideo: canCopy(mime) };
    const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-');
    if (this.sink === 'test' || !bin) {
      out.push(new TestSink('test sink (nothing leaves this machine)', join(this.d.dataDir, `capture-test.${video.input}`)));
    } else if (this.sink === 'file') {
      const f = join(this.d.dataDir, 'out', `station-${stamp}.flv`); mkdirSync(join(this.d.dataDir, 'out'), { recursive: true });
      out.push(new FfmpegSink('video', `file: data/broadcast/out/${relative(join(this.d.dataDir, 'out'), f)}`, bin, flvArgs(video, f), () => [this.key], ev('video'), this.d.spawn));
    } else {
      const cfg = this.d.config(), live = { ...video, cbr: true };
      const yt = this.sink === 'youtube' || this.sink === 'both', tw = this.sink === 'twitch' || this.sink === 'both';
      this.key = yt ? this.d.secret(SERVICES.youtube) : null;
      this.key2 = tw ? this.d.secret(SERVICES.twitch) : null;
      if ((yt && !this.key) || (tw && !this.key2)) throw new Error('a stream key went missing from the Keychain');
      const targets: string[] = [], shown: string[] = [];
      if (yt) { targets.push(rtmpUrl(cfg.youtube.url, this.key!)); shown.push(shownUrl(cfg.youtube.url)); this.destHealth.set('youtube', { state: 'ok', lastError: null }); }
      if (tw) { targets.push(rtmpUrl(cfg.twitch.url, this.key2!)); shown.push(shownUrl(cfg.twitch.url)); this.destHealth.set('twitch', { state: 'ok', lastError: null }); }
      // an ingest named in station.json without TLS: said loudly in the log (YouTube's old address is already upgraded)
      for (const [on, url] of [[yt, cfg.youtube.url], [tw, cfg.twitch.url]] as const) { const w = on ? plainRtmp(url) : null; if (w) this.log.add('warn', w); }
      // ffmpeg gets loopback relays with stand-ins, never the keys: argv is visible to every process (ps)
      const relays = targets.map((t) => (this.d.relay ?? startRelay)(t));
      const urls = relays.map((r) => r.url), tcs = relays.map((r) => r.tcUrl);
      const closeAll = () => { for (const r of relays) r.close(); };
      try {
        out.push(new FfmpegSink('video', shown.join(' + '), bin, urls.length > 1 ? teeArgs(live, urls, tcs) : flvArgs(live, urls[0], tcs[0]), secrets, { ...ev('video'), closed: closeAll }, this.d.spawn));
      } catch (e) { closeAll(); throw e; }
    }
    if (this.radio && bin) {
      const dir = this.radioDir(); mkdirSync(dir, { recursive: true });
      out.push(new FfmpegSink('radio', 'radio: HLS (local folder)', bin, hlsArgs({ input: video.input, dir }), secrets, ev('radio'), this.d.spawn));
    }
    return out;
  }
  radioDir() { return this.d.config().radio.dir ?? join(this.d.dataDir, 'radio'); }

  /** A sink died: stop the rest, wait (backoff), then start again with a fresh recorder. */
  private dropped(why: string) {
    if (!this.want || this.retry) return;
    this.lastError = why;
    for (const s of this.sinks) s.stop();
    this.sinks = []; this.accepting = false; this.liveSince = null; this.key = null; this.key2 = null;
    const wait = backoff(this.attempt++);
    this.reconnects++;
    this.log.add('reconnect', `${why}; trying again in ${Math.round(wait / 1000)} s (attempt ${this.attempt})`);
    this.retry = setTimeout(() => { this.retry = null; if (this.want) this.go(); }, wait);
  }

  // ---------- the page ----------
  attach(conn: PageConn) {
    if (this.page && this.page !== conn) { try { this.page.close(4000, 'another broadcast page took over'); } catch { /* gone */ } }
    this.page = conn;
    this.log.add('page', `broadcast page ${conn.id ?? ''} connected`);
    conn.send(JSON.stringify({ type: 'hello', want: this.want, gen: this.gen, sink: this.sink }));
    if (this.want) this.go();
  }
  detach(conn: PageConn) {
    if (this.page !== conn) return;
    this.page = null;
    this.log.add('page', this.want ? `broadcast page ${conn.id ?? ''} went away (a reload resumes it)` : `broadcast page ${conn.id ?? ''} closed`);
    if (this.want) { for (const s of this.sinks) s.stop(); this.sinks = []; this.accepting = false; this.liveSince = null; this.key = null; }
  }
  /** A text message from the page. */
  message(conn: PageConn, text: string) {
    if (conn !== this.page) return;
    let m: Record<string, unknown>; try { m = JSON.parse(text); } catch { return; }
    if (m.type === 'begin') {
      if (!this.want || m.gen !== this.gen) return;
      this.mime = String(m.mime ?? 'video/webm');
      try { this.sinks = this.makeSinks(this.mime); } catch (e) { this.lastError = (e as Error).message; this.log.add('error', this.lastError); this.stop('could not start: ' + this.lastError); return; }
      this.accepting = true; this.liveSince = this.now(); this.healthyAt = this.now(); this.stalledSince = null;
      this.log.add('live', `${this.sinks.map((s) => s.label).join(' + ')} (${this.mime}${canCopy(this.mime) ? ', video copied' : ', re-encoded'})`);
    } else if (m.type === 'report') {
      this.report = { ...(m.report as PageReport), t: this.now() };
    } else if (m.type === 'event') {
      const k = String(m.kind); this.log.add(k === 'reload' || k === 'track' || k === 'warn' ? k : 'info', String(m.msg ?? ''));
    } else if (m.type === 'playing') {
      const f = this.d.feed, t = typeof m.id === 'string' && f ? f.cat.tracks[m.id] : null;
      if (t && f) { f.played(t.id, this.now()); this.credits.add('track', t.id, `${t.title}, by viviv`, this.now()); this.log.add('track', `now playing: ${t.title}`); }
      else if (m.kind === 'generate') { this.credits.add('track', 'generate', 'Generate, made live by ozo as it plays', this.now()); this.log.add('track', 'now playing: Generate'); }
    } else if (m.type === 'look' && typeof m.id === 'string' && this.d.feed) {
      const row = lookRows(this.d.feed.cat).find((r) => r.id === m.id);
      if (row && row.cls !== 'none') this.credits.add('look', row.id, row.credit ?? `${row.name}, an original look by viviv`, this.now());
    }
  }
  /** A media chunk from the page. */
  chunk(conn: PageConn, data: Uint8Array) {
    if (conn !== this.page || !this.want || !this.accepting) return;
    const t = this.now();
    this.chunks++; this.bytes += data.byteLength; this.lastChunkAt = t;
    this.window.push([t, data.byteLength]);
    while (this.window.length && this.window[0][0] < t - 10_000) this.window.shift();
    for (const s of this.sinks) s.write(data);
  }

  // ---------- rotation (asked by the page) ----------
  private rot(): RotTrack[] { return (this.d.feed?.onAir() ?? []).map((t) => ({ id: t.id, seconds: t.seconds ?? 180, favourite: t.favourite })); }
  private slot(last: Slot['kind'] | null): NextSlot {
    const f = this.d.feed, s = f?.cat.settings;
    if (!f || !s) return { kind: 'generate', seconds: 600, why: 'no feed', title: 'Generate' };
    const slot = nextSlot(last, this.rot(), f.cat.plays, this.now(), s);
    if (slot.kind === 'generate') return { ...slot, title: 'Generate' };
    const t = f.cat.tracks[slot.id];
    return { ...slot, title: t.title, url: `/api/audio?p=${encodeURIComponent(t.rel)}`, gainDb: t.gainDb };
  }
  /** What to play now; also decides what comes after (shown as up next). */
  next(): NextSlot {
    // chat's vote lands at the track boundary; a song it chose plays now if it is still on air
    this.d.chat?.boundary('track');
    const want = this.d.chat?.takeSong();
    if (want && this.d.feed?.onAir().some((t) => t.id === want)) {
      const t = this.d.feed.cat.tracks[want];
      this.upcoming = { kind: 'song', id: t.id, seconds: t.seconds ?? 180, title: t.title, url: `/api/audio?p=${encodeURIComponent(t.rel)}`, gainDb: t.gainDb };
      this.lastKind = 'generate';
    }
    const cur = this.upcoming && (this.upcoming.kind === 'generate' || this.d.feed?.onAir().some((t) => t.id === (this.upcoming as { id?: string }).id)) ? this.upcoming : this.slot(this.lastKind);
    this.lastKind = cur.kind;
    // pretend the current one has played so the next pick doesn't choose it again
    const plays = this.d.feed?.cat.plays;
    if (cur.kind === 'song' && plays) { plays.push({ id: cur.id, t: this.now() }); this.upcoming = this.slot(cur.kind); plays.pop(); }
    else this.upcoming = this.slot(cur.kind);
    return cur;
  }

  // ---------- once a second ----------
  tick() {
    const t = this.now(), cfg = this.d.config();
    // viewers: real platform counts only (never a SIM stand-in). Poll whenever the station wants air — including
    // local test sink — so overlays/cockpit can show Twitch/Kick/YouTube while virtual streams are live.
    this.viewers.tick(!this.want ? 'off' : 'live', { twitch: true, youtube: true, kick: true });
    if (this.want && this.liveSince !== null) {
      const quiet = (t - (this.lastChunkAt ?? this.liveSince)) / 1000;
      if (quiet > cfg.watchdogSeconds) {
        if (this.stalledSince === null) { this.stalledSince = t; this.log.add('warn', `watchdog: no chunks for ${Math.round(quiet)} s`); }
        // still nothing after three times as long: start the recorder again
        if (quiet > cfg.watchdogSeconds * 3 && this.page) { this.log.add('reconnect', 'watchdog: restarting the recorder'); this.reconnects++; for (const s of this.sinks) s.stop(); this.sinks = []; this.liveSince = null; this.go(); }
      } else if (this.stalledSince !== null) { this.stalledSince = null; this.log.add('info', 'chunks flowing again'); }
      if (t - this.healthyAt > 60_000 && this.attempt) this.attempt = 0;
    }
    if (Math.floor(t / 1000) % 5 === 0) this.sample(t);
  }
  private kbps() { const b = this.window.reduce((a, x) => a + x[1], 0); const span = this.window.length > 1 ? (this.window[this.window.length - 1][0] - this.window[0][0]) / 1000 : 0; return span > 1 ? (b * 8) / 1000 / span : 0; }
  private sample(t: number) {
    const p = this.sinks.find((s) => s.progress)?.progress ?? null, r = this.report, mem = process.memoryUsage();
    this.history.push({ t, kbps: p?.kbps || this.kbps(), fps: p?.fps || r?.fps || 0, rms: r?.audio.rmsDb ?? -90, peak: r?.audio.peakDb ?? -90, heap: r?.heap?.usedMB ?? 0, rss: mem.rss / 1e6, speed: p?.speed ?? 0 });
    while (this.history.length && this.history[0].t < t - 3600_000) this.history.shift();
    const pid = this.sinks.find((s) => s.pid)?.pid;
    if (pid) { try { const r2 = Bun.spawnSync(['ps', '-o', 'rss=', '-p', String(pid)]); this.ffmpegMB = Number(r2.stdout.toString().trim()) / 1024 || null; } catch { this.ffmpegMB = null; } } else this.ffmpegMB = null;
  }

  private keys() {
    if (this.now() - this.keyCache.t > 30_000) this.keyCache = { t: this.now(), youtube: Boolean(this.d.secret(SERVICES.youtube)), twitch: Boolean(this.d.secret(SERVICES.twitch)), token: Boolean(this.d.secret(SERVICES.token)) };
    return this.keyCache;
  }
  private destinations(cfg: StationConfig): DestinationHealth[] {
    const live = this.want && this.liveSince !== null;
    const row = (id: 'youtube' | 'twitch', target: string): DestinationHealth => { const h = this.destHealth.get(id); return { id, target, state: live && h ? h.state : 'idle', lastError: h?.lastError ?? null }; };
    const out: DestinationHealth[] = [];
    if (this.sink === 'youtube' || this.sink === 'both') out.push(row('youtube', shownUrl(cfg.youtube.url)));
    if (this.sink === 'twitch' || this.sink === 'both') out.push(row('twitch', shownUrl(cfg.twitch.url)));
    if (this.sink === 'file' || this.sink === 'test') out.push({ id: this.sink, target: this.sink === 'file' ? 'data/broadcast/out/' : 'test sink', state: live ? 'ok' : 'idle', lastError: live ? null : this.lastError });
    return out;
  }
  state(): StationState {
    if (!this.want) return 'off';
    if (!this.page) return 'waiting-page';
    if (this.retry) return 'reconnecting';
    return this.liveSince !== null ? 'live' : 'starting';
  }

  /** What the output page shows besides the feed: the card, and the title coming up next. */
  screen(): ScreenState {
    const v = this.viewers.view();
    return { card: this.card, upNext: this.upcoming?.title ?? null, monitor: this.monitor, monitorSeq: this.monitorSeq, viewers: { total: v.total, sim: false }, twitch: this.d.config().twitch.channel, sink: this.outPick, sinkSeq: this.outPickSeq };
  }
  /** "Hear it here": from the dashboard, or the page reporting its own switch. */
  setMonitor(on: boolean) { this.monitor = on; this.monitorSeq++; }
  setSink(pick: StreamOutPick) { this.outPick = pick; this.outPickSeq++; this.log.add('info', `stream audio to ${pick.label || 'the picked output'}`); }
  setCard(card: ScreenCard | null) {
    if (card !== null && !(card in CARDS)) throw new Error('no such card');
    this.card = card;
    this.log.add('info', card ? `card on screen: ${CARDS[card].title}` : 'card off: back to the stream');
  }
  status(): StationStatus {
    const t = this.now(), cfg = this.d.config(), p = this.sinks.find((s) => s.progress)?.progress ?? null;
    const pageConnected = Boolean(this.page) && Boolean(this.report) && t - (this.report?.t ?? 0) < 15_000;
    const f = this.d.feed, rot = this.rot(), s = f?.cat.settings;
    const fr = f && s ? fresh(rot, f.cat.plays, t, s).length : 0, fm = f && s ? freshMinutes(rot, f.cat.plays, t, s) : 0;
    const k = this.keys(), mem = process.memoryUsage();
    const video = this.sinks.find((x) => x.name === 'video' || x.name === 'test');
    const st: Omit<StationStatus, 'alerts'> = {
      now: t, state: this.state(), want: this.want, sink: this.sink,
      target: video?.label ?? ({ youtube: shownUrl(cfg.youtube.url), twitch: shownUrl(cfg.twitch.url), both: `${shownUrl(cfg.youtube.url)} + ${shownUrl(cfg.twitch.url)}`, file: 'file: data/broadcast/out/', test: 'test sink' }[this.sink]),
      radio: { on: this.radio, dir: this.radio ? 'radio: local HLS folder' : null, r2: cfg.radio.r2.enabled },
      startedAt: this.startedAt, liveSince: this.liveSince, chunks: this.chunks, bytes: this.bytes, lastChunkAt: this.lastChunkAt,
      kbps: p?.kbps || this.kbps(), targetKbps: DEFAULTS.videoKbps + DEFAULTS.audioKbps, mime: this.mime,
      ffmpeg: { path: Boolean(this.d.ffmpeg()), encoder: this.mime && canCopy(this.mime) ? 'copy (H.264 from the page)' : DEFAULTS.encoder, copy: Boolean(this.mime && canCopy(this.mime)) },
      destinations: this.destinations(cfg),
      upload: { needMbps: Math.round(((this.sink === 'both' ? 2 : this.sink === 'youtube' || this.sink === 'twitch' ? 1 : 0) * (DEFAULTS.videoKbps + DEFAULTS.audioKbps)) / 100) / 10, haveMbps: cfg.uploadMbps },
      twitch: { url: shownUrl(cfg.twitch.url), ingests: cfg.twitch.ingests.map((i) => ({ name: i.name, url: shownUrl(i.url) })) },
      progress: p, reconnects: this.reconnects, lastError: this.lastError,
      page: this.report, pageConnected,
      server: { rssMB: mem.rss / 1e6, heapMB: mem.heapUsed / 1e6, ffmpegMB: this.ffmpegMB },
      keys: { youtube: k.youtube, twitch: k.twitch, token: k.token, command: addCommand(SERVICES.youtube), twitchCommand: addCommand(SERVICES.twitch), tokenCommand: addCommand(SERVICES.token) },
      queue: { onAir: rot.length, fresh: fr, freshMinutes: fm, upNext: this.upcoming?.title ?? null },
      card: this.card,
      monitor: this.monitor,
      viewers: this.viewers.view(),
      history: this.history, events: this.log.recent.slice(-120),
      settings: { watchdogSeconds: cfg.watchdogSeconds, reloadHours: cfg.reloadHours, remote: cfg.remote.enabled },
    };
    const r = this.report;
    return { ...st, alerts: alerts({
      now: t, want: this.want, watchdogSeconds: cfg.watchdogSeconds, liveSince: this.liveSince, lastChunkAt: this.lastChunkAt,
      kbps: st.kbps, targetKbps: this.sink === 'test' ? 0 : st.targetKbps, speed: p ? p.speed : null,
      page: { connected: pageConnected, hidden: Boolean(r?.hidden), silentFor: r?.audio.silentFor ?? 0, clip: Boolean(r?.audio.clip), correlation: r?.correlation ?? null, onAir: rot.length, fresh: fr, freshMinutes: fm, heapUsedMB: r?.heap?.usedMB ?? 0, heapLimitMB: r?.heap?.limitMB ?? 0 },
      heap: this.history.filter((h) => h.heap > 0).map((h) => [h.t, h.heap] as const), rss: this.history.map((h) => [h.t, h.rss] as const),
    }) };
  }
  /** For the remote listener: the same status with nothing but numbers, states and titles. */
  publicStatus(): StationStatus {
    const s = this.status();
    return { ...s, keys: { ...s.keys, command: '', twitchCommand: '', tokenCommand: '' }, twitch: { url: '', ingests: [] } };
  }
  dataExists() { return existsSync(this.d.dataDir); }
}
