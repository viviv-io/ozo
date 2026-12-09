// The station's one autopilot (autopilot.ts) and its routes, apart from the station itself so the Streams routes can
// count a stream change as a touch without loading the station. Loopback only, like everything on the station:
//   GET  /api/broadcast/autopilot          settings and who steers now (pages poll it; starfield shows it)
//   POST /api/broadcast/autopilot          a settings patch {on, afterMin, blend, folof, scenes} (not a touch)
//   POST /api/broadcast/autopilot/touch    {from}: a manual touch from a control that has no route of its own
//   POST /api/broadcast/autopilot/engage   Auto blend: the autopilot steers from now
//   POST /api/broadcast/autopilot/next     Auto blend's next station now (by its order); /prev the one played before
//   POST /api/broadcast/station            {id | null}: the stream plays this ozo fm station (null: its own mix); a touch
// Cross-origin reads and writes are allowed only from loopback pages (the starfield folof dashboard runs on its own
// port), and a write must be JSON. Settings are saved in data/broadcast/autopilot.json; who steers is never written down.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { listen } from '../folof/control';
import { APP } from '../library';
import { cleanSettings, steering, type AutopilotSettings, type Steering, type Tuned } from './autopilot';
import { moveDue, nextStation, stopsSince, tunable } from './stationTune';

/** Names a touch may carry (shown as "you touched … at"). */
const FROM = /^[\w .:-]{1,40}$/;

export class Autopilot {
  settings: AutopilotSettings;
  lastTouch: number;
  lastFrom: string | null = null;
  constructor(private file: string | null, private now: () => number = Date.now) {
    this.lastTouch = now();
    let saved: unknown = null;
    if (file && existsSync(file)) { try { saved = JSON.parse(readFileSync(file, 'utf8')); } catch { /* defaults */ } }
    this.settings = cleanSettings(saved);
    // the station it was tuned to comes back after a restart (a station switch keeps the stream's music)
    const t = (saved as { tuned?: Partial<Tuned> } | null)?.tuned;
    if (t && typeof t.id === 'string' && tunable(t.id)) this.tuned = { id: t.id, at: now(), by: t.by === 'autopilot' || t.by === 'chat' ? t.by : 'you' };
  }
  private save(): void {
    if (!this.file) return;
    try { mkdirSync(dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify({ ...this.settings, tuned: this.tuned }, null, 2)); } catch { /* kept in memory */ }
  }
  /** The ozo fm station the stream plays (null: its own mix), and the last few, so Auto blend doesn't go back. */
  tuned: Tuned | null = null;
  recent: string[] = [];
  rand: () => number = Math.random;
  /** Sections a station has played (stationTune.ts's clock; a test may count its own). */
  sections = stopsSince;
  /** Tune the stream to a synced station (null: back to its own mix). False for a station it can't play. */
  tune(id: string | null, by: Tuned['by'], back = false): boolean {
    if (id !== null && !tunable(id)) return false;
    if (id === (this.tuned?.id ?? null)) return true;
    if (this.tuned) {
      this.recent = [this.tuned.id, ...this.recent.filter((x) => x !== this.tuned!.id)].slice(0, 4);
      // what Previous goes back through (going back doesn't push what it leaves)
      if (!back) this.history = [...this.history, this.tuned.id].slice(-32);
    }
    this.tuned = id ? { id, at: this.now(), by } : null;
    this.save();
    this.onTuned?.(id);
    return true;
  }
  /** Called when the tuned station actually changes (the cockpit puts that station's instruments back). */
  onTuned: ((id: string | null) => void) | null = null;
  /** The stations played before this one, oldest first (Previous walks back through them). */
  history: string[] = [];
  /** Next (the cockpit's button): Auto blend's next station now, by its order; the page crossfades on the playing
   *  station's next bar line, as Tune in does. Not a touch: the autopilot keeps steering if it was. Null: nowhere to go. */
  next(): string | null {
    const n = nextStation(this.settings, this.tuned?.id ?? null, this.recent, this.rand());
    if (!n || !this.tune(n, this.steering().who === 'autopilot' ? 'autopilot' : 'you')) return null;
    return n;
  }
  /** Previous: the station played before this one (null: none left). */
  prev(): string | null {
    while (this.history.length) {
      const id = this.history.pop()!;
      if (id !== this.tuned?.id && this.tune(id, this.steering().who === 'autopilot' ? 'autopilot' : 'you', true)) return id;
    }
    return null;
  }
  /** Auto blend: the autopilot steers from now (the grid's button). */
  engage(): void {
    if (!this.settings.on) this.set({ on: true });
    this.lastTouch = this.now() - this.settings.afterMin * 60_000;
    this.lastFrom = 'auto blend';
  }
  /** Moves on to a neighbouring station when the autopilot steers and the station has played its sections. Called
   *  whenever a page or panel reads (every second while a stream runs). Returns the new station, or null. */
  tick(): string | null {
    const t = this.tuned;
    if (!t || !this.settings.stations || this.steering().who !== 'autopilot') return null;
    // its sections count from when it was tuned, or from when the autopilot took over, whichever is later
    const from = Math.max(t.at, this.steering().since);
    if (!moveDue(this.settings, t.id, from, this.now(), this.sections)) return null;
    const next = nextStation(this.settings, t.id, this.recent, this.rand());
    if (!next) return null;
    this.tune(next, 'autopilot');
    return next;
  }
  /** A manual touch: you steer again, from now. */
  touch(from: string): void {
    this.lastTouch = this.now();
    this.lastFrom = FROM.test(from) ? from : 'a control';
  }
  steering(): Steering { return steering(this.settings, this.lastTouch, this.lastFrom, this.now()); }
  /** A settings change from a panel. It is not a steering touch, except that turning it off hands control back. */
  set(raw: unknown): AutopilotSettings {
    const was = this.steering().who;
    this.settings = cleanSettings(raw, this.settings);
    if (was === 'autopilot' && !this.settings.on) this.lastTouch = this.now();
    this.save();
    return this.settings;
  }
  view() { this.tick(); return { settings: this.settings, steering: this.steering(), tuned: this.tuned, now: this.now() }; }
}
export type AutopilotView = ReturnType<Autopilot['view']>;

