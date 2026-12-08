// The stream manager: holds every virtual stream's run, starts, stops and restarts them, edits the stream list,
// forwards live changes and owner commands to each page, keeps thumbnails and log lines, and guards Go live with the
// gate (gate.ts). It answers a small HTTP API (handle()) on a loopback port; the app's dashboard reaches it through its
// own server, never from a browser directly (a request with an Origin header is refused).
// No app imports: the app supplies the adapter, the store (read, write, validate) and the build hash.
import { challenge, checkGate, GATE_MS, phrase, type Challenge, silence } from './gate';
import { cleanJam } from './jam';
import { addSpec, duplicateSpec, ID, LIVE_FIELDS, patchSpec, removeSpec, type LiveField } from './store';
import { Stream, type Adapter } from './stream';
import { stampOf, type Mode, type Spec, type StreamStatus } from './types';

export interface Store<S extends Spec> {
  read(): { streams: S[]; problems: string[] };
  write(streams: S[]): void;
  /** One stream from JSON: cleaned, or why not. */
  validate(raw: unknown): { spec: S | null; problem: string | null };
}
export interface ManagerDeps<S extends Spec> {
  /** null: no browser or encoder on this machine (start refuses and says why). */
  adapter: Adapter<S> | null;
  why?: string;
  store: Store<S>;
  build(): string;
  /** CPU and memory per stream (process trees) and the whole machine's GPU. */
  usage(pids: number[][]): { cpu: number; rssMB: number }[];
  gpu(): number | null;
  darkSeconds: number;
  log?: (line: string) => void;
  /** Starts a stream (tests pass a fake). */
  make?: (s: S, a: Adapter<S>, mode: Mode) => Run<S>;
  now?: () => number;
  nonce?: () => string;
}
/** What the manager needs of a running stream (Stream, or a fake in tests). */
export interface Run<S extends Spec> {
  s: S; readonly mode: Mode; readonly lines: string[]; thumb: { t: number; jpeg: Uint8Array } | null; failed: string | null;
  launch(): void; stop(): Promise<void>; send(m: object): boolean; log(line: string): void;
  readonly pids: number[]; status(u: { cpu: number; rssMB: number }, now?: number): StreamStatus;
}
export interface Row<S extends Spec> { spec: S; status: StreamStatus | null; log: string[] }

const json = (b: unknown, status = 200) => Response.json(b, { status, headers: { 'cache-control': 'no-store' } });
const fail = (error: string, status = 400) => json({ error }, status);

export class Manager<S extends Spec> {
  private runs = new Map<string, Run<S>>();
  /** Log lines kept after a stream stops (so the card still shows why). */
  private last = new Map<string, string[]>();
  private gates = new Map<string, Challenge>();
  private busy = new Set<string>();
  constructor(readonly d: ManagerDeps<S>) {}
  private now() { return this.d.now?.() ?? Date.now(); }
  private say(l: string) { this.d.log?.(l); }

  list() { return this.d.store.read(); }
  spec(id: string) { return this.list().streams.find((s) => s.id === id) ?? null; }
  running(id: string) { return this.runs.get(id) ?? null; }

  rows(): { rows: Row<S>[]; problems: string[]; gpu: number | null; build: string; ready: string | null } {
    const { streams, problems } = this.list();
    const runs = streams.map((s) => this.runs.get(s.id) ?? null);
    const usage = this.d.usage(runs.map((r) => r?.pids ?? []));
    const rows = streams.map((spec, i) => { const r = runs[i]; return { spec, status: r ? r.status(usage[i] ?? { cpu: 0, rssMB: 0 }, this.now()) : null, log: (r?.lines ?? this.last.get(spec.id) ?? []).slice(-12) }; });
    return { rows, problems, gpu: this.runs.size ? this.d.gpu() : null, build: this.d.build(), ready: this.d.adapter ? null : this.d.why ?? 'no browser or ffmpeg' };
  }

