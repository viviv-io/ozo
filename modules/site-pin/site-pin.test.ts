import { expect, test } from 'bun:test';
process.env.OZO_GATE_DB = '';   // these tests are about the secrets path; instant mode has its own file
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENROLL_SERVICE, ENVS, GUEST_SERVICE, OWNER_KEY_SERVICE, PROJECTS, SERVICE, TOTP_SERVICE, enroll, guest, ownerKey, totp, newPin, push, readPin, reset, savePin, type Exec } from './index';
import { makeRoutes } from './routes';
import { parseHash, derive, safeEqual } from '../ozo-fm/gate/gate';
import type { Ctx } from '../../server/http';

/** A fake Keychain and wrangler: records every argv and stdin, so the tests can see the PIN never rides in argv. */
function fake(opts: { failProject?: string } = {}) {
  const keychain = new Map<string, string>();
  const calls: { cmd: string[]; stdin?: string }[] = [];
  const pushed = new Map<string, string>();
  const secrets = new Map<string, string>();   // "<name>:<project>/<env>" → value
  const run: Exec = async (cmd, o = {}) => {
    calls.push({ cmd, stdin: o.stdin });
    if (cmd[0] === 'security' && cmd[1] === '-i') {
      const m = /add-generic-password -U -s (\S+) -a \S+ -l "[^"]*" -w (\S+)/.exec(o.stdin ?? '');
      if (m) keychain.set(m[1]!, m[2]!);
      return { code: 0, out: '', err: '' };
    }
    if (cmd[0] === 'security' && cmd[1] === 'find-generic-password') {
      const v = keychain.get(cmd[cmd.indexOf('-s') + 1]!);
      return v ? { code: 0, out: v + '\n', err: '' } : { code: 44, out: '', err: 'not found' };
    }
    if (cmd.some((c) => c.startsWith('wrangler'))) {
      const project = cmd[cmd.indexOf('--project-name') + 1]!, env = cmd[cmd.indexOf('--env') + 1]!;
      if (project === opts.failProject) return { code: 1, out: '', err: `✘ [ERROR] Project "${project}" does not exist.` };
      pushed.set(`${project}/${env}`, o.stdin ?? '');
      secrets.set(`${cmd[cmd.indexOf('put') + 1]}:${project}/${env}`, o.stdin ?? '');
      return { code: 0, out: '✨ Success! Uploaded secret PIN_HASH', err: '' };
    }
    return { code: 127, out: '', err: 'unexpected' };
  };
  return { run, keychain, calls, pushed, secrets };
}
const statePath = () => join(mkdtempSync(join(tmpdir(), 'site-pin-')), 'state.json');

test('new PINs: four digits from the CSPRNG, every digit equally likely (rejection sampling)', () => {
  for (let i = 0; i < 200; i++) expect(newPin()).toMatch(/^\d{4}$/);
  const seq = [65_000, 60_000, 12_345];                // the first two are rejected (they'd bias low numbers)
  expect(newPin((a) => { a[0] = seq.shift()!; return a; })).toBe('2345');
  expect(newPin((a) => { a[0] = 7; return a; })).toBe('0007');
});

test('the PIN goes into the Keychain through stdin, never argv, and is read back', async () => {
  const f = fake();
  await savePin('0420', f.run);
  expect(f.keychain.get(SERVICE)).toBe('0420');
  expect(await readPin(f.run)).toBe('0420');
  for (const c of f.calls) expect(c.cmd.join(' ')).not.toContain('0420');
  expect(savePin('12345', f.run)).rejects.toThrow();
});

