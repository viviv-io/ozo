// The station's one autopilot (autopilot.ts) and its routes, apart from the station itself so the Streams routes can
// count a stream change as a touch without loading the station. Loopback only, like everything on the station:
//   GET  /api/broadcast/autopilot          settings and who steers now (pages poll it; starfield shows it)
//   POST /api/broadcast/autopilot          a settings patch {on, afterMin, blend, folof, scenes} (not a touch)
//   POST /api/broadcast/autopilot/touch    {from}: a manual touch from a control that has no route of its own
// Cross-origin reads and writes are allowed only from loopback pages (the starfield folof dashboard runs on its own
// port), and a write must be JSON. Settings are saved in data/broadcast/autopilot.json; who steers is never written down.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { listen } from '../folof/control';
import { APP } from '../library';
import { cleanSettings, steering, type AutopilotSettings, type Steering } from './autopilot';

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
    if (this.file) { try { mkdirSync(dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify(this.settings, null, 2)); } catch { /* kept in memory */ } }
    return this.settings;
  }
  view() { return { settings: this.settings, steering: this.steering(), now: this.now() }; }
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
  if (p !== '/api/broadcast/autopilot' && p !== '/api/broadcast/autopilot/touch') return null;
  const o = req.headers.get('origin');
  if (o && !LOOPBACK.test(o)) return fail('only pages on this machine', 403);
  if (m === 'OPTIONS') return cors(req, new Response(null, { status: 204 }));
  if (m === 'GET' && p === '/api/broadcast/autopilot') return cors(req, json(ap.view()));
  if (m !== 'POST') return fail('GET or POST', 405);
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return fail('send JSON', 415);
  let b: Record<string, unknown> = {};
  try { b = (await req.json()) as Record<string, unknown>; } catch { /* empty */ }
  if (p === '/api/broadcast/autopilot') ap.set(b);
  else ap.touch(typeof b.from === 'string' ? b.from : 'a control');
  return cors(req, json(ap.view()));
}
