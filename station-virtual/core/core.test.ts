import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { challenge, checkGate, FRAME_MAX_AGE_MS, GATE_MS, phrase, type Challenge } from './gate';
import { Manager, type Run, type Store } from './manager';
import { addSpec, duplicateSpec, freeId, patchSpec, removeSpec } from './store';
import type { Mode, Spec, StreamStatus } from './types';

const spec = (id: string, o: Partial<Spec> = {}): Spec => ({ id, dest: 'twitch', theme: 'D', lockup: 'L3', genre: null, look: null, mood: null, ...o });

describe('core stays free of app imports', () => {
  test('only node, bun and its own files', () => {
    for (const f of readdirSync(import.meta.dir).filter((x) => x.endsWith('.ts') && !x.endsWith('.test.ts'))) {
      const src = readFileSync(join(import.meta.dir, f), 'utf8');
      for (const m of src.matchAll(/from '([^']+)'/g)) expect(m[1].startsWith('node:') || m[1] === 'bun' || m[1].startsWith('./')).toBe(true);
    }
  });
});

describe('gate', () => {
  const now = 1_000_000, build = 'abc1234def';
  const c = challenge('s', build, now - 2000, now, 'n1') as Challenge;
  const ok = { nonce: 'n1', typed: 'live abc1234def', frameAt: now - 2000 };
  test('a challenge needs a build hash and a fresh frame', () => {
    expect('why' in challenge('s', '', now, now, 'n')).toBe(true);
    expect('why' in challenge('s', build, null, now, 'n')).toBe(true);
    expect('why' in challenge('s', build, now - FRAME_MAX_AGE_MS - 1, now, 'n')).toBe(true);
    expect(c.build).toBe(build);
  });
  test('opens only for the typed phrase on the current challenge, frame and build', () => {
    expect(checkGate(c, ok, now + 1000, build)).toEqual({ ok: true });
    expect(checkGate(c, { ...ok, typed: '  LIVE   abc1234def ' }, now, build).ok).toBe(true);
    expect(checkGate(undefined, ok, now, build).ok).toBe(false);
    expect(checkGate(c, { ...ok, typed: 'live' }, now, build).ok).toBe(false);
    expect(checkGate(c, { ...ok, typed: 'yes' }, now, build).ok).toBe(false);
    expect(checkGate(c, { ...ok, nonce: 'other' }, now, build).ok).toBe(false);
    expect(checkGate(c, { ...ok, frameAt: now }, now, build).ok).toBe(false);
    expect(checkGate(c, ok, now + GATE_MS + 1, build).ok).toBe(false);
    expect(checkGate(c, ok, now, 'fff0000aaa').ok).toBe(false);
    expect(phrase(build)).toBe('live abc1234def');
  });
});

describe('store', () => {
  test('free ids', () => {
    expect(freeId(['a'], 'b')).toBe('b');
    expect(freeId(['ozo-d'], 'ozo-d')).toBe('ozo-d-2');
    expect(freeId(['ozo-d', 'ozo-d-2'], 'ozo-d-2')).toBe('ozo-d-3');
    expect(freeId([], 'Night Show!')).toBe('night-show');
    expect(freeId(['x'.repeat(24)], 'x'.repeat(24)).length).toBeLessThanOrEqual(24);
  });
  test('add, duplicate, patch, remove', () => {
    let l = addSpec([], spec('a'));
    expect(() => addSpec(l, spec('a'))).toThrow();
    expect(() => addSpec(l, spec('Bad Id'))).toThrow();
    const d = duplicateSpec(l, 'a'); l = d.list;
    expect(d.copy.id).toBe('a-2'); expect(l.map((x) => x.id)).toEqual(['a', 'a-2']);
    const p = patchSpec(l, 'a-2', { theme: 'F', look: null, id: 'zzz' } as never);
    expect(p.next).toMatchObject({ id: 'a-2', theme: 'F', look: null });
    expect(removeSpec(p.list, 'a').map((x) => x.id)).toEqual(['a-2']);
    expect(() => removeSpec(l, 'nope')).toThrow();
  });
});