test('reset: new PIN in the Keychain (old one kept), its hash to every project and environment by stdin', async () => {
  const f = fake();
  await savePin('1111', f.run);
  const path = statePath();
  const s = await reset(f.run, path);
  const pin = f.keychain.get(SERVICE)!;
  expect(pin).toMatch(/^\d{4}$/);
  expect(f.keychain.get(`${SERVICE}-previous`)).toBe('1111');
  expect([...f.pushed.keys()].sort()).toEqual(PROJECTS.flatMap((p) => ENVS.map((e) => `${p}/${e}`)).sort());
  const hashes = new Set(f.pushed.values());
  expect(hashes.size).toBe(1);                          // one hash for all three sites
  const h = parseHash([...hashes][0])!;
  expect(h.iter).toBe(100_000);
  expect(safeEqual(await derive(pin, h.salt, h.iter), h.hash)).toBe(true);
  // Neither the PIN nor the hash in any argv, in the result or in the state file.
  const file = readFileSync(path, 'utf8');
  for (const secret of [pin, [...hashes][0]!]) {
    for (const c of f.calls) expect(c.cmd.join(' ')).not.toContain(secret);
    expect(file).not.toContain(secret);
    expect(JSON.stringify(s)).not.toContain(secret);
  }
  expect(s.pushes.every((p) => p.ok)).toBe(true);
  expect(s.action).toBe('reset');
}, 20_000);

test('a failed push is reported per project, and push sends the current PIN again', async () => {
  const f = fake({ failProject: 'viviv-site' });
  const path = statePath();
  const s = await reset(f.run, path);
  const bad = s.pushes.filter((p) => !p.ok);
  expect(bad.map((p) => `${p.project}/${p.env}`).sort()).toEqual(['viviv-site/preview', 'viviv-site/production']);
  expect(bad[0]!.note).toContain('does not exist');
  const pin = f.keychain.get(SERVICE);
  const fixed: Exec = async (cmd, o) => (cmd.some((c) => c.startsWith('wrangler')) ? { code: 0, out: '✨ Success!', err: '' } : f.run(cmd, o));
  const again = await push(fixed, path, ['viviv-site']);
  expect(f.keychain.get(SERVICE)).toBe(pin);           // push never changes the PIN
  expect(again.pushes.length).toBe(PROJECTS.length * ENVS.length);   // merged with the earlier results
  expect(again.pushes.every((p) => p.ok)).toBe(true);
}, 20_000);

test('guest: the code to its own Keychain item, GUEST_PIN_HASH and GUEST_EXPIRES (now + hours) to every project by stdin', async () => {
  const f = fake();
  const pushedBy = new Map<string, string>();
  const run: Exec = async (cmd, o) => { if (cmd.some((c) => c.startsWith('wrangler'))) pushedBy.set(`${cmd[cmd.indexOf('put') + 1]}/${cmd[cmd.indexOf('--project-name') + 1]}/${cmd[cmd.indexOf('--env') + 1]}`, o?.stdin ?? ''); return f.run(cmd, o); };
  const path = statePath();
  const t = new Date('2026-12-06T12:00:00Z');
  const s = await guest('5150', 24, run, path, PROJECTS, () => t);
  expect(f.keychain.get(GUEST_SERVICE)).toBe('5150');
  expect(f.keychain.has(SERVICE)).toBe(false);                    // the main PIN is untouched
  expect(s.guestExpires).toBe('2026-12-07T12:00:00.000Z');
  for (const p of PROJECTS) for (const e of ENVS) {
    expect(pushedBy.get(`GUEST_EXPIRES/${p}/${e}`)).toBe('2026-12-07T12:00:00.000Z');
    const h = parseHash(pushedBy.get(`GUEST_PIN_HASH/${p}/${e}`))!;
    expect(safeEqual(await derive('5150', h.salt, h.iter), h.hash)).toBe(true);
  }
  for (const c of f.calls) expect(c.cmd.join(' ')).not.toContain('5150');
  expect(readFileSync(path, 'utf8')).not.toContain('5150');
  expect(guest('12', 24, run, path)).rejects.toThrow();
  expect(guest('1234', 0, run, path)).rejects.toThrow();
}, 20_000);