  async start(id: string, mode: Mode = 'test'): Promise<string> {
    const s = this.spec(id); if (!s) throw new Error(`no stream ${id}`);
    if (!this.d.adapter) throw new Error(this.d.why ?? 'this machine cannot run streams');
    if (this.busy.has(id)) throw new Error(`${id} is busy: try again in a moment`);
    if (this.runs.has(id)) await this.stop(id);
    const a = this.d.adapter;
    const r = this.d.make ? this.d.make(s, a, mode) : new Stream<S>(s, a, { mode, stamp: stampOf(), darkSeconds: this.d.darkSeconds, log: (l) => this.say(l) });
    this.runs.set(id, r); r.launch();
    return mode === 'live' ? `${id} is LIVE` : `${id}: test started (local file only)`;
  }
  async stop(id: string): Promise<string> {
    const r = this.runs.get(id); if (!r) return `${id} was not running`;
    this.busy.add(id);
    try { await r.stop(); } finally { this.busy.delete(id); }
    this.runs.delete(id); this.last.set(id, r.lines.slice(-40)); this.gates.delete(id);
    return `${id} stopped`;
  }
  /** Restart keeps the mode, except live: a live stream restarts as a test unless the gate is passed again. */
  async restart(id: string): Promise<string> { const r = this.runs.get(id); await this.stop(id); await this.start(id, 'test'); return r?.mode === 'live' ? `${id} restarted as a test (live needs the gate again)` : `${id} restarted`; }
  async stopAll() { await Promise.all([...this.runs.keys()].map((id) => this.stop(id))); }

  /** Live changes from a picker: saved to the list, and sent to the page if it runs (theme and lockup apply at once;
   *  look, genre and mood on the page's next beat). */
  set(id: string, patch: Partial<Record<LiveField, string | null>>): S {
    const { streams } = this.list();
    const { list, next } = patchSpec(streams, id, patch);
    const v = this.d.store.validate(next); if (!v.spec) throw new Error(v.problem ?? 'not a valid stream');
    this.d.store.write(list.map((x) => (x.id === id ? v.spec! : x)));
    const r = this.runs.get(id);
    if (r) { const sent: Record<string, unknown> = {}; for (const k of LIVE_FIELDS) if (k in patch) sent[k] = v.spec[k] ?? null; r.s = { ...r.s, ...sent }; r.send({ type: 'set', ...sent }); r.log(`set ${Object.entries(sent).map(([k, x]) => `${k} ${x ?? 'auto'}`).join(', ')}`); }
    return v.spec;
  }
  /** An owner command (!drop, !card ...) for one stream's page. */
  owner(id: string, text: string): string {
    const t = String(text ?? '').trim();
    if (!t.startsWith('!') || t.length > 160) throw new Error('an owner command starts with ! (up to 160 characters)');
    const r = this.runs.get(id); if (!r) throw new Error(`${id} is not running`);
    if (!r.send({ type: 'owner', text: t })) throw new Error(`${id}'s page is not connected yet`);
    r.log(`owner ${t}`);
    return `sent ${t.split(/\s/)[0]} to ${id}`;
  }
  /** Jam on air (kekek in the cockpit): one batch of notes for one stream's page, checked (notes only) and passed on at
   *  once. Not logged per batch (a jam is many); arming, disarming and panics are. */
  private jamArmed = new Map<string, boolean>();
  jam(id: string, raw: unknown): string {
    const j = cleanJam(raw); if (!j) throw new Error('not a jam batch');
    const r = this.runs.get(id); if (!r) throw new Error(`${id} is not running`);
    if (!r.send({ type: 'jam', ...j })) throw new Error(`${id}'s page is not connected yet`);
    const was = this.jamArmed.get(id) ?? false;
    if (was !== j.armed) { this.jamArmed.set(id, j.armed); r.log(j.armed ? 'jam: on air' : 'jam: off air (every note released)'); }
    else if (j.panic) r.log('jam: panic (every note released)');
    return 'ok';
  }
  add(raw: unknown): S {
    const v = this.d.store.validate(raw); if (!v.spec) throw new Error(v.problem ?? 'not a valid stream');
    this.d.store.write(addSpec(this.list().streams, v.spec)); return v.spec;
  }
  duplicate(id: string): S { const { list, copy } = duplicateSpec(this.list().streams, id); this.d.store.write(list); return copy; }
  remove(id: string) { if (this.runs.has(id)) throw new Error(`stop ${id} first`); this.d.store.write(removeSpec(this.list().streams, id)); this.last.delete(id); }

