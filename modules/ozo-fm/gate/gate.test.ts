// The PIN gate: refuses without a cookie, lets the right PIN in, turns wrong ones away, pauses after too many, ends
// every session when the PIN is reset, compares in constant time, and never echoes the PIN or its hash.
import { describe, expect, test } from 'bun:test';
import { guestProbe, type GateDb } from './gate';
import { COOKIE, LOCK_COOKIE, LOCK_MS, MAX_FAILS, MAX_LOCK_MS, delayFor, gate, lockFor, makePinHash, parseHash, safeEqual, type Lock, type Store } from './gate';

const PIN = '4071';
const HOST = 'https://site.example';
const SITE = 'the site itself';
const next = () => Promise.resolve(new Response(SITE, { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } }));
const memStore = (): Store & { map: Map<string, Lock> } => {
  const map = new Map<string, Lock>();
  return { map, get: async (k) => map.get(k) ?? null, put: async (k, v) => { map.set(k, v); }, del: async (k) => { map.delete(k); } };
};
const noSleep = async () => {};
const post = (pin: string, extra: Record<string, string> = {}, path = '/') => new Request(HOST + path, {
  method: 'POST', body: new URLSearchParams({ pin }).toString(),
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '203.0.113.9', ...extra },
});
const get = (cookie?: string, path = '/') => new Request(HOST + path, { headers: cookie ? { Cookie: cookie } : {} });
const setCookies = (r: Response) => r.headers.getSetCookie();
const sessionFrom = (r: Response) => setCookies(r).find((c) => c.startsWith(`${COOKIE}=`))!.split(';')[0]!;
const lockFrom = (r: Response) => setCookies(r).find((c) => c.startsWith(`${LOCK_COOKIE}=`))?.split(';')[0];

const HASH = await makePinHash(PIN);
const env = { PIN_HASH: HASH };