// ---------- the routes ----------
const api = {
  overview: async () => ({ hasPin: true, length: 4, service: SERVICE, projects: PROJECTS, state: { at: null, action: null, pushes: [] }, guest: { has: false, expires: null } }),
  readPin: async (_run?: unknown, service?: string) => (service === GUEST_SERVICE ? '1357' : '2468'),
  reset: async () => ({ at: 'now', action: 'reset' as const, pushes: [] }),
  push: async () => ({ at: 'now', action: 'push' as const, pushes: [] }),
};
const guestCalls: { code: string; hours: number }[] = [];
const fullApi = {
  ...api,
  guest: async (code: string, hours: number) => { guestCalls.push({ code, hours }); if (!/^\d{4}$/.test(code)) throw new Error('a guest code is four digits'); return { at: 'now', action: 'guest' as const, pushes: [], guestExpires: '2026-12-08T00:00:00.000Z' }; },
  endGuest: async () => ({ at: 'now', action: 'guest' as const, pushes: [], guestExpires: '2026-12-07T00:00:00.000Z' }),
};
const routes = makeRoutes(fullApi, async () => ({ 'ozo-site': [{ environment: 'production', created: '2999-01-01T00:00:00Z', stage: 'deploy', status: 'success' }] }));
const ctx = (path: string, o: { method?: string; host?: string; ip?: string; headers?: Record<string, string> } = {}): Ctx => {
  const url = new URL(`http://${o.host ?? '127.0.0.1:47137'}${path}`);
  const req = new Request(url, { method: o.method ?? 'GET', headers: o.headers });
  return { req, url, p: url.pathname, q: url.searchParams, m: req.method, ip: 'ip' in o ? o.ip : '127.0.0.1' };
};
const POST = { method: 'POST', headers: { 'X-Site-Pin': '1' } };

test('routes: the overview never holds the PIN; Reveal does', async () => {
  const o = await routes(ctx('/api/site-pin'));
  expect(o!.status).toBe(200);
  expect(await o!.text()).not.toContain('2468');
  const r = await routes(ctx('/api/site-pin/reveal', POST));
  expect(await r!.json()).toEqual({ pin: '2468' });
  expect(r!.headers.get('Cache-Control')).toBe('no-store');
  expect((await routes(ctx('/api/site-pin/reset', POST)))!.status).toBe(200);
  expect(await routes(ctx('/api/other'))).toBeNull();
});

test('routes refuse anything not from this Mac: peer address, Host, Origin', async () => {
  for (const c of [
    ctx('/api/site-pin/reveal', { ...POST, ip: '192.168.1.20' }),
    ctx('/api/site-pin/reveal', { ...POST, ip: '10.0.0.2' }),
    ctx('/api/site-pin/reveal', { ...POST, ip: undefined as unknown as string }),
    ctx('/api/site-pin/reveal', { ...POST, host: 'evil.example' }),
    ctx('/api/site-pin/reveal', { ...POST, host: '192.168.1.5:47137' }),
    ctx('/api/site-pin/reveal', { method: 'POST', headers: { 'X-Site-Pin': '1', Origin: 'https://evil.example' } }),
    ctx('/api/site-pin', { ip: '203.0.113.4' }),
  ]) {
    const r = await routes(c);
    expect(r!.status).toBe(403);
    expect(await r!.text()).not.toContain('2468');
  }
  expect((await routes(ctx('/api/site-pin/reveal', { ...POST, ip: '::1' })))!.status).toBe(200);
  expect((await routes(ctx('/api/site-pin/reveal', { ...POST, ip: '::ffff:127.0.0.1' })))!.status).toBe(200);
});

test('routes: Reveal and Reset only by POST with the X-Site-Pin header (no cross-site form or GET can fire them)', async () => {
  expect((await routes(ctx('/api/site-pin/reveal')))!.status).toBe(405);
  expect((await routes(ctx('/api/site-pin/reset', { method: 'POST' })))!.status).toBe(403);
  expect((await routes(ctx('/api/site-pin/reset', { method: 'POST', headers: { 'Content-Type': 'text/plain' } })))!.status).toBe(403);
  expect((await routes(ctx('/api/site-pin', POST)))!.status).toBe(405);
});