const G = globalThis as unknown as { __ozoPilot?: Autopilot; __ozoPilotOff?: () => void };
export const pilot = (G.__ozoPilot ??= new Autopilot(join(APP, 'data', 'broadcast', 'autopilot.json')));
/** Any folof line not sent by the autopilot itself is somebody steering (the starfield dashboard, a shell, a chat session). */
G.__ozoPilotOff?.();
G.__ozoPilotOff = listen((l) => { if (l.from !== 'autopilot') pilot.touch(l.from === 'starfield' ? 'folof dashboard' : `folof ${l.from}`); });

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
const cors = (req: Request, r: Response) => {
  const o = req.headers.get('origin');
  if (o && LOOPBACK.test(o)) { r.headers.set('Access-Control-Allow-Origin', o); r.headers.set('Access-Control-Allow-Headers', 'content-type'); r.headers.set('Access-Control-Allow-Methods', 'GET, POST'); r.headers.set('Vary', 'Origin'); }
  return r;
};

export async function pilotRoutes({ req, p, m }: Pick<Ctx, 'req' | 'p' | 'm'>, ap: Autopilot = pilot): Promise<Response | null> {
  if (p !== '/api/broadcast/autopilot' && p !== '/api/broadcast/autopilot/touch' && p !== '/api/broadcast/autopilot/engage' && p !== '/api/broadcast/autopilot/next' && p !== '/api/broadcast/autopilot/prev' && p !== '/api/broadcast/station') return null;
  const o = req.headers.get('origin');
  if (o && !LOOPBACK.test(o)) return fail('only pages on this machine', 403);
  if (m === 'OPTIONS') return cors(req, new Response(null, { status: 204 }));
  if (m === 'GET' && p === '/api/broadcast/autopilot') return cors(req, json(ap.view()));
  if (m !== 'POST') return fail('GET or POST', 405);
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return fail('send JSON', 415);
  let b: Record<string, unknown> = {};
  try { b = (await req.json()) as Record<string, unknown>; } catch { /* empty */ }
  if (p === '/api/broadcast/autopilot') ap.set(b);
  else if (p === '/api/broadcast/autopilot/engage') ap.engage();
  else if (p === '/api/broadcast/autopilot/next' || p === '/api/broadcast/autopilot/prev') {
    // move now (the page crossfades on the playing station's next bar line); 409 when there is nowhere to go
    if (!(p.endsWith('/next') ? ap.next() : ap.prev())) return cors(req, fail(p.endsWith('/next') ? 'no other station to move to' : 'no station before this one', 409));
  }
  else if (p === '/api/broadcast/station') {
    // a station card: the stream plays it (null: its own mix again), and that is a touch
    const id = typeof b.id === 'string' ? b.id : null;
    if (!ap.tune(id, 'you')) return cors(req, fail('that station plays on its own stream, not here', 409));
    ap.touch('station grid');
  }
  else ap.touch(typeof b.from === 'string' ? b.from : 'a control');
  return cors(req, json(ap.view()));
}