  /** Go live, step 1: the frame and the build that would go out, and what to type. */
  prepareLive(id: string) {
    const s = this.spec(id); if (!s) throw new Error(`no stream ${id}`);
    if (s.dest === 'file') throw new Error(`${id} goes to a file only: pick twitch, youtube or kick in the list first`);
    const r = this.runs.get(id); if (!r) throw new Error(`start a test of ${id} first, so there is a frame to check`);
    if (r.mode === 'live') throw new Error(`${id} is already live`);
    if (r.failed) throw new Error(`${id} failed its picture check: ${r.failed}`);
    const st = r.status({ cpu: 0, rssMB: 0 }), quiet = silence(st.audioDb, st.silentFor);
    if (quiet) throw new Error(quiet);
    const c = challenge(id, this.d.build(), r.thumb?.t ?? null, this.now(), this.d.nonce?.() ?? crypto.randomUUID());
    if ('why' in c) throw new Error(c.why);
    this.gates.set(id, c);
    // the exact frame the challenge is tied to, so the dialog shows that one and not a later thumbnail
    return { nonce: c.nonce, build: c.build, frameAt: c.frameAt, frame: Buffer.from(r.thumb!.jpeg).toString('base64'), dest: s.dest, phrase: phrase(c.build), expiresAt: c.issuedAt + GATE_MS };
  }
  /** Go live, step 2: only with the owner's typed answer to this stream's current challenge. */
  async goLive(id: string, input: { nonce: string; typed: string; frameAt: number }): Promise<string> {
    const c = this.gates.get(id);
    const g = checkGate(c, input, this.now(), this.d.build());
    if (!g.ok) throw new Error(g.why);
    const run = this.runs.get(id), st = run?.status({ cpu: 0, rssMB: 0 }), quiet = st ? silence(st.audioDb, st.silentFor) : 'the test stopped: start it again';
    if (quiet) throw new Error(quiet);
    this.gates.delete(id);
    this.say(`${id}: Go live passed the gate (build ${c!.build}, frame ${new Date(c!.frameAt).toISOString()})`);
    return this.start(id, 'live');
  }

  /** The HTTP API. Every answer is JSON except thumbnails. */
  async handle(req: Request): Promise<Response> {
    if (req.headers.get('origin')) return fail('not from a browser: use the dashboard', 403);
    // loopback names only: a page that rebinds its own DNS name to 127.0.0.1 sends its own Host, and is refused
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/i.test(new URL(req.url).hostname)) return fail('this Mac only', 403);
    const url = new URL(req.url), p = url.pathname.replace(/\/+$/, ''), m = req.method;
    if (m !== 'GET' && m !== 'DELETE' && !(req.headers.get('content-type') ?? '').includes('application/json')) return fail('send JSON', 415);
    const body = async () => { try { const b = await req.json(); return (b && typeof b === 'object' ? b : {}) as Record<string, unknown>; } catch { return {}; } };
    try {
      if (p === '/streams' && m === 'GET') return json(this.rows());
      if (p === '/streams' && m === 'POST') return json({ ok: true, spec: this.add(await body()) });
      const hit = p.match(/^\/streams\/([^/]+)(?:\/(.+))?$/); if (!hit) return fail('not found', 404);
      const id = hit[1], action = hit[2] ?? '';
      if (!ID.test(id)) return fail('bad id', 400);
      if (action === 'thumb' && m === 'GET') { const t = this.runs.get(id)?.thumb; return t ? new Response(new Blob([t.jpeg as Uint8Array<ArrayBuffer>]), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'x-frame-at': String(t.t) } }) : fail('no frame yet', 404); }
      if (action === 'log' && m === 'GET') return json({ lines: this.runs.get(id)?.lines ?? this.last.get(id) ?? [] });
      if (action === '' && m === 'DELETE') { this.remove(id); return json({ ok: true, say: `${id} removed` }); }
      if (m !== 'POST') return fail('not found', 404);
      const b = await body();
      switch (action) {
        case 'start': if (b.mode === 'live') return fail('live goes through the gate (live/prepare, then live)', 403); return json({ ok: true, say: await this.start(id, 'test') });
        case 'stop': return json({ ok: true, say: await this.stop(id) });
        case 'restart': return json({ ok: true, say: await this.restart(id) });
        case 'set': { const patch: Partial<Record<LiveField, string | null>> = {}; for (const k of LIVE_FIELDS) if (k in b) patch[k] = typeof b[k] === 'string' && b[k] ? String(b[k]) : null; return json({ ok: true, spec: this.set(id, patch) }); }
        case 'owner': return json({ ok: true, say: this.owner(id, String(b.text ?? '')) });
        case 'jam': return json({ ok: true, say: this.jam(id, b) });
        case 'duplicate': return json({ ok: true, spec: this.duplicate(id) });
        case 'live/prepare': return json({ ok: true, ...this.prepareLive(id) });
        case 'live': return json({ ok: true, say: await this.goLive(id, { nonce: String(b.nonce ?? ''), typed: String(b.typed ?? ''), frameAt: Number(b.frameAt) }) });
        default: return fail('not found', 404);
      }
    } catch (e) { return fail((e as Error).message, 409); }
  }
}
