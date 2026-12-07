import { describe, expect, test } from 'bun:test';
import { gate, makePinHash, type Env, type Lock, type Store } from './gate';
import { b64u, base32, cbor, derToRaw, totpAt, type KV } from './owner';

const enc = new TextEncoder();
const NOW = Date.parse('2026-12-06T12:00:00Z');
const SITE = 'https://viviv-site.pages.dev';
const ENROLL = 'enrol-code-for-tests-0123456789abcdefghijklmnop';
const SEED = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

function memKV(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async get(k) { return data.get(k) ?? null; },
    async put(k, v) { data.set(k, v); },
    async delete(k) { data.delete(k); },
    async list({ prefix }) { return { keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; },
  };
}
function memStore(): Store {
  const m = new Map<string, Lock>();
  return { async get(id) { return m.get(id) ?? null; }, async put(id, v) { m.set(id, v); }, async del(id) { m.delete(id); } };
}
const sha = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource));

async function setup(extra: Partial<Env> = {}) {
  const kv = memKV();
  const env: Env = {
    PIN_HASH: await makePinHash('1234', 20_000),
    GUEST_PIN_HASH: await makePinHash('9999', 20_000),
    GUEST_EXPIRES: new Date(NOW + 24 * 3600_000).toISOString(),
    OWNER_TOKEN_KEY: 'k'.repeat(40),
    GATE_KV: kv,
    OWNER_TOTP: SEED,
    OWNER_ENROLL_HASH: b64u(await sha(enc.encode(ENROLL))),
    OWNER_ENROLL_EXPIRES: new Date(NOW + 15 * 60_000).toISOString(),
    ...extra,
  };
  const store = memStore();
  let now = NOW;
  const site = () => new Response('<h1>site</h1>', { headers: { 'Content-Type': 'text/html' } });
  const call = (path: string, init: RequestInit & { cookie?: string; origin?: string | null; base?: string } = {}) => {
    const base = init.base ?? SITE;
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set('Cookie', init.cookie);
    if (init.method === 'POST' && init.origin !== null) headers.set('Origin', init.origin ?? base);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return gate(new Request(base + path, { ...init, headers }), env, async () => site(), { now: () => now, sleep: async () => {}, store });
  };
  const post = (path: string, body: unknown, o: { cookie?: string; base?: string; origin?: string | null } = {}) =>
    call(path, { method: 'POST', body: JSON.stringify(body), ...o });
  return { env, kv, call, post, tick: (ms: number) => { now += ms; }, now: () => now };
}
const gateCookie = (r: Response) => /__Host-gate=([^;]*)/.exec(r.headers.getSetCookie().join('\n'))?.[1] ?? '';

// A tiny authenticator: P-256 key, CBOR for the COSE key and attestation object, DER signatures.
function cborEnc(v: unknown): Uint8Array {
  const head = (mt: number, n: number) => n < 24 ? [mt << 5 | n] : n < 256 ? [mt << 5 | 24, n] : [mt << 5 | 25, n >> 8, n & 255];
  if (typeof v === 'number') return new Uint8Array(v >= 0 ? head(0, v) : head(1, -1 - v));
  if (typeof v === 'string') { const b = enc.encode(v); return new Uint8Array([...head(3, b.length), ...b]); }
  if (v instanceof Uint8Array) return new Uint8Array([...head(2, v.length), ...v]);
  if (v instanceof Map) return new Uint8Array([...head(5, v.size), ...[...v].flatMap(([k, x]) => [...cborEnc(k), ...cborEnc(x)])]);
  throw new Error('cborEnc');
}
const rawToDer = (raw: Uint8Array) => {
  const int = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.slice(i); if (v[0]! & 0x80) v = new Uint8Array([0, ...v]); return [0x02, v.length, ...v]; };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
};
async function authenticator(rpId: string, counting = false) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const credId = crypto.getRandomValues(new Uint8Array(16));
  let counter = 0;
  const authData = async (attested: boolean, flags = 0x05) => {
    const c = counting ? ++counter : 0;
    const head = new Uint8Array([...(await sha(enc.encode(rpId))), flags | (attested ? 0x40 : 0), c >>> 24, (c >> 16) & 255, (c >> 8) & 255, c & 255]);
    if (!attested) return head;
    const cose = cborEnc(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Uint8Array.from(atob(jwk.x!.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0))], [-3, Uint8Array.from(atob(jwk.y!.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0))]]));
    return new Uint8Array([...head, ...new Uint8Array(16), 0, credId.length, ...credId, ...cose]);
  };
  const clientData = (type: string, challenge: string, origin: string) => enc.encode(JSON.stringify({ type, challenge, origin }));
  return {
    id: b64u(credId),
    setCounter: (n: number) => { counter = n; },
    async create(challenge: string, origin = SITE, flags = 0x05) {
      const cdj = clientData('webauthn.create', challenge, origin);
      const att = cborEnc(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', await authData(true, flags)]]));
      return { credentialId: b64u(credId), clientDataJSON: b64u(cdj), attestationObject: b64u(att), name: 'test key' };
    },
    async get(challenge: string, origin = SITE, flags = 0x05) {
      const cdj = clientData('webauthn.get', challenge, origin);
      const ad = await authData(false, flags);
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new Uint8Array([...ad, ...(await sha(cdj))])));
      return { credentialId: b64u(credId), clientDataJSON: b64u(cdj), authenticatorData: b64u(ad), signature: b64u(rawToDer(sig)), userHandle: null };
    },
  };
}
const RP = 'viviv-site.pages.dev';