test('owner sign-in secrets: made here, Keychain via stdin, pushed via stdin, never in argv; the owner key is reused', async () => {
  const f = fake();
  const path = statePath();
  await ownerKey(f.run, path);
  const key = f.keychain.get(OWNER_KEY_SERVICE)!;
  expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  for (const p of PROJECTS) for (const e of ENVS) expect(f.secrets.get(`OWNER_TOKEN_KEY:${p}/${e}`)).toBe(key);
  await ownerKey(f.run, path);
  expect(f.keychain.get(OWNER_KEY_SERVICE)).toBe(key);                    // made once, shared by every site
  const now = new Date('2026-12-06T12:00:00Z');
  const s = await enroll(15, f.run, path, PROJECTS, () => now);
  const code = f.keychain.get(ENROLL_SERVICE)!;
  expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))).toString('base64url');
  expect(f.secrets.get('OWNER_ENROLL_HASH:viviv-site/production')).toBe(hash);
  expect(f.secrets.get('OWNER_ENROLL_EXPIRES:ozo-fm/preview')).toBe('2026-12-06T12:15:00.000Z');
  expect(s.enrollExpires).toBe('2026-12-06T12:15:00.000Z');
  await totp(f.run, path);
  const seed = f.keychain.get(TOTP_SERVICE)!;
  expect(seed).toMatch(/^[A-Z2-7]{32}$/);
  expect(f.secrets.get('OWNER_TOTP:ozo-site/production')).toBe(seed);
  for (const c of f.calls) for (const v of [key, code, hash, seed]) expect(c.cmd.join(' ')).not.toContain(v);
  expect(JSON.stringify(JSON.parse(readFileSync(path, 'utf8')))).not.toContain(code);
});