class Fake implements Run<Spec> {
  lines: string[] = []; thumb: { t: number; jpeg: Uint8Array } | null = null; failed: string | null = null; sent: object[] = []; stopped = false; launched = false; audioDb: number | null = -20; silentFor = 0;
  constructor(public s: Spec, readonly mode: Mode) {}
  launch() { this.launched = true; }
  async stop() { this.stopped = true; }
  send(m: object) { this.sent.push(m); return true; }
  log(l: string) { this.lines.push(l); }
  pids = [];
  status(): StreamStatus { return { id: this.s.id, dest: this.s.dest, theme: this.s.theme, lockup: this.s.lockup, genre: this.s.genre, mode: this.mode, state: 'recording', target: 'file', error: null, kbps: 0, outKbps: null, pageFps: 30, encFps: null, speed: null, drops: 0, audioDb: this.audioDb, silentFor: this.silentFor, cpu: 1, rssMB: 1, look: null, holoLuma: 20, holoSpread: 20, swapped: [], thumbAt: this.thumb?.t ?? null }; }
}
function setup() {
  let list: Spec[] = [spec('a'), spec('f', { dest: 'file' })];
  const made: Fake[] = []; let now = 5_000_000;
  const store: Store<Spec> = { read: () => ({ streams: list, problems: [] }), write: (s) => { list = s; }, validate: (raw) => { const r = raw as Spec; return r.theme === 'Z' ? { spec: null, problem: 'no theme Z' } : { spec: { ...spec(r.id), ...r }, problem: null }; } };
  const m = new Manager<Spec>({ adapter: {} as never, store, build: () => 'abc1234def', usage: (p) => p.map(() => ({ cpu: 0, rssMB: 0 })), gpu: () => null, darkSeconds: 10, make: (s, _a, mode) => { const f = new Fake(s, mode); made.push(f); return f; }, now: () => now, nonce: () => 'n1' });
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => m.handle(new Request(`http://127.0.0.1:5849${path}`, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }));
  return { m, made, call, list: () => list, tick: (ms: number) => { now += ms; } };
}