async function enrol(s: Awaited<ReturnType<typeof setup>>, a: Awaited<ReturnType<typeof authenticator>>, o: { cookie?: string } = {}) {
  const opts = await (await s.post('/__gate/passkey/register/options', { name: 'k', enrollCode: o.cookie ? undefined : ENROLL }, o)).json() as { ok: boolean; challenge: string };
  expect(opts.ok).toBe(true);
  return s.post('/__gate/passkey/register', await a.create(opts.challenge), o);
}
async function login(s: Awaited<ReturnType<typeof setup>>, a: Awaited<ReturnType<typeof authenticator>>, origin = SITE) {
  const opts = await (await s.post('/__gate/passkey/login/options', {})).json() as { challenge: string };
  return s.post('/__gate/passkey/login', await a.get(opts.challenge, origin));
}

describe('owner sign-in', () => {
  test('pieces: CBOR, DER, base32, TOTP (RFC 6238 SHA-1 vector)', async () => {
    expect(cbor(new Uint8Array([0xa1, 0x01, 0x22]))[0]).toEqual(new Map([[1, -3]]));
    const raw = crypto.getRandomValues(new Uint8Array(64)); raw[0] = 0x80; raw[32] = 0;
    expect(derToRaw(rawToDer(raw))).toEqual(raw);
    expect(base32('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')).toEqual(enc.encode('12345678901234567890'));
    expect(await totpAt(enc.encode('12345678901234567890'), Math.floor(59 / 30))).toBe('287082');
  });

  test('without OWNER_TOKEN_KEY the owner routes are off and the site stays gated', async () => {
    const s = await setup({ OWNER_TOKEN_KEY: undefined });
    expect((await s.call('/__gate/owner')).status).toBe(503);
    expect((await s.call('/')).status).toBe(401);
  });

  test('the owner page is served without a session, with a strict CSP', async () => {
    const s = await setup();
    const r = await s.call('/__gate/owner');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(await r.text()).toContain('Use passkey');
  });

  test('POSTs need this origin', async () => {
    const s = await setup();
    expect((await s.post('/__gate/passkey/login/options', {}, { origin: null })).status).toBe(403);
    expect((await s.post('/__gate/passkey/login/options', {}, { origin: 'https://evil.example' })).status).toBe(403);
  });

  test('enrol: needs the enrol code (or an owner session); a missing or wrong code counts as a miss', async () => {
    const s = await setup();
    expect((await s.post('/__gate/passkey/register/options', { name: 'k' })).status).toBe(401);
    const bad = await s.post('/__gate/passkey/register/options', { name: 'k', enrollCode: 'x'.repeat(40) });
    expect(bad.status).toBe(401);
    expect(bad.headers.getSetCookie().join()).toContain('__Host-gate-lock=2.');
    const a = await authenticator(RP);
    const r = await enrol(s, a);
    expect(await r.json()).toMatchObject({ ok: true, credentialId: a.id });
    expect(s.kv.data.has(`cred:${RP}:${a.id}`)).toBe(true);
    expect((await s.post('/__gate/passkey/register/options', { name: 'k', enrollCode: ENROLL })).status).toBe(401);   // one use
  });

  test('enrol code stops at its expiry', async () => {
    const s = await setup();
    s.tick(16 * 60_000);
    expect((await s.post('/__gate/passkey/register/options', { name: 'k', enrollCode: ENROLL })).status).toBe(401);
  });

  test('a passkey alone signs in as the owner, opens the site, and the token opens the other sites once', async () => {
    const s = await setup();
    const a = await authenticator(RP);
    await enrol(s, a);
    const r = await login(s, a);
    expect(r.status).toBe(200);
    const body = await r.json() as { ok: boolean; expires: number; ownerToken: string };
    expect(body.ok).toBe(true);
    expect(body.expires).toBe(Math.floor(NOW / 1000) + 12 * 3600);
    const c = gateCookie(r);
    expect(c).toMatch(/^\d+\.o\./);
    expect(await (await s.call('/', { cookie: `__Host-gate=${c}` })).text()).toContain('site');
    const list = await (await s.call('/__gate/passkey/list', { cookie: `__Host-gate=${c}` })).json() as { passkeys: { id: string; lastUsed: number }[] };
    expect(list.passkeys.map((p) => p.id)).toEqual([a.id]);
    // The token on another site: once.
    const other = 'https://ozo-site.pages.dev';
    const x = await s.post('/__gate/owner/exchange', { ownerToken: body.ownerToken }, { base: other });
    expect(x.status).toBe(200);
    expect(gateCookie(x)).toMatch(/^\d+\.o\./);
    expect((await s.post('/__gate/owner/exchange', { ownerToken: body.ownerToken }, { base: other })).status).toBe(401);
    // A cookie from one host does not open another.
    expect((await s.call('/', { base: other, cookie: `__Host-gate=${c}` })).status).toBe(401);
    // The owner session ends after 12 hours; the token after two minutes.
    s.tick(12 * 3600_000 + 1000);
    expect((await s.call('/', { cookie: `__Host-gate=${c}` })).status).toBe(401);
    expect((await s.post('/__gate/owner/exchange', { ownerToken: body.ownerToken }, { base: 'https://ozo-fm.pages.dev' })).status).toBe(401);
  });

  test('login refuses: a used challenge, another origin, a wrong key, no user verification, a counter going back', async () => {
    const s = await setup();
    const a = await authenticator(RP, true);
    await enrol(s, a);
    const opts = await (await s.post('/__gate/passkey/login/options', {})).json() as { challenge: string };
    expect((await s.post('/__gate/passkey/login', await a.get(opts.challenge))).status).toBe(200);
    expect((await s.post('/__gate/passkey/login', await a.get(opts.challenge))).status).toBe(401);     // challenge used
    expect((await login(s, a, 'https://evil.example')).status).toBe(401);
    const o2 = await (await s.post('/__gate/passkey/login/options', {})).json() as { challenge: string };
    expect((await s.post('/__gate/passkey/login', await a.get(o2.challenge, SITE, 0x01))).status).toBe(401); // no UV
    const b = await authenticator(RP);
    const o3 = await (await s.post('/__gate/passkey/login/options', {})).json() as { challenge: string };
    const forged = { ...(await b.get(o3.challenge)), credentialId: a.id };
    expect((await s.post('/__gate/passkey/login', forged)).status).toBe(401);                            // wrong key
    a.setCounter(0);                                                                                      // a clone
    expect((await login(s, a)).status).toBe(401);
    // A challenge that has expired.
    const o4 = await (await s.post('/__gate/passkey/login/options', {})).json() as { challenge: string };
    s.tick(3 * 60_000);
    a.setCounter(100);
    expect((await s.post('/__gate/passkey/login', await a.get(o4.challenge))).status).toBe(401);
  });

  test('synced passkeys (counter always 0) keep working', async () => {
    const s = await setup();
    const a = await authenticator(RP);
    await enrol(s, a);
    expect((await login(s, a)).status).toBe(200);
    expect((await login(s, a)).status).toBe(200);
  });

  test('registration refuses another origin, a wrong rp ID and a missing verification flag', async () => {
    const s = await setup();
    const code = await totpAt(base32(SEED), Math.floor(NOW / 30_000));
    const c = `__Host-gate=${gateCookie(await s.post('/__gate/owner', { totp: code, pin: '1234' }))}`;
    const opt = async () => (await (await s.post('/__gate/passkey/register/options', {}, { cookie: c })).json() as { challenge: string }).challenge;
    const a = await authenticator(RP);
    expect((await s.post('/__gate/passkey/register', await a.create(await opt(), 'https://evil.example'), { cookie: c })).status).toBe(400);
    const w = await authenticator('evil.example');
    expect((await s.post('/__gate/passkey/register', await w.create(await opt()), { cookie: c })).status).toBe(400);
    expect((await s.post('/__gate/passkey/register', await a.create(await opt(), SITE, 0x01), { cookie: c })).status).toBe(400);
    expect([...s.kv.data.keys()].filter((k) => k.startsWith('cred:'))).toEqual([]);   // only once-marks (the wrong origin is refused before its challenge is spent); no credential
  });

  test('TOTP + PIN is the fallback; the PIN alone, the guest code and a replayed code are not', async () => {
    const s = await setup();
    const code = await totpAt(base32(SEED), Math.floor(NOW / 30_000));
    expect((await s.post('/__gate/owner', { totp: code, pin: '0000' })).status).toBe(401);
    expect((await s.post('/__gate/owner', { totp: code, pin: '9999' })).status).toBe(401);   // guest code: never owner
    expect((await s.post('/__gate/owner', { totp: '000000', pin: '1234' })).status).toBe(401);
    const ok = await s.post('/__gate/owner', { totp: code, pin: '1234' });
    expect(ok.status).toBe(200);
    expect(gateCookie(ok)).toMatch(/^\d+\.o\./);
    expect((await s.post('/__gate/owner', { totp: code, pin: '1234' })).status).toBe(401);   // same step again
  });

  test('misses on the owner form share the PIN lockout', async () => {
    const s = await setup();
    for (let i = 0; i < 4; i++) expect((await s.post('/__gate/owner', { totp: '000000', pin: '0000' })).status).toBe(401);
    expect((await s.post('/__gate/owner', { totp: '000000', pin: '0000' })).status).toBe(429);
    const code = await totpAt(base32(SEED), Math.floor(NOW / 30_000));
    expect((await s.post('/__gate/owner', { totp: code, pin: '1234' })).status).toBe(429);
  });

  test('PIN and guest sessions open the site but cannot manage passkeys or enrol without the code', async () => {
    const s = await setup();
    const r = await s.call('/', { method: 'POST', body: 'pin=9999', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    const c = `__Host-gate=${gateCookie(r)}`;
    expect(gateCookie(r)).toMatch(/^\d+\.g\./);
    expect((await s.call('/', { cookie: c })).status).toBe(200);
    expect((await s.call('/__gate/passkey/list', { cookie: c })).status).toBe(401);
    expect((await s.post('/__gate/passkey/remove', { credentialId: 'x' }, { cookie: c })).status).toBe(401);
    expect((await s.post('/__gate/passkey/register/options', { name: 'k' }, { cookie: c })).status).toBe(401);
  });

  test('an owner session can add and remove passkeys without the code', async () => {
    const s = await setup({ OWNER_ENROLL_HASH: undefined });
    const code = await totpAt(base32(SEED), Math.floor(NOW / 30_000));
    const c = `__Host-gate=${gateCookie(await s.post('/__gate/owner', { totp: code, pin: '1234' }))}`;
    const a = await authenticator(RP);
    expect((await enrol(s, a, { cookie: c })).status).toBe(200);
    expect((await s.post('/__gate/passkey/remove', { credentialId: a.id }, { cookie: c })).status).toBe(200);
    expect(s.kv.data.has(`cred:${RP}:${a.id}`)).toBe(false);
  });

  test('apple-app-site-association: behind the gate unless OWNER_AASA_APPS is set', async () => {
    expect((await (await setup()).call('/.well-known/apple-app-site-association')).status).toBe(401);
    const s = await setup({ OWNER_AASA_APPS: 'ABCDE12345.io.example.app' });
    expect(await (await s.call('/.well-known/apple-app-site-association')).json()).toEqual({ webcredentials: { apps: ['ABCDE12345.io.example.app'] } });
  });

  test('RP_ID: a shared parent domain when the host sits under it, else the host', async () => {
    const s = await setup({ RP_ID: 'example.io' });
    const o = await (await s.post('/__gate/passkey/login/options', {}, { base: 'https://fm.ozo.example.io' })).json() as { rpId: string };
    expect(o.rpId).toBe('example.io');
    const p = await (await s.post('/__gate/passkey/login/options', {})).json() as { rpId: string };
    expect(p.rpId).toBe(RP);
  });
});