describe('without a cookie', () => {
  test('every path gets the PIN page and never the site', async () => {
    let called = 0;
    for (const p of ['/', '/assets/index.js', '/robots.txt', '/og.png', '/missing']) {
      const r = await gate(get(undefined, p), env, () => { called++; return next(); });
      expect(r.status).toBe(401);
      const body = await r.text();
      expect(body).toContain('<form method="post">');
      expect(body.match(/class="d"/g)?.length).toBe(4);
      expect(body).toContain('inputmode="numeric"');
      expect(body).toContain('autocomplete="off"');
      expect(body).not.toContain('one-time-code');
      expect(body).not.toContain(SITE);
      expect(r.headers.get('X-Robots-Tag')).toContain('noindex');
      expect(r.headers.get('Cache-Control')).toBe('no-store');
      expect(r.headers.get('Content-Security-Policy')).toContain("form-action 'self'");
      expect(r.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
      expect(r.headers.get('Content-Security-Policy')).toMatch(/script-src 'sha256-[A-Za-z0-9+/]+=*'/);
    }
    expect(called).toBe(5);   // only to read the site's CSP for that path; its body is never sent
  });

  test("the PIN page runs under the site's CSP, plus the gate script, form-action 'self' and connect-src 'self'", async () => {
    const siteCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; form-action 'none'; frame-ancestors 'none'";
    const r = await gate(get(), env, () => Promise.resolve(new Response('secret body', { headers: { 'Content-Security-Policy': siteCsp } })));
    const csp = r.headers.get('Content-Security-Policy')!;
    expect(csp).toMatch(/script-src 'self' 'sha256-[A-Za-z0-9+/]+=*'/);
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(r.headers.get('X-Gate')).toBe('pin');
    expect(await r.text()).not.toContain('secret body');
    // A POST (no JavaScript) never touches the site.
    let called = false;
    await gate(post('0000'), env, () => { called = true; return next(); }, { store: memStore(), sleep: noSleep });
    expect(called).toBe(false);
  });

  test('the script sends the PIN by fetch and writes the site into this document, starting no audio', async () => {
    const body = await (await gate(get(), env, next)).text();
    expect(body).toContain('document.write(html)');
    expect(body).toContain('__gateUnlocked');
    expect(body).not.toMatch(/AudioContext|__gateAudio|\.play\(/);
  });

  test('no PIN_HASH (or a malformed one) locks the site: fails closed', async () => {
    for (const bad of [undefined, '', '1234', 'pbkdf2-sha256$5$abc$def', HASH.replace('100000', '10000'), `sha1$${HASH}`]) {
      let called = false;
      const r = await gate(get(), { PIN_HASH: bad }, () => { called = true; return next(); });
      expect(r.status).toBe(503);
      expect(await r.text()).not.toContain('<form');
      expect(called).toBe(false);
    }
  });

  test('ping gate open (GATE_OPEN or D1) serves the site at once without a PIN; /__gate/ping-status reports it', async () => {
    let called = 0;
    const open = await gate(get(), { ...env, GATE_OPEN: '1' }, () => { called++; return next(); });
    expect(open.status).toBe(200);
    expect(await open.text()).toBe(SITE);
    expect(open.headers.get('X-Gate')).toBe('open');
    expect(called).toBe(1);
    const closed = await gate(get(), { ...env, GATE_OPEN: '0' }, next);
    expect(closed.status).toBe(401);
    expect(closed.headers.get('X-Gate')).toBe('pin');
    const dbOpen: GateDb = { prepare: () => ({ first: async <T,>() => ({ open: 1 }) as T }) };
    const viaDb = await gate(get(), { ...env, GATE_DB: dbOpen }, next);
    expect(viaDb.headers.get('X-Gate')).toBe('open');
    expect(await (await gate(get(undefined, '/__gate/ping-status'), { ...env, GATE_OPEN: '1' }, next)).json()).toEqual({ open: true });
    expect(await (await gate(get(undefined, '/__gate/ping-status'), env, next)).json()).toEqual({ open: false });
  });

  test('a page with nothing white: the field is dark', async () => {
    const body = await (await gate(get(), env, next)).text();
    expect(body).toContain('background:#05050a');
    expect(body).toContain('color-scheme" content="dark"');
    expect(body).not.toMatch(/background:\s*(#fff\b|#ffffff|white)/i);
  });
});

describe('the PIN', () => {
  test('the right PIN sets a signed HttpOnly, Secure, SameSite=Lax cookie and the cookie lets the site through', async () => {
    const r = await gate(post(PIN, {}, '/fm?x=1'), env, next, { store: memStore(), sleep: noSleep });
    expect(r.status).toBe(303);
    expect(r.headers.get('Location')).toBe('/fm?x=1');
    const c = setCookies(r).find((x) => x.startsWith(`${COOKIE}=`))!;
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) expect(c).toContain(flag);
    const ok = await gate(get(sessionFrom(r)), env, next);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe(SITE);
    expect(ok.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(ok.headers.get('X-Robots-Tag')).toContain('noindex');
  });

  test('the four boxes, and spaces in a typed PIN, give the same PIN', async () => {
    const boxes = new Request(HOST, { method: 'POST', body: 'd1=4&d2=0&d3=7&d4=1', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    expect((await gate(boxes, env, next, { store: memStore(), sleep: noSleep })).status).toBe(303);
    const r = await gate(post('40 71'), env, next, { store: memStore(), sleep: noSleep });
    expect(r.status).toBe(303);
  });

  test('a wrong PIN is refused, sets no session and counts a miss', async () => {
    const store = memStore();
    const r = await gate(post('0000'), env, next, { store, sleep: noSleep });
    expect(r.status).toBe(401);
    expect(setCookies(r).some((c) => c.startsWith(`${COOKIE}=`))).toBe(false);
    expect(await r.text()).toContain(`${MAX_FAILS - 1} tries left`);
    expect([...store.map.values()][0]).toEqual({ fails: 1, until: 0, locks: 0 });
  });

  test('missing, empty, oversized or non-form bodies are refused', async () => {
    const opts = { store: memStore(), sleep: noSleep };
    expect((await gate(post(''), env, next, opts)).status).toBe(401);
    expect((await gate(post(PIN + '0'.repeat(3000)), env, next, opts)).status).toBe(401);
    const json = new Request(HOST, { method: 'POST', body: JSON.stringify({ pin: PIN }), headers: { 'Content-Type': 'application/json' } });
    expect((await gate(json, env, next, { store: memStore(), sleep: noSleep })).status).toBe(401);
  });

  test('forged, expired and other-host cookies are refused', async () => {
    const r = await gate(post(PIN), env, next, { store: memStore(), sleep: noSleep });
    const good = sessionFrom(r);
    const [name, value] = good.split('=') as [string, string];
    const [exp, sig] = value.split('.') as [string, string];
    const flipped = `${name}=${exp}.${(sig[0] === 'A' ? 'B' : 'A') + sig.slice(1)}`;
    const later = `${name}=${Number(exp) + 999}.${sig}`;
    for (const c of [flipped, later, `${name}=`, `${name}=1.2`, `${name}=${exp}`]) expect((await gate(get(c), env, next)).status).toBe(401);
    expect((await gate(get(good), env, next, { now: () => (Number(exp) + 1) * 1000 })).status).toBe(401);
    const other = new Request('https://other.example/', { headers: { Cookie: good } });
    expect((await gate(other, env, next)).status).toBe(401);
  });
});

describe('lockout', () => {
  test(`after ${MAX_FAILS} misses the address is paused, even for the right PIN, even with its cookies dropped`, async () => {
    const store = memStore();
    let t = 1_000_000;
    const opts = { store, sleep: noSleep, now: () => t };
    for (let i = 1; i < MAX_FAILS; i++) expect((await gate(post('1111'), env, next, opts)).status).toBe(401);
    const last = await gate(post('1111'), env, next, opts);
    expect(last.status).toBe(429);
    expect(Number(last.headers.get('Retry-After'))).toBe(LOCK_MS / 1000);
    const right = await gate(post(PIN), env, next, opts);
    expect(right.status).toBe(429);
    expect(setCookies(right).some((c) => c.startsWith(`${COOKIE}=`))).toBe(false);
    // The next pause is twice as long, and so on up to a day.
    t += LOCK_MS + 1;
    for (let i = 1; i < MAX_FAILS; i++) expect((await gate(post('1111'), env, next, opts)).status).toBe(401);
    expect(Number((await gate(post('1111'), env, next, opts)).headers.get('Retry-After'))).toBe((2 * LOCK_MS) / 1000);
    expect([lockFor(1), lockFor(2), lockFor(3), lockFor(20)]).toEqual([LOCK_MS, 2 * LOCK_MS, 4 * LOCK_MS, MAX_LOCK_MS]);
    t += 2 * LOCK_MS + 1;
    expect((await gate(post(PIN), env, next, opts)).status).toBe(303);
    expect(store.map.size).toBe(0);
  });

  test('the signed lock cookie pauses a browser even where the edge cache keeps nothing', async () => {
    const forgetful: Store = { get: async () => null, put: async () => {}, del: async () => {} };
    const opts = { store: forgetful, sleep: noSleep, now: () => 5_000_000 };
    let lock: string | undefined;
    for (let i = 0; i < MAX_FAILS; i++) lock = lockFrom(await gate(post('2222', lock ? { Cookie: lock } : {}), env, next, opts));
    expect((await gate(post(PIN, { Cookie: lock! }), env, next, opts)).status).toBe(429);
    // A tampered lock cookie counts for nothing (the edge store still would, where it works).
    const [n, v] = lock!.split('=') as [string, string];
    expect((await gate(post(PIN, { Cookie: `${n}=0.0.0.${v.split('.')[3]}` }), env, next, opts)).status).toBe(303);
  });

  test('every attempt waits, and the wait grows with each miss', async () => {
    const waits: number[] = [];
    const opts = { store: memStore(), sleep: async (ms: number) => { waits.push(ms); } };
    for (let i = 0; i < 4; i++) await gate(post('3333'), env, next, opts);
    expect(waits).toEqual([1000, 2000, 4000, 8000]);
    expect(delayFor(10)).toBe(8000);
  });
});

describe('reset', () => {
  test('a new PIN_HASH (even for the same PIN) ends every session', async () => {
    const r = await gate(post(PIN), env, next, { store: memStore(), sleep: noSleep });
    const c = sessionFrom(r);
    expect((await gate(get(c), env, next)).status).toBe(200);
    const reset = { PIN_HASH: await makePinHash(PIN) };
    expect(reset.PIN_HASH).not.toBe(HASH);
    expect((await gate(get(c), reset, next)).status).toBe(401);
    expect((await gate(post(PIN), reset, next, { store: memStore(), sleep: noSleep })).status).toBe(303);
  });

  test('the hash format: PBKDF2-SHA256, 100000 rounds, 16-byte salt, 32-byte digest', async () => {
    expect(HASH).toMatch(/^pbkdf2-sha256\$100000\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    const p = parseHash(HASH)!;
    expect([p.iter, p.salt.length, p.hash.length]).toEqual([100000, 16, 32]);
    expect(parseHash(HASH.replace('$100000$', '$200000$'))).toBeNull();
    expect(parseHash(HASH.replace('$100000$', '$10000$'))).toBeNull();
    expect(parseHash(HASH + '\n')).not.toBeNull();
  });
});

test('constant-time compare: reads every byte of both, wherever they differ', () => {
  const spy = (bytes: number[]) => {
    const seen = new Set<number>();
    const p = new Proxy(bytes, { get: (t, k) => { if (typeof k === 'string' && /^\d+$/.test(k)) seen.add(Number(k)); return Reflect.get(t, k); } });
    return { p, seen };
  };
  const want = Array.from({ length: 32 }, (_, i) => i);
  for (const at of [0, 15, 31]) {
    const a = spy(want.map((x, i) => (i === at ? x ^ 1 : x))), b = spy([...want]);
    expect(safeEqual(a.p, b.p)).toBe(false);
    expect([a.seen.size, b.seen.size]).toEqual([32, 32]);
  }
  expect(safeEqual(new Uint8Array(want), new Uint8Array(want))).toBe(true);
  expect(safeEqual(new Uint8Array(31), new Uint8Array(32))).toBe(false);
  expect(safeEqual(new Uint8Array(33), new Uint8Array(32))).toBe(false);
});

test('GATE_TITLE names the page (escaped); ozo when unset', async () => {
  expect(await (await gate(get(), { ...env, GATE_TITLE: 'viviv' }, next)).text()).toContain('<h1>viviv</h1>');
  expect(await (await gate(get(), env, next)).text()).toContain('<h1>ozo</h1>');
  expect(await (await gate(get(), { ...env, GATE_TITLE: '<b>x' }, next)).text()).toContain('<h1>&#60;b&#62;x</h1>');
});

test('nothing of the PIN or its hash in any response', async () => {
  const store = memStore();
  const bodies: string[] = [];
  const rs = [await gate(get(), env, next), await gate(post('9999'), env, next, { store, sleep: noSleep }), await gate(post(PIN), env, next, { store, sleep: noSleep }), await gate(get(), {}, next)];
  for (const r of rs) bodies.push(await r.text(), JSON.stringify([...r.headers]));
  const parts = HASH.split('$');
  for (const s of [PIN, HASH, parts[2]!, parts[3]!]) for (const b of bodies) expect(b).not.toContain(s);
});

describe('guest code', () => {
  const GUEST = '7319';
  const T0 = 1_900_000_000_000;                       // a fixed "now"
  const END = T0 + 24 * 3600_000;
  const gEnv = async (expires = new Date(END).toISOString()) => ({ PIN_HASH: HASH, GUEST_PIN_HASH: await makePinHash(GUEST), GUEST_EXPIRES: expires });
  const at = (t: number) => ({ store: memStore(), sleep: noSleep, now: () => t });

  test('works before GUEST_EXPIRES, and its cookie ends then (not in 7 days)', async () => {
    const e = await gEnv();
    const r = await gate(post(GUEST), e, next, at(T0));
    expect(r.status).toBe(303);
    const c = setCookies(r).find((x) => x.startsWith(`${COOKIE}=`))!;
    expect(c).toContain(`Max-Age=${24 * 3600}`);
    const v = sessionFrom(r);
    expect(v).toMatch(/=\d+\.g\./);
    expect((await gate(get(v), e, next, { now: () => END - 1000 })).status).toBe(200);
    expect((await gate(get(v), e, next, { now: () => END + 1000 })).status).toBe(401);
  });

  test('refused after GUEST_EXPIRES, like a wrong PIN (counts a miss)', async () => {
    const e = await gEnv();
    const store = memStore();
    const r = await gate(post(GUEST), e, next, { store, sleep: noSleep, now: () => END + 1 });
    expect(r.status).toBe(401);
    expect([...store.map.values()][0]!.fails).toBe(1);
  });

  test('moving GUEST_EXPIRES earlier (or removing it) ends guest sessions at once; forged guest flags fail', async () => {
    const e = await gEnv();
    const v = sessionFrom(await gate(post(GUEST), e, next, at(T0)));
    expect((await gate(get(v), { ...e, GUEST_EXPIRES: new Date(T0 + 1000).toISOString() }, next, { now: () => T0 + 2000 })).status).toBe(401);
    expect((await gate(get(v), { PIN_HASH: HASH }, next, { now: () => T0 + 2000 })).status).toBe(401);
    const main = sessionFrom(await gate(post(PIN), e, next, at(T0)));
    const [n, val] = main.split('=') as [string, string];
    const [exp, sig] = val.split('.') as [string, string];
    expect((await gate(get(`${n}=${exp}.g.${sig}`), e, next, { now: () => T0 + 1000 })).status).toBe(401);
  });

  test('the main PIN is unaffected: 7-day cookie, works after the guest window and without guest secrets', async () => {
    const e = await gEnv();
    const r = await gate(post(PIN), e, next, at(END + 5000));
    expect(r.status).toBe(303);
    expect(setCookies(r).find((x) => x.startsWith(`${COOKIE}=`))).toContain(`Max-Age=${7 * 24 * 3600}`);
    expect((await gate(get(sessionFrom(r)), { PIN_HASH: HASH }, next, { now: () => END + 6000 })).status).toBe(200);
  });

  test('malformed guest secrets mean no guest code; the lockout covers guest tries too', async () => {
    for (const bad of [{ GUEST_EXPIRES: 'soon' }, { GUEST_PIN_HASH: 'x' }]) {
      const e = { ...(await gEnv()), ...bad };
      expect((await gate(post(GUEST), e, next, at(T0))).status).toBe(401);
    }
    const e = await gEnv();
    const opts = at(T0);
    for (let i = 0; i < MAX_FAILS; i++) await gate(post('0000'), e, next, opts);
    expect((await gate(post(GUEST), e, next, opts)).status).toBe(429);
  });
});

describe('guest code in D1 (instant, no deploy)', () => {
  const GUEST = '7319';
  const T0 = 1_900_000_000_000;
  const END = T0 + 24 * 3600_000;
  const at = (t: number) => ({ store: memStore(), sleep: noSleep, now: () => t });
  /** A one-row stand-in for the D1 binding; `row` can be changed between requests, `fail` makes every read throw. */
  const db = (row: { hash: string | null; expires: string | null } | null, fail = false) => {
    const d = { row, fail, reads: 0, prepare: (_sql: string) => ({ first: async <T,>() => { d.reads++; if (d.fail) throw new Error('D1 down'); return d.row as T | null; } }) };
    return d as typeof d & GateDb;
  };

  test('the D1 row opens the gate with no GUEST_* secrets; a change or End Now bites on the very next request', async () => {
    const d = db({ hash: await makePinHash(GUEST), expires: new Date(END).toISOString() });
    const e = { PIN_HASH: HASH, GATE_DB: d };
    const r = await gate(post(GUEST), e, next, at(T0));
    expect(r.status).toBe(303);
    const v = sessionFrom(r);
    expect((await gate(get(v), e, next, at(T0 + 1000))).status).toBe(200);
    d.row = { hash: '', expires: new Date(T0 - 60_000).toISOString() };       // End Now
    expect((await gate(get(v), e, next, at(T0 + 2000))).status).toBe(401);     // same cookie, refused at once
    expect((await gate(post(GUEST), e, next, at(T0 + 3000))).status).toBe(401);
  });

  test('the row wins over the secrets: an ended code is not brought back by an older secret', async () => {
    const d = db({ hash: '', expires: new Date(T0 - 60_000).toISOString() });
    const e = { PIN_HASH: HASH, GATE_DB: d, GUEST_PIN_HASH: await makePinHash(GUEST), GUEST_EXPIRES: new Date(END).toISOString() };
    expect((await gate(post(GUEST), e, next, at(T0))).status).toBe(401);
  });

  test('no row, or D1 down: the secrets are used; the PIN never needs D1', async () => {
    const secrets = { GUEST_PIN_HASH: await makePinHash(GUEST), GUEST_EXPIRES: new Date(END).toISOString() };
    expect((await gate(post(GUEST), { PIN_HASH: HASH, GATE_DB: db(null), ...secrets }, next, at(T0))).status).toBe(303);
    expect((await gate(post(GUEST), { PIN_HASH: HASH, GATE_DB: db(null, true), ...secrets }, next, at(T0))).status).toBe(303);
    const down = db(null, true);
    expect((await gate(post(PIN), { PIN_HASH: HASH, GATE_DB: down }, next, at(T0))).status).toBe(303);
  });

  test('D1 guest row is not read for a plain PIN session; ping_gate is checked every request', async () => {
    const d = db({ hash: await makePinHash(GUEST), expires: new Date(END).toISOString() });
    const e = { PIN_HASH: HASH, GATE_DB: d };
    await gate(get(), e, next, at(T0));
    const pinSession = sessionFrom(await gate(post(PIN), e, next, at(T0)));
    const before = d.reads;
    expect((await gate(get(pinSession), e, next, at(T0))).status).toBe(200);
    // one prepare for ping_gate open; guest is skipped for a PIN session GET
    expect(d.reads).toBe(before + 1);
  });

  test('probe: a public fingerprint that changes with the state and reveals neither the code nor its hash', async () => {
    const hash = await makePinHash(GUEST), expires = new Date(END).toISOString();
    const d = db({ hash, expires });
    const e = { PIN_HASH: HASH, GATE_DB: d };
    const r = await gate(get(undefined, '/__gate/guest-probe'), e, next, at(T0));
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe('no-store');
    const text = await r.text();
    expect(JSON.parse(text).v).toBe(await guestProbe({ hash, expires }));
    expect(text).not.toContain(GUEST); expect(text).not.toContain(hash); expect(text).not.toContain(expires);
    d.row = { hash: '', expires };
    expect((await (await gate(get(undefined, '/__gate/guest-probe'), e, next, at(T0))).json() as { v: string }).v).toBe('none');
    // not a way in
    expect((await gate(get(undefined, '/__gate/guest-probe'), { PIN_HASH: HASH }, next, at(T0))).headers.get('X-Gate')).toBeNull();
  });
});