describe('manager', () => {
  test('refuses browsers (an Origin) and non-JSON writes', async () => {
    const { call } = setup();
    expect((await call('GET', '/streams', undefined, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await call('POST', '/streams/a/start')).status).toBe(415);
  });
  test('jam: notes only to the running page, in order; bad batches refused', async () => {
    const { call, made } = setup();
    expect((await call('POST', '/streams/a/jam', { seq: 1, sent: 1, armed: true, notes: [] })).status).toBe(409); // not running
    await call('POST', '/streams/a/start', {});
    expect((await call('POST', '/streams/a/jam', { seq: 1, sent: 1, armed: true, notes: [{ t: 1, n: 60, v: 90 }], device: 'KeyStep', sysex: [240, 1] })).status).toBe(200);
    expect((await call('POST', '/streams/a/jam', { seq: 2, sent: 2, armed: true, notes: [{ t: 2, n: 60, v: 0 }] })).status).toBe(200);
    const jams = made[0].sent.filter((x) => (x as { type: string }).type === 'jam') as { seq: number; notes: unknown[] }[];
    expect(jams.map((j) => j.seq)).toEqual([1, 2]);
    expect(JSON.stringify(jams)).not.toContain('KeyStep');
    expect(JSON.stringify(jams)).not.toContain('sysex');
    expect((await call('POST', '/streams/a/jam', { hello: 1 })).status).toBe(409);
  });
  test('start, set, owner, stop', async () => {
    const { call, made, list } = setup();
    expect((await call('POST', '/streams/a/start', {})).status).toBe(200);
    expect(made[0].launched && made[0].mode).toBe('test');
    expect((await call('POST', '/streams/a/set', { theme: 'F', mood: 'dark' })).status).toBe(200);
    expect(list()[0]).toMatchObject({ theme: 'F', mood: 'dark' });
    expect(made[0].sent.at(-1)).toEqual({ type: 'set', theme: 'F', mood: 'dark' });
    expect((await call('POST', '/streams/a/set', { theme: 'Z' })).status).toBe(409);
    // the overlay pick: saved per stream and sent to the running page; clearing it sends null, never nothing
    expect((await call('POST', '/streams/a/set', { hide: 'poll,bursts' })).status).toBe(200);
    expect(list()[0]).toMatchObject({ hide: 'poll,bursts' });
    expect(made[0].sent.at(-1)).toEqual({ type: 'set', hide: 'poll,bursts' });
    await call('POST', '/streams/a/set', { hide: '' });
    expect(made[0].sent.at(-1)).toEqual({ type: 'set', hide: null });
    expect((await call('POST', '/streams/a/owner', { text: '!drop' })).status).toBe(200);
    expect(made[0].sent.at(-1)).toEqual({ type: 'owner', text: '!drop' });
    expect((await call('POST', '/streams/a/owner', { text: 'drop' })).status).toBe(409);
    const rows = await (await call('GET', '/streams')).json();
    expect(rows.rows[0].status.state).toBe('recording');
    await call('POST', '/streams/a/stop', {});
    expect(made[0].stopped).toBe(true);
    expect((await call('POST', '/streams/a/owner', { text: '!drop' })).status).toBe(409);
  });
  test('live never starts from start, only through the gate', async () => {
    const { call, made, tick } = setup();
    expect((await call('POST', '/streams/a/start', { mode: 'live' })).status).toBe(403);
    expect((await call('POST', '/streams/a/live/prepare', {})).status).toBe(409); // not running: no frame
    await call('POST', '/streams/a/start', {});
    expect((await call('POST', '/streams/a/live/prepare', {})).status).toBe(409); // no thumbnail yet
    made[0].thumb = { t: 5_000_000, jpeg: new Uint8Array([0xff, 0xd8, 1]) };
    const prep = await (await call('POST', '/streams/a/live/prepare', {})).json();
    expect(prep).toMatchObject({ nonce: 'n1', build: 'abc1234def', phrase: 'live abc1234def', frameAt: 5_000_000 });
    expect(prep.frame).toBe(Buffer.from([0xff, 0xd8, 1]).toString('base64'));
    expect((await call('POST', '/streams/a/live', { nonce: 'n1', typed: 'live', frameAt: 5_000_000 })).status).toBe(409);
    expect(made.length).toBe(1);
    tick(1000);
    expect((await call('POST', '/streams/a/live', { nonce: 'n1', typed: 'live abc1234def', frameAt: 5_000_000 })).status).toBe(200);
    expect(made.at(-1)!.mode).toBe('live');
    // a used challenge can't be used again
    expect((await call('POST', '/streams/a/live', { nonce: 'n1', typed: 'live abc1234def', frameAt: 5_000_000 })).status).toBe(409);
    // restart drops back to a test
    await call('POST', '/streams/a/restart', {});
    expect(made.at(-1)!.mode).toBe('test');
  });
  test('Go live refuses a silent stream, at the challenge and again at the answer', async () => {
    const { call, made } = setup();
    await call('POST', '/streams/a/start', {}); made[0].thumb = { t: 5_000_000, jpeg: new Uint8Array([0xff, 0xd8]) };
    made[0].audioDb = -90;
    const r = await call('POST', '/streams/a/live/prepare', {});
    expect(r.status).toBe(409); expect((await r.json()).error).toContain('silent');
    made[0].audioDb = null;
    expect((await call('POST', '/streams/a/live/prepare', {})).status).toBe(409);
    made[0].audioDb = -20;
    expect((await call('POST', '/streams/a/live/prepare', {})).status).toBe(200);
    made[0].silentFor = 10; // fell silent after the challenge
    expect((await (await call('POST', '/streams/a/live', { nonce: 'n1', typed: 'live abc1234def', frameAt: 5_000_000 })).json()).error).toContain('silent');
    expect(made.length).toBe(1);
  });
  test('a file stream has no Go live', async () => {
    const { call, made } = setup();
    await call('POST', '/streams/f/start', {}); made[0].thumb = { t: 5_000_000, jpeg: new Uint8Array([0xff, 0xd8]) };
    expect((await call('POST', '/streams/f/live/prepare', {})).status).toBe(409);
  });
  test('add, duplicate, remove', async () => {
    const { call, list } = setup();
    expect((await call('POST', '/streams', { id: 'n', dest: 'file', theme: 'A' })).status).toBe(200);
    expect((await call('POST', '/streams/a/duplicate', {})).status).toBe(200);
    expect(list().map((x) => x.id)).toEqual(['a', 'a-2', 'f', 'n']);
    await call('POST', '/streams/a/start', {});
    expect((await call('DELETE', '/streams/a')).status).toBe(409); // running
    expect((await call('DELETE', '/streams/n')).status).toBe(200);
    expect(list().map((x) => x.id)).toEqual(['a', 'a-2', 'f']);
  });
});

test('the manager answers loopback names only (a DNS-rebinding page sends its own Host)', async () => {
  const { Manager } = await import('./manager');
  const m = new Manager({ adapter: null, why: 'no browser', store: { read: () => ({ streams: [], problems: [] }), write: () => {}, validate: () => ({ spec: null, problem: 'x' }) }, build: () => 'abcdef1234', darkSeconds: 10, log: () => {}, usage: () => [], gpu: () => null } as never);
  expect((await m.handle(new Request('http://evil.example:5849/streams'))).status).toBe(403);
  expect((await m.handle(new Request('http://127.0.0.1:5849/streams'))).status).toBe(200);
  expect((await m.handle(new Request('http://localhost:5849/streams'))).status).toBe(200);
});

test('a stream with further destinations redacts every one of their keys in its log', async () => {
  const { Stream } = await import('./stream');
  const keys = ['live_1_FAKEmainkey', 'yt-FAKE-key-0001', 'sk_FAKEkick00001'];
  const said: string[] = [];
  const a = {
    browser: '/nonexistent', pageUrl: () => '', browserArgs: () => [], dark: () => false,
    target: () => ({ url: `rtmps://x/app/${keys[0]}`, shown: 'rtmps://x/app/****', secret: keys[0], more: [{ dest: 'youtube', url: `rtmps://y/live2/${keys[1]}`, shown: 'rtmps://y/live2/****', secret: keys[1] }, { dest: 'kick', url: `rtmps://z/app/${keys[2]}`, shown: 'rtmps://z/app/****', secret: keys[2] }] }),
    sink: () => { throw new Error('not here'); },
    redact: (t: string, secrets: (string | null)[]) => secrets.reduce<string>((x, s) => (s ? x.split(s).join('****') : x), t),
  };
  const s = new Stream({ id: 'm', dest: 'twitch', theme: 'D', lockup: 'L3', genre: null, look: null, mood: null }, a, { mode: 'live', stamp: 's', darkSeconds: 10, log: (l) => said.push(l) });
  expect(s.secrets).toEqual(keys);
  s.log(`failed: ${keys.join(' ')}`);
  for (const k of keys) { expect(s.lines.join('\n')).not.toContain(k); expect(said.join('\n')).not.toContain(k); }
  await s.stop();
});