test('join: a new site gets the shared secrets unchanged, and the open guest code with its same end time', async () => {
  const { joinSite, readState: rs } = await import('./index');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: pj } = await import('node:path');
  const path = pj(mkdtempSync(pj(tmpdir(), 'pin-join-')), 'state.json');
  const store = new Map<string, string>([[SERVICE, '1234'], [OWNER_KEY_SERVICE, 'k'.repeat(43)], [TOTP_SERVICE, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'], [GUEST_SERVICE, '5150']]);
  const secrets = new Map<string, string>();
  const run: Exec = async (cmd, o = {}) => {
    if (cmd[0] === 'security') { const v = store.get(cmd[cmd.indexOf('-s') + 1]!); return v ? { code: 0, out: v + '\n', err: '' } : { code: 44, out: '', err: '' }; }
    secrets.set(`${cmd[5]}:${cmd[7]}/${cmd[9]}`, o.stdin ?? ''); return { code: 0, out: 'Success', err: '' };
  };
  const { writeFileSync } = await import('node:fs');
  writeFileSync(path, JSON.stringify({ at: null, action: 'guest', pushes: [], guestExpires: '2026-12-07T10:38:00.000Z' }));
  const s = await joinSite(['ozo-studio'], run, path, () => new Date('2026-12-06T12:00:00Z'));
  expect(s.pushes.every((p) => p.ok && p.project === 'ozo-studio')).toBe(true);
  for (const e of ENVS) {
    const h = parseHash(secrets.get(`PIN_HASH:ozo-studio/${e}`))!;
    expect(safeEqual(await derive('1234', h.salt, h.iter), h.hash)).toBe(true);
    expect(secrets.get(`OWNER_TOKEN_KEY:ozo-studio/${e}`)).toBe('k'.repeat(43));
    expect(secrets.get(`OWNER_TOTP:ozo-studio/${e}`)).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
    const g = parseHash(secrets.get(`GUEST_PIN_HASH:ozo-studio/${e}`))!;
    expect(safeEqual(await derive('5150', g.salt, g.iter), g.hash)).toBe(true);
    expect(secrets.get(`GUEST_EXPIRES:ozo-studio/${e}`)).toBe('2026-12-07T10:38:00.000Z');
  }
  expect(rs(path).guestExpires).toBe('2026-12-07T10:38:00.000Z');
  // A closed guest window is not copied.
  secrets.clear();
  await joinSite(['ozo-studio'], run, path, () => new Date('2026-12-08T00:00:00Z'));
  expect(secrets.has('GUEST_PIN_HASH:ozo-studio/preview')).toBe(false);
});

test('routes: Reveal Guest returns the guest code from its own Keychain item, only through the same guard', async () => {
  const r = await routes(ctx('/api/site-pin/reveal-guest', POST));
  expect(await r!.json()).toEqual({ pin: '1357' });
  expect((await routes(ctx('/api/site-pin/reveal-guest')))!.status).toBe(405);
  expect((await routes(ctx('/api/site-pin/reveal-guest', { ...POST, ip: '10.0.0.2' })))!.status).toBe(403);
  expect((await routes(ctx('/api/site-pin/reveal-guest', { method: 'POST' })))!.status).toBe(403);
});

test('overview: a guest code counts only while its window is open, and the overview never holds a code', async () => {
  const { overview } = await import('./index');
  const f = fake();
  const run: Exec = async (cmd, o) => f.run(cmd, o);
  const path = join(mkdtempSync(join(tmpdir(), 'pin-')), 'state.json');
  const { writeFileSync } = await import('node:fs');
  f.keychain.set(GUEST_SERVICE, '5150');
  writeFileSync(path, JSON.stringify({ at: null, action: 'guest', pushes: [], guestExpires: new Date(Date.now() + 3600_000).toISOString() }));
  const open = await overview(run, path);
  expect(open.guest.has).toBe(true);
  expect(JSON.stringify(open)).not.toContain('5150');
  writeFileSync(path, JSON.stringify({ at: null, action: 'guest', pushes: [], guestExpires: new Date(Date.now() - 1000).toISOString() }));
  expect((await overview(run, path)).guest).toEqual({ has: false, expires: null });
});

const post = (path: string, body: unknown, o: { ip?: string; headers?: Record<string, string>; host?: string } = {}) => {
  const url = new URL(`http://${o.host ?? '127.0.0.1:47137'}${path}`);
  const req = new Request(url, { method: 'POST', headers: { 'X-Site-Pin': '1', ...(o.headers ?? {}) }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { req, url, p: url.pathname, q: url.searchParams, m: 'POST', ip: 'ip' in o ? o.ip : '127.0.0.1' } as Ctx;
};

test('routes: Set Guest Code takes the code in the body only, behind the same guard, and never echoes it', async () => {
  guestCalls.length = 0;
  const r = await routes(post('/api/site-pin/guest', { code: '4242', hours: 4 }));
  expect(r!.status).toBe(200);
  expect(await r!.text()).not.toContain('4242');
  expect(guestCalls).toEqual([{ code: '4242', hours: 4 }]);
  // not from a URL: a query string carries nothing
  guestCalls.length = 0;
  const q = await routes(post('/api/site-pin/guest?code=4242&hours=4', {}));
  expect(q!.status).toBe(500);
  expect(guestCalls[0]!.code).toBe('');
  // the guard
  expect((await routes(post('/api/site-pin/guest', { code: '4242', hours: 4 }, { ip: '10.0.0.2' })))!.status).toBe(403);
  expect((await routes(post('/api/site-pin/guest', { code: '4242', hours: 4 }, { host: 'evil.example' })))!.status).toBe(403);
  expect((await routes(post('/api/site-pin/guest', { code: '4242', hours: 4 }, { headers: { 'X-Site-Pin': '' } })))!.status).toBe(403);
  expect((await routes(ctx('/api/site-pin/guest')))!.status).toBe(405);
  // junk and too large
  expect((await routes(post('/api/site-pin/guest', 'not json')))!.status).toBe(400);
  expect((await routes(post('/api/site-pin/guest', 'x'.repeat(500))))!.status).toBe(413);
  // a bad code's error never contains the code
  const bad = await routes(post('/api/site-pin/guest', { code: '12', hours: 4 }));
  expect(bad!.status).toBe(500);
  expect(await bad!.text()).not.toContain('"12"');
});

test('routes: End Now goes through the same guard', async () => {
  expect((await routes(post('/api/site-pin/guest-end', {})))!.status).toBe(200);
  expect((await routes(post('/api/site-pin/guest-end', {}, { ip: '10.0.0.2' })))!.status).toBe(403);
  expect((await routes(post('/api/site-pin/guest-end', {}, { headers: { 'X-Site-Pin': '' } })))!.status).toBe(403);
});

test('routes: status reads deployments, is GET only, and is loopback only', async () => {
  const r = await routes(ctx('/api/site-pin/status'));
  expect(r!.status).toBe(200);
  const j = await r!.json() as { sites: { project: string; env: string }[] };
  expect(j.sites).toHaveLength(PROJECTS.length * 2);
  expect((await routes(post('/api/site-pin/status', {})))!.status).toBe(405);
  expect((await routes(ctx('/api/site-pin/status', { ip: '10.0.0.2' })))!.status).toBe(403);
});

test('endGuest: GUEST_EXPIRES moves to a minute ago on every project, the Keychain code goes, and no code is in argv or the state', async () => {
  const { endGuest } = await import('./index');
  const f = fake();
  f.keychain.set(GUEST_SERVICE, '5150');
  const pushedBy = new Map<string, string>();
  const run: Exec = async (cmd, o) => { if (cmd.includes('delete-generic-password')) { f.keychain.delete(cmd[cmd.indexOf('-s') + 1]!); return { code: 0, out: '', err: '' }; } if (cmd.some((c) => c.startsWith('wrangler'))) pushedBy.set(`${cmd[cmd.indexOf('put') + 1]}/${cmd[cmd.indexOf('--project-name') + 1]}/${cmd[cmd.indexOf('--env') + 1]}`, o?.stdin ?? ''); return f.run(cmd, o); };
  const path = join(mkdtempSync(join(tmpdir(), 'pin-')), 'state.json');
  const t = new Date('2026-12-07T12:00:00Z');
  const s = await endGuest(run, path, PROJECTS, () => t);
  expect(s.guestExpires).toBe('2026-12-07T11:59:00.000Z');
  expect(f.keychain.has(GUEST_SERVICE)).toBe(false);
  for (const p of PROJECTS) for (const e of ENVS) expect(pushedBy.get(`GUEST_EXPIRES/${p}/${e}`)).toBe('2026-12-07T11:59:00.000Z');
  expect(readFileSync(path, 'utf8')).not.toContain('5150');
});

test('routes: instant status asks each site for its fingerprint, records the time to live once, and names a failed write', async () => {
  const { guest: realGuest } = await import('./index');
  void realGuest;
  const ins = { fp: 'abc123', at: '2026-12-07T12:00:00.000Z', liveAt: {} as Record<string, string> };
  const base = { hasPin: true, length: 4, service: 's', projects: PROJECTS, guest: { has: true, expires: null } };
  const mk = (state: object) => makeRoutes({ ...fullApi, overview: async () => ({ ...base, state }) as never },
    async () => null,
    async (want) => PROJECTS.flatMap((project) => ['production', 'preview'].map((env) => ({ project, env, host: 'h', seen: project === 'ozo-fm' ? want : null, ok: project === 'ozo-fm', ...(project === 'ozo-fm' ? {} : { note: 'asked; not showing the new code yet' }) }))),
    (keys) => { for (const k of keys) ins.liveAt[k] = '2026-12-07T12:00:04.000Z'; return { at: null, action: null, pushes: [], instant: ins } as never; });
  const r = await mk({ at: ins.at, action: 'guest', pushes: [], instant: ins })(ctx('/api/site-pin/status'));
  const j = await r!.json() as { mode: string; sites: { project: string; env: string; state: string; seconds?: number }[] };
  expect(j.mode).toBe('instant');
  expect(j.sites.find((s) => s.project === 'ozo-fm' && s.env === 'production')).toMatchObject({ state: 'live', seconds: 4 });
  expect(j.sites.find((s) => s.project === 'ozo-site')!.state).toBe('waiting');
  const f = await (await mk({ at: ins.at, action: 'guest', pushes: [{ project: 'all', env: 'all', ok: false, at: ins.at, secret: 'GATE_DB', note: 'no such database ozo-gate' }] })(ctx('/api/site-pin/status')))!.json() as { sites: { state: string; note: string }[] };
  expect(f.sites.every((s) => s.state === 'failed' && s.note.includes('no such database'))).toBe(true);
});
