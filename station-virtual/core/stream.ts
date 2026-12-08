// One virtual stream: a headless browser renders the stream's page, and the page's own recorder sends chunks over a
// loopback WebSocket to one encoder (a Sink). The page also sends reports (fps, audio level, picture luma), events and a
// small JPEG thumbnail every few seconds; the manager sends it changes (theme, look, genre, mood) and owner commands.
// No app imports: the app supplies an Adapter (its page address, its encoder, its key store and its picture floor).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerWebSocket } from 'bun';
import { health, type Mode, type Spec, type StreamStatus } from './types';

export interface Progress { frame: number; fps: number; kbps: number; speed: number; drop: number; sizeBytes?: number }
export interface Sink { write(b: Uint8Array): void; stop(): void; readonly pid?: number | null; readonly progress?: Progress | null }
/** Where the encoder writes: url may hold a key (never shown); shown is what may be printed. `more`: further live
 *  destinations of the same encode, each with its own address and secret (all of them are redacted). */
export interface Target { url: string; shown: string; secret: string | null; more?: { dest: string; url: string; shown: string; secret: string | null }[] }
export interface Adapter<S extends Spec> {
  /** The browser binary to run headless. */
  browser: string;
  pageUrl(s: S, port: number, extra?: Record<string, string>): string;
  browserArgs(url: string, profile: string, headful: boolean): string[];
  /** Throws when live can't run (no key). */
  target(s: S, mode: Mode, stamp: string): Target;
  /** log: the stream's own log (redacted there), for what the encoder says that the owner should see. */
  sink(s: S, mode: Mode, mime: string, t: Target, exit: (why: string) => void, log?: (line: string) => void): { sink: Sink; label: string };
  redact(text: string, secrets: (string | null)[]): string;
  /** The picture isn't drawing (near black, almost no spread). */
  dark(luma: number, spread: number): boolean;
}
export interface Report { key?: string | null; fps?: number; audio?: { rmsDb: number; silentFor: number }; look?: { id: string } | null; picture?: { holoLuma: number; holoSpread: number } }
export interface StreamOpts {
  mode: Mode; stamp: string;
  /** Seconds the picture may stay near black before the watchdog acts. */
  darkSeconds: number;
  headful?: boolean;
  /** Extra page parameters (scan=1). */
  extra?: Record<string, string>;
  /** No recorder, no watchdog (the look scan). */
  scan?: boolean;
  restartMs?: number;
  log?: (line: string) => void;
  /** Page events the app wants (the scan's readings). */
  onEvent?: (kind: string, msg: string) => void;
}
type Data = { id: string };

const MAX_THUMB = 400_000, LOG_LINES = 200;
const clock = (t: number) => new Date(t).toTimeString().slice(0, 8);

export class Stream<S extends Spec> {
  readonly started = Date.now();
  connected = false; began = false; lastChunk = 0; error: string | null = null; stopped = false; failed: string | null = null;
  gen = 0; restarts = 0;
  report: Report | null = null;
  pics: { look: string; luma: number; spread: number }[] = [];
  darkSince: number | null = null; swapped: string[] = [];
  thumb: { t: number; jpeg: Uint8Array } | null = null;
  readonly lines: string[] = [];
  samples: { cpu: number; rssMB: number }[] = [];
  label = '';
  private bytes: [number, number][] = [];
  /** [time, ffmpeg's total_size]: the output rate over the last 10 s (ffmpeg's own bitrate= is the average since start). */
  private outSizes: [number, number][] = [];
  private sink: Sink | null = null;
  private browser: ReturnType<typeof Bun.spawn> | null = null;
  private profile = mkdtempSync(join(tmpdir(), 'ozo-virtual-'));
  private server: ReturnType<typeof Bun.serve<Data>>;
  private ws: ServerWebSocket<Data> | null = null;
  readonly target: Target;
  /** A one-off token in the page's address: only that page may feed this stream's encoder. */
  private readonly token = crypto.randomUUID().replace(/-/g, '');

  constructor(public s: S, readonly a: Adapter<S>, readonly o: StreamOpts) {
    this.target = a.target(s, o.mode, o.stamp);
    const self = this;
    this.server = Bun.serve<Data>({
      hostname: '127.0.0.1', port: 0,
      fetch(req, server) {
        const u = new URL(req.url);
        if (u.pathname !== '/ingest' || u.searchParams.get('stream') !== s.id || u.searchParams.get('t') !== self.token) return new Response('not here', { status: 404 });
        const origin = req.headers.get('origin'); if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return new Response('no', { status: 403 });
        return server.upgrade(req, { data: { id: s.id } }) ? undefined : new Response('upgrade failed', { status: 400 });
      },
      websocket: {
        maxPayloadLength: 16 * 1024 * 1024,
        open(ws) { if (self.ws) { ws.close(4000, 'one page per stream'); return; } self.ws = ws; self.connected = true; self.log('page connected'); self.go(); self.resync(); },
        message(ws, msg) { if (ws === self.ws) self.onMessage(msg); },
        close(ws) { if (ws === self.ws) { self.ws = null; self.connected = false; self.sink?.stop(); self.sink = null; self.began = false; if (!self.stopped) self.log('page disconnected'); } },
      },
    });
  }
  get secret() { return this.target.secret; }
  /** Every key this stream holds (its own and each further destination's), for redaction. */
  get secrets() { return [this.target.secret, ...(this.target.more ?? []).map((m) => m.secret)]; }
  get file() { return this.target.secret ? null : this.target.url; }
  get mode() { return this.o.mode; }

  log(line: string) {
    const l = this.a.redact(line, this.secrets);
    this.lines.push(`${clock(Date.now())} ${l}`); if (this.lines.length > LOG_LINES) this.lines.shift();
    this.o.log?.(`${this.s.id}: ${l}`);
  }
  /** Sends the page a message (set, owner, next-look). */
  send(m: object) { try { this.ws?.send(JSON.stringify(m)); return Boolean(this.ws); } catch { return false; } }

  private onMessage(msg: string | Buffer) {
    if (typeof msg !== 'string') { if (this.sink) { this.sink.write(new Uint8Array(msg)); this.lastChunk = Date.now(); this.bytes.push([Date.now(), msg.byteLength]); } return; }
    let m: Record<string, unknown>; try { m = JSON.parse(msg); } catch { return; }
    if (m.type === 'begin' && m.gen === this.gen) this.begin(String(m.mime ?? 'video/webm'));
    else if (m.type === 'report') {
      this.report = m.report as Report; const r = this.report;
      if (r?.picture && r.look && this.began) { this.pics.push({ look: r.look.id, luma: r.picture.holoLuma, spread: r.picture.holoSpread }); if (this.pics.length > 2000) this.pics.splice(0, 1000); }
      if (!this.o.scan) this.watch();
    } else if (m.type === 'thumb' && typeof m.jpeg === 'string' && m.jpeg.length < MAX_THUMB * 1.4) {
      try { const b = Buffer.from(m.jpeg, 'base64'); if (b[0] === 0xff && b[1] === 0xd8) this.thumb = { t: Date.now(), jpeg: new Uint8Array(b) }; } catch { /* skip */ }
    } else if (m.type === 'event') {
      const kind = String(m.kind ?? ''), text = String(m.msg ?? '');
      this.o.onEvent?.(kind, text);
      if (kind === 'warn' || kind === 'owner' || kind === 'set' || kind === 'info') this.log(`${kind === 'warn' ? 'page: ' : ''}${text.slice(0, 300)}`);
    }
  }

  /** The dark-picture watchdog: a picture near black for darkSeconds is a failure, said loudly. An unpinned stream
   *  moves to another look; a pinned one is marked failed. */
  watch() {
    const r = this.report, now = Date.now(), look = r?.look?.id ?? null;
    if (!r?.picture || !look || !this.a.dark(r.picture.holoLuma, r.picture.holoSpread)) { this.darkSince = null; return; }
    this.darkSince ??= now;
    if (now - this.darkSince < this.o.darkSeconds * 1000) return;
    this.darkSince = null;
    if (this.s.look === look) {
      if (!this.failed) { this.failed = `pinned look ${look} draws next to nothing headless (luma ${r.picture.holoLuma})`; this.error = this.failed; this.log(`✗ ${this.failed}. Pick another look.`); }
      return;
    }
    this.swapped.push(look);
    this.log(`✗ look ${look} stayed near black for ${this.o.darkSeconds} s (luma ${r.picture.holoLuma} ±${r.picture.holoSpread}): swapping to another look`);
    this.send({ type: 'next-look' });
  }
  /** A page that reloaded (a dev-server update) opens with its address's options: send it the stream's current ones. */
  private resync() { const { theme, lockup, look, genre, mood, hide, folof, drift } = this.s; this.send({ type: 'set', theme, lockup, look, genre, mood, hide: hide ?? null, folof: folof ?? null, drift: drift ?? null }); }
  /** Asks the page for a fresh recorder (a new encoder needs a new stream header). */
  private go() { if (this.o.scan) return; this.gen++; this.send({ type: 'hello', want: true, gen: this.gen, sink: 'file' }); this.send({ type: 'go', gen: this.gen }); }
  private begin(mime: string) {
    this.sink?.stop();
    const { sink, label } = this.a.sink(this.s, this.o.mode, mime, this.target, (why) => {
      if (this.stopped) return;
      this.error = this.a.redact(why, this.secrets); this.sink = null; this.began = false; this.restarts++;
      this.log(`${this.error}; restarting in ${(this.o.restartMs ?? 3000) / 1000} s`);
      setTimeout(() => { if (!this.stopped) { this.error = null; this.go(); } }, this.o.restartMs ?? 3000);
    }, (l) => this.log(l));
    this.sink = sink; this.began = true; this.label = label;
    this.log(`recording (${mime}; ${label}) → ${this.target.shown}`);
  }
  launch() {
    const url = this.a.pageUrl(this.s, this.server.port!, { ...this.o.extra, t: this.token });
    this.browser = Bun.spawn([this.a.browser, ...this.a.browserArgs(url, this.profile, Boolean(this.o.headful))], { stdout: 'ignore', stderr: 'ignore' });
    this.log(`${this.o.mode === 'live' ? 'LIVE' : 'test'}: theme ${this.s.theme}, ${this.s.lockup}, ${this.s.genre ?? 'rotation'} → ${this.target.shown}`);
  }
  get pids() { return [this.browser?.pid, this.sink?.pid].filter((x): x is number => typeof x === 'number'); }
  status(usage: { cpu: number; rssMB: number }, now = Date.now()): StreamStatus {
    while (this.bytes.length && this.bytes[0][0] < now - 10_000) this.bytes.shift();
    const span = this.bytes.length > 1 ? (this.bytes.at(-1)![0] - this.bytes[0][0]) / 1000 : 0;
    const kbps = span >= 4 ? Math.round((this.bytes.reduce((a, b) => a + b[1], 0) * 8) / 1000 / span) : 0;
    const p = this.sink?.progress;
    const size = p?.sizeBytes ?? 0;
    if (size > 0 && (this.outSizes.at(-1)?.[1] ?? -1) !== size) this.outSizes.push([now, size]);
    if (!p || (this.outSizes.at(-1)?.[1] ?? 0) > size) this.outSizes = []; // a restarted ffmpeg counts from 0
    while (this.outSizes.length > 2 && this.outSizes[1][0] <= now - 10_000) this.outSizes.shift();
    const o0 = this.outSizes[0], o1 = this.outSizes.at(-1), oSpan = o0 && o1 ? (o1[0] - o0[0]) / 1000 : 0;
    const outKbps = oSpan >= 4 ? Math.round(((o1![1] - o0![1]) * 8) / 1000 / oSpan) : p && p.frame > 0 && p.kbps > 0 ? Math.round(p.kbps) : null;
    return {
      id: this.s.id, dest: this.o.mode === 'test' ? 'file' : this.s.dest, theme: this.s.theme, lockup: this.s.lockup, genre: this.s.genre, mood: this.s.mood, mode: this.o.mode,
      state: health({ now, started: this.started, connected: this.connected, began: this.began, lastChunk: this.lastChunk, error: this.error, stopped: this.stopped }),
      target: this.target.shown, error: this.error, kbps, pageFps: this.report?.fps ?? null, outKbps, encFps: p && p.frame > 0 ? p.fps : null, speed: p && p.frame > 0 ? p.speed : null, drops: p ? p.drop : 0,
      audioDb: this.report?.audio?.rmsDb ?? null, silentFor: this.report?.audio?.silentFor ?? 0, cpu: usage.cpu, rssMB: usage.rssMB,
      swapped: this.swapped, look: this.report?.look?.id ?? null, holoLuma: this.report?.picture?.holoLuma ?? null, holoSpread: this.report?.picture?.holoSpread ?? null,
      thumbAt: this.thumb?.t ?? null, restarts: this.restarts, uptime: Math.round((now - this.started) / 1000),
      key: typeof this.report?.key === 'string' ? this.report.key.slice(0, 40) : null,
    };
  }
  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.send({ type: 'stop' });
    this.sink?.stop();
    await Bun.sleep(1800);
    try { this.browser?.kill('SIGTERM'); } catch { /* gone */ }
    await Promise.race([this.browser?.exited, Bun.sleep(3000)]);
    try { this.browser?.kill('SIGKILL'); } catch { /* gone */ }
    this.server.stop(true);
    try { rmSync(this.profile, { recursive: true, force: true }); } catch { /* left for the OS to clear */ }
    this.log('stopped');
  }
}
