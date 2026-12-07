// Owner sign-in for the PIN gate: a passkey (WebAuthn, ES256) on its own, or a TOTP code plus the PIN as the
// fallback. Either sets a short owner session (the same cookie as the PIN's, flagged "o") and returns an ownerToken
// that the other gated sites trade for their own owner cookie, so one sign-in opens all three while they sit on
// separate pages.dev hosts. The guest code never makes an owner session. No dependencies: Web Crypto only. The same
// file sits next to gate.ts in each gated site; keep the copies identical.
//
//   OWNER_TOKEN_KEY  secret, shared by the three sites (32+ chars): signs challenges and owner tokens. Missing: the
//                    owner routes answer 503 and nothing else changes.
//   GATE_KV          KV namespace "ozo-gate", shared: passkey public keys and counters ("cred:<rpId>:<id>") and
//                    once-only marks for challenges, tokens and TOTP steps. Public keys are not secrets.
//   OWNER_TOTP       secret, base32: the TOTP seed (RFC 6238: SHA-1, 6 digits, 30 s, one step either side).
//   OWNER_ENROLL_HASH, OWNER_ENROLL_EXPIRES  secrets: SHA-256 (base64url) of a one-time enrol code from the Mac and
//                    its end (ISO). The first passkey needs it; later ones need an owner session.
//   RP_ID            var: the passkey rp ID. Unset: this host (pages.dev hosts can't share one). Set it to the
//                    shared parent domain once the custom domains are attached.
//   OWNER_AASA_APPS  var, "TEAMID.bundle.id" (comma separated): serves /.well-known/apple-app-site-association.
//                    Unset (the default): that path stays behind the gate like any other.
//
// Routes (POST bodies are JSON unless noted; every POST must come from this origin):
//   GET  /__gate/owner                       the owner page (passkey button, TOTP + PIN form, add a passkey)
//   POST /__gate/owner {totp, pin}           fallback sign-in (JSON, or a form from the page)
//   GET  /__gate/owner/exchange#t=<token>    a page that trades the token for this site's cookie, then opens "/"
//   POST /__gate/owner/exchange {ownerToken}
//   POST /__gate/passkey/register/options {name, enrollCode?}  (owner session or enrol code)
//   POST /__gate/passkey/register {name, credentialId, clientDataJSON, attestationObject}
//   POST /__gate/passkey/login/options
//   POST /__gate/passkey/login {credentialId, clientDataJSON, authenticatorData, signature, userHandle?}
//   GET  /__gate/passkey/list                (owner session)
//   POST /__gate/passkey/remove {credentialId} (owner session)

export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string }): Promise<{ keys: { name: string }[] }>;
}
export interface OwnerEnv {
  OWNER_TOKEN_KEY?: string; GATE_KV?: KV; OWNER_TOTP?: string; OWNER_ENROLL_HASH?: string; OWNER_ENROLL_EXPIRES?: string;
  RP_ID?: string; OWNER_AASA_APPS?: string; GATE_TITLE?: string;
}
/** What the gate hands over: the clock, the session on this request, the PIN check, the owner cookie, rate limits. */
export interface OwnerCtx {
  now: number;
  owner: boolean;
  pinOk(pin: string): Promise<boolean>;
  ownerCookie(expiry: number): Promise<string>;
  /** Runs a check under the PIN's lockout: misses count, a pause answers before the check runs. */
  limited(check: () => Promise<boolean>): Promise<{ ok: boolean; headers: [string, string][]; error?: string; status?: number }>;
}

export const OWNER_S = 12 * 3600;
export const TOKEN_S = 120;
export const CHALLENGE_S = 120;
export const APP_SCHEME = 'hypership';

const enc = new TextEncoder();
const dec = new TextDecoder();
export const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource));
const hmac = async (secret: string, msg: string) => {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg))));
};
const same = (a: string, b: string) => {
  let d = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) d |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i);
  return d === 0;
};
const nonce = () => b64u(crypto.getRandomValues(new Uint8Array(16)));
const concat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

// ---- CBOR (just what attestation objects and COSE keys use) ----
type Cbor = number | bigint | string | boolean | null | undefined | Uint8Array | Cbor[] | Map<Cbor, Cbor>;
export function cbor(b: Uint8Array, p = 0, depth = 0): [Cbor, number] {
  if (depth > 16 || p >= b.length) throw new Error('cbor');
  const ib = b[p++]!, mt = ib >> 5, ai = ib & 31;
  let n: number;
  if (ai < 24) n = ai;
  else if (ai === 24) n = b[p++]!;
  else if (ai === 25) { n = (b[p]! << 8) | b[p + 1]!; p += 2; }
  else if (ai === 26) { n = ((b[p]! << 24) >>> 0) + ((b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!); p += 4; }
  else if (ai === 27) { let v = 0; for (let i = 0; i < 8; i++) v = v * 256 + b[p + i]!; n = v; p += 8; }
  else throw new Error('cbor');
  if (p > b.length) throw new Error('cbor');
  switch (mt) {
    case 0: return [n, p];
    case 1: return [-1 - n, p];
    case 2: if (p + n > b.length) throw new Error('cbor'); return [b.slice(p, p + n), p + n];
    case 3: if (p + n > b.length) throw new Error('cbor'); return [dec.decode(b.slice(p, p + n)), p + n];
    case 4: { if (n > 64) throw new Error('cbor'); const a: Cbor[] = []; for (let i = 0; i < n; i++) { const [v, q] = cbor(b, p, depth + 1); a.push(v); p = q; } return [a, p]; }
    case 5: { if (n > 64) throw new Error('cbor'); const m = new Map<Cbor, Cbor>(); for (let i = 0; i < n; i++) { const [k, q] = cbor(b, p, depth + 1); const [v, r] = cbor(b, q, depth + 1); m.set(k, v); p = r; } return [m, p]; }
    case 7: if (ai === 20) return [false, p]; if (ai === 21) return [true, p]; if (ai === 22) return [null, p]; throw new Error('cbor');
    default: throw new Error('cbor');
  }
}

// ---- WebAuthn pieces ----
export interface AuthData { rpIdHash: Uint8Array; flags: number; counter: number; credId?: Uint8Array; x?: Uint8Array; y?: Uint8Array; alg?: number }
export function parseAuthData(a: Uint8Array): AuthData {
  if (a.length < 37) throw new Error('authData');
  const flags = a[32]!;
  const counter = ((a[33]! << 24) >>> 0) + ((a[34]! << 16) | (a[35]! << 8) | a[36]!);
  const out: AuthData = { rpIdHash: a.slice(0, 32), flags, counter };
  if (flags & 0x40) {
    if (a.length < 55) throw new Error('authData');
    const len = (a[53]! << 8) | a[54]!;
    if (55 + len > a.length) throw new Error('authData');
    out.credId = a.slice(55, 55 + len);
    const [key] = cbor(a, 55 + len);
    if (!(key instanceof Map)) throw new Error('cose');
    out.alg = key.get(3) as number;
    if (key.get(1) !== 2 || out.alg !== -7 || key.get(-1) !== 1) throw new Error('only ES256 (P-256) passkeys');
    const x = key.get(-2), y = key.get(-3);
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) throw new Error('cose');
    out.x = x; out.y = y;
  }
  return out;
}

/** A DER ECDSA signature as the raw r||s Web Crypto verifies. */
export function derToRaw(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error('sig');
  let p = 2;
  if (der[1]! & 0x80) p = 2 + (der[1]! & 0x7f);
  const part = () => {
    if (der[p] !== 0x02) throw new Error('sig');
    const len = der[p + 1]!; let v = der.slice(p + 2, p + 2 + len); p += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) throw new Error('sig');
    const o = new Uint8Array(32); o.set(v, 32 - v.length); return o;
  };
  return concat(part(), part());
}

export async function verifyEs256(x: Uint8Array, y: Uint8Array, data: Uint8Array, derSig: Uint8Array): Promise<boolean> {
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64u(x), y: b64u(y), ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(derSig) as BufferSource, data as BufferSource);
}

// ---- TOTP ----
export function base32(s: string): Uint8Array {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, val = 0; const out: number[] = [];
  for (const c of clean) { const i = A.indexOf(c); if (i < 0) throw new Error('base32'); val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export async function totpAt(seed: Uint8Array, step: number): Promise<string> {
  const msg = new Uint8Array(8); let s = step;
  for (let i = 7; i >= 0; i--) { msg[i] = s & 255; s = Math.floor(s / 256); }
  const k = await crypto.subtle.importKey('raw', seed as BufferSource, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, msg));
  const o = h[19]! & 15;
  const n = (((h[o]! & 127) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!) % 1_000_000;
  return String(n).padStart(6, '0');
}
/** The step a code matches (one step either side of now), or -1. */
export async function totpStep(seedB32: string, code: string, now: number): Promise<number> {
  if (!/^\d{6}$/.test(code)) return -1;
  const seed = base32(seedB32);
  if (seed.length < 10) return -1;
  const t = Math.floor(now / 30_000);
  let hit = -1;
  for (const s of [t - 1, t, t + 1]) if (same(code, await totpAt(seed, s))) hit = s;   // no early exit
  return hit;
}

// ---- signed challenges and tokens ----
export async function makeChallenge(key: string, kind: 'reg' | 'auth', host: string, now: number): Promise<string> {
  const exp = Math.floor(now / 1000) + CHALLENGE_S, n = nonce();
  return b64u(enc.encode(`${kind}.${exp}.${n}.${await hmac(key, `chal|${kind}|${host}|${exp}|${n}`)}`));
}
async function takeChallenge(env: OwnerEnv, kind: string, host: string, challengeB64: string, now: number): Promise<boolean> {
  let s: string; try { s = dec.decode(unb64u(challengeB64)); } catch { return false; }
  const m = /^(reg|auth)\.(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(s);
  if (!m || m[1] !== kind || Number(m[2]) * 1000 <= now) return false;
  if (!same(m[4]!, await hmac(env.OWNER_TOKEN_KEY!, `chal|${kind}|${host}|${m[2]}|${m[3]}`))) return false;
  return once(env, `chal:${m[3]}`);
}
/** Marks a key used; false when it already was. KV is eventually consistent, so this is a best-effort replay guard on
 *  top of the short lifetimes and signatures. */
async function once(env: OwnerEnv, k: string, ttl = 300): Promise<boolean> {
  const kv = env.GATE_KV;
  if (!kv) return true;
  if (await kv.get(`used:${k}`)) return false;
  await kv.put(`used:${k}`, '1', { expirationTtl: Math.max(60, ttl) });
  return true;
}
export async function makeOwnerToken(key: string, now: number): Promise<string> {
  const exp = Math.floor(now / 1000) + TOKEN_S, n = nonce();
  return `${exp}.${n}.${await hmac(key, `owner-token|${exp}|${n}`)}`;
}
async function takeOwnerToken(env: OwnerEnv, host: string, t: unknown, now: number): Promise<boolean> {
  const m = /^(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(typeof t === 'string' ? t : '');
  if (!m || Number(m[1]) * 1000 <= now) return false;
  if (!same(m[3]!, await hmac(env.OWNER_TOKEN_KEY!, `owner-token|${m[1]}|${m[2]}`))) return false;
  return once(env, `tok:${host}:${m[2]}`);
}

export interface Cred { credentialId: string; x: string; y: string; counter: number; name: string; createdAt: number; lastUsed: number; rpId: string }

// ---- responses ----
const json = (v: unknown, status = 200, headers: [string, string][] = []) => {
  const r = new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Gate': 'owner', 'X-Robots-Tag': 'noindex, nofollow' } });
  for (const [k, v2] of headers) r.headers.append(k, v2);
  return r;
};
const no = (error: string, status = 400, headers: [string, string][] = []) => json({ ok: false, error }, status, headers);

async function body(req: Request): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get('Content-Length') ?? 0) > 16_384) return null;
  const text = await req.text().catch(() => '');
  if (text.length > 16_384) return null;
  const type = req.headers.get('Content-Type') ?? '';
  if (/^application\/json/i.test(type)) { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; } }
  if (/^application\/x-www-form-urlencoded/i.test(type)) return Object.fromEntries(new URLSearchParams(text));
  return null;
}
const str = (v: unknown, max = 2048) => (typeof v === 'string' && v.length <= max ? v : '');

const rpIdFor = (env: OwnerEnv, url: URL) => {
  const r = (env.RP_ID ?? '').trim().toLowerCase();
  return r && (url.hostname === r || url.hostname.endsWith(`.${r}`)) ? r : url.hostname;
};
const enrollOk = async (env: OwnerEnv, code: string, now: number) => {
  const end = Date.parse((env.OWNER_ENROLL_EXPIRES ?? '').trim());
  const want = (env.OWNER_ENROLL_HASH ?? '').trim();
  if (!want || !Number.isFinite(end) || now >= end || code.length < 32) return false;
  return same(b64u(await sha256(enc.encode(code))), want);
};

/** Owner routes. Null when the request is not one of them (the gate carries on as usual). */
export async function ownerRoutes(req: Request, env: OwnerEnv, ctx: OwnerCtx): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  if (path === '/.well-known/apple-app-site-association') {
    const apps = (env.OWNER_AASA_APPS ?? '').split(',').map((s) => s.trim()).filter((s) => /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(s));
    return apps.length ? json({ webcredentials: { apps } }) : null;
  }
  if (!path.startsWith('/__gate/')) return null;
  const key = (env.OWNER_TOKEN_KEY ?? '').trim();
  if (key.length < 32) return no('owner sign-in is not set up', 503);
  if (req.method === 'POST') {
    const origin = req.headers.get('Origin');
    if (origin !== url.origin) return no('wrong origin', 403);
  }
  const host = url.host, rpId = rpIdFor(env, url), now = ctx.now, kv = env.GATE_KV;
  const signedIn = async (extra: [string, string][] = []) => {
    const exp = Math.floor(now / 1000) + OWNER_S;
    return json({ ok: true, expires: exp, ownerToken: await makeOwnerToken(key, now) }, 200, [['Set-Cookie', await ctx.ownerCookie(exp)], ...extra]);
  };

  if (path === '/__gate/owner' && req.method === 'GET') return ownerPage(env.GATE_TITLE || 'ozo', ctx.owner, url.searchParams.get('app') === '1');
  if (path === '/__gate/owner/exchange' && req.method === 'GET') return exchangePage();
  if (req.method === 'GET' && path === '/__gate/passkey/list') {
    if (!ctx.owner) return no('owner session needed', 401);
    if (!kv) return json({ ok: true, passkeys: [] });
    const out = [];
    for (const k of (await kv.list({ prefix: `cred:${rpId}:` })).keys) {
      const c = JSON.parse((await kv.get(k.name)) ?? 'null') as Cred | null;
      if (c) out.push({ id: c.credentialId, name: c.name, createdAt: c.createdAt, lastUsed: c.lastUsed });
    }
    return json({ ok: true, passkeys: out });
  }
  if (req.method !== 'POST') return no('not found', 404);
  const b = await body(req);
  if (!b) return no('bad request');

  if (path === '/__gate/owner') {
    if (!env.OWNER_TOTP) return no('TOTP is not set up', 503);
    const totp = str(b.totp, 16).replace(/\s/g, ''), pin = str(b.pin, 64);
    let step = -1;
    const r = await ctx.limited(async () => {
      step = await totpStep(env.OWNER_TOTP!, totp, now);
      const p = await ctx.pinOk(pin);               // always run both: no hint which one was wrong
      return step >= 0 && p;
    });
    if (!r.ok) return no(r.error ?? "That didn't work.", r.status ?? 401, r.headers);
    if (!(await once(env, `totp:${host}:${step}`, 120))) return no('That code was just used. Wait for the next one.', 401, r.headers);
    return signedIn(r.headers);
  }
  if (path === '/__gate/owner/exchange') {
    if (!(await takeOwnerToken(env, host, b.ownerToken, now))) return no('token not valid', 401);
    const exp = Math.floor(now / 1000) + OWNER_S;
    return json({ ok: true, expires: exp }, 200, [['Set-Cookie', await ctx.ownerCookie(exp)]]);
  }
  if (!kv) return no('passkeys are not set up (no GATE_KV)', 503);

  if (path === '/__gate/passkey/register/options') {
    let headers: [string, string][] = [];
    if (!ctx.owner) {
      const code = str(b.enrollCode, 128);
      const r = await ctx.limited(() => enrollOk(env, code, now));
      if (!r.ok) return no(r.error ?? 'owner session or enrol code needed', r.status ?? 401, r.headers);
      // One use: a second request with the same code is refused (make a new one on the Mac).
      if (!(await once(env, `enroll:${b64u(await sha256(enc.encode(code)))}`, 3600))) return no('that enrol code was already used', 401, r.headers);
      headers = r.headers;
    }
    const existing = (await kv.list({ prefix: `cred:${rpId}:` })).keys.map((k) => ({ type: 'public-key', id: k.name.slice(`cred:${rpId}:`.length) }));
    return json({
      ok: true,
      challenge: await makeChallenge(key, 'reg', host, now),
      rp: { id: rpId, name: env.GATE_TITLE || 'ozo' },
      user: { id: b64u(enc.encode('owner')), name: 'owner', displayName: 'Owner' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
      attestation: 'none', timeout: 60_000, excludeCredentials: existing,
    }, 200, headers);
  }
  if (path === '/__gate/passkey/register') {
    try {
      const cdj = unb64u(str(b.clientDataJSON, 4096));
      const cd = JSON.parse(dec.decode(cdj)) as { type?: string; challenge?: string; origin?: string };
      if (cd.type !== 'webauthn.create' || cd.origin !== url.origin) return no('client data does not match');
      if (!(await takeChallenge(env, 'reg', host, cd.challenge ?? '', now))) return no('challenge expired or used', 401);
      const [att] = cbor(unb64u(str(b.attestationObject, 8192)));
      const authData = att instanceof Map ? att.get('authData') : null;
      if (!(authData instanceof Uint8Array)) return no('no authData');
      const a = parseAuthData(authData);
      if (b64u(a.rpIdHash) !== b64u(await sha256(enc.encode(rpId)))) return no('wrong rp ID');
      if (!(a.flags & 0x01) || !(a.flags & 0x04)) return no('user presence and verification are required');
      if (!a.credId || !a.x || !a.y) return no('no credential');
      const id = b64u(a.credId);
      if (str(b.credentialId, 1024) && str(b.credentialId, 1024) !== id) return no('credential ID does not match');
      const name = str(b.name, 64).replace(/[^\p{L}\p{N} ._'()-]/gu, '').trim() || 'passkey';
      const cred: Cred = { credentialId: id, x: b64u(a.x), y: b64u(a.y), counter: a.counter, name, createdAt: Math.floor(now / 1000), lastUsed: 0, rpId };
      await kv.put(`cred:${rpId}:${id}`, JSON.stringify(cred));
      return json({ ok: true, credentialId: id, name });
    } catch (e) { return no(`registration failed: ${(e as Error).message}`); }
  }
  if (path === '/__gate/passkey/login/options') {
    // Passkeys here are discoverable (resident), so the list stays empty: the device offers what it holds for this rp
    // ID. (KV lists lag up to a minute, so a list could miss a passkey made just now, and it would show IDs to anyone.)
    return json({ ok: true, challenge: await makeChallenge(key, 'auth', host, now), rpId, allowCredentials: [], userVerification: 'required', timeout: 60_000 });
  }
  if (path === '/__gate/passkey/login') {
    try {
      const id = str(b.credentialId, 1024);
      const raw = id && (await kv.get(`cred:${rpId}:${id}`));
      if (!raw) return no('unknown passkey', 401);
      const cred = JSON.parse(raw) as Cred;
      const cdj = unb64u(str(b.clientDataJSON, 4096));
      const cd = JSON.parse(dec.decode(cdj)) as { type?: string; challenge?: string; origin?: string };
      if (cd.type !== 'webauthn.get' || cd.origin !== url.origin) return no('client data does not match', 401);
      if (!(await takeChallenge(env, 'auth', host, cd.challenge ?? '', now))) return no('challenge expired or used', 401);
      const ad = unb64u(str(b.authenticatorData, 4096));
      const a = parseAuthData(ad);
      if (b64u(a.rpIdHash) !== b64u(await sha256(enc.encode(rpId)))) return no('wrong rp ID', 401);
      if (!(a.flags & 0x01) || !(a.flags & 0x04)) return no('user presence and verification are required', 401);
      const ok = await verifyEs256(unb64u(cred.x), unb64u(cred.y), concat(ad, await sha256(cdj)), unb64u(str(b.signature, 1024)));
      if (!ok) return no('signature does not verify', 401);
      // Counters: authenticators that count (above 0) must go up; synced passkeys send 0 every time.
      if ((a.counter > 0 || cred.counter > 0) && a.counter <= cred.counter) return no('signature counter went backwards (a cloned key?)', 401);
      await kv.put(`cred:${rpId}:${id}`, JSON.stringify({ ...cred, counter: a.counter, lastUsed: Math.floor(now / 1000) }));
      return signedIn();
    } catch (e) { return no(`sign-in failed: ${(e as Error).message}`, 401); }
  }
  if (path === '/__gate/passkey/remove') {
    if (!ctx.owner) return no('owner session needed', 401);
    const id = str(b.credentialId, 1024);
    if (!id || !(await kv.get(`cred:${rpId}:${id}`))) return no('unknown passkey', 404);
    await kv.delete(`cred:${rpId}:${id}`);
    return json({ ok: true });
  }
  return no('not found', 404);
}

// ---- pages ----
const STYLE = `:root{color-scheme:dark}*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:#05050a;color:#f6f6f3;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
body{display:grid;place-items:center;min-height:100vh;padding:24px;background:radial-gradient(60vw 60vh at 50% 40%,rgba(169,155,255,.14),transparent 70%),#05050a}
main{width:min(360px,100%);padding:32px 28px;border-radius:24px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.10);text-align:center}
h1{margin:0 0 4px;font:600 30px/1.1 ui-rounded,"SF Pro Rounded",-apple-system,system-ui,sans-serif}
p{margin:0 0 16px;color:rgba(246,246,243,.74)}
label{display:block;text-align:left;font-size:14px;color:rgba(246,246,243,.74);margin:12px 0 4px}
input{width:100%;padding:10px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(0,0,0,.35);color:#f6f6f3;font:600 18px/1.2 ui-monospace,"SF Mono",Menlo,monospace}
button{margin-top:14px;width:100%;padding:11px 18px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:rgba(169,155,255,.16);color:#f6f6f3;font:600 16px/1.2 inherit;cursor:pointer}
button.primary{background:rgba(169,155,255,.32)}
input:focus-visible,button:focus-visible{outline:2px solid #a99bff;outline-offset:3px}
hr{border:0;border-top:1px solid rgba(255,255,255,.10);margin:22px 0 8px}
ul{list-style:none;padding:0;margin:8px 0 0;text-align:left;font-size:14px;color:rgba(246,246,243,.74)}`;

// The owner page's script. Passkey: options, navigator.credentials.get, then the assertion goes back as base64url.
// Fallback: TOTP + PIN; inside the hypership app the PIN comes from its Keychain through a message handler.
// ?app=1 (opened by ASWebAuthenticationSession) ends at hypership://gate with the owner token.
const OWNER_SCRIPT = `const $=s=>document.querySelector(s),st=$('[role=status]'),app=new URLSearchParams(location.search).get('app')==='1';
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
const unb=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const post=async(p,b)=>{const r=await fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{}),credentials:'same-origin'});return r.json().catch(()=>({ok:false,error:'Try again.'}))};
const done=r=>{if(!r.ok){st.textContent=r.error||'Try again.';return}
if(app){location.href='${APP_SCHEME}://gate?token='+encodeURIComponent(r.ownerToken)+'&expires='+r.expires;return}
st.textContent='Signed in.';setTimeout(()=>location.href='/',300)};
const pk=$('#pk');if(pk)pk.onclick=async()=>{try{st.textContent='Waiting for your passkey…';const o=await post('/__gate/passkey/login/options');if(!o.ok)return done(o);
const c=await navigator.credentials.get({publicKey:{challenge:unb(o.challenge),rpId:o.rpId,allowCredentials:o.allowCredentials.map(a=>({type:a.type,id:unb(a.id)})),userVerification:'required',timeout:o.timeout}});
const r=c.response;done(await post('/__gate/passkey/login',{credentialId:b64(c.rawId),clientDataJSON:b64(r.clientDataJSON),authenticatorData:b64(r.authenticatorData),signature:b64(r.signature),userHandle:r.userHandle?b64(r.userHandle):null}))}catch(e){st.textContent='No passkey used.'}};
const f=$('#tf');if(f){const send=async()=>{done(await post('/__gate/owner',{totp:$('#totp').value,pin:$('#pin').value}))};
window.__vivivFillPin=p=>{$('#pin').value=p;send()};
f.addEventListener('submit',e=>{e.preventDefault();const h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.vivivPin;
if(h&&!$('#pin').value){h.postMessage({host:location.host});return}send()})}
const en=$('#en');if(en){const code=(location.hash.match(/enroll=([A-Za-z0-9_-]+)/)||[])[1];if(code)$('#code').value=code;if(location.hash)history.replaceState(null,'',location.pathname+location.search);
en.onclick=async()=>{try{const o=await post('/__gate/passkey/register/options',{name:$('#pkname').value,enrollCode:($('#code')||{}).value||''});if(!o.ok)return done(o);
const c=await navigator.credentials.create({publicKey:{challenge:unb(o.challenge),rp:o.rp,user:{...o.user,id:unb(o.user.id)},pubKeyCredParams:o.pubKeyCredParams,authenticatorSelection:o.authenticatorSelection,attestation:o.attestation,timeout:o.timeout,excludeCredentials:o.excludeCredentials.map(a=>({type:a.type,id:unb(a.id)}))}});
const r=await post('/__gate/passkey/register',{name:$('#pkname').value,credentialId:b64(c.rawId),clientDataJSON:b64(c.response.clientDataJSON),attestationObject:b64(c.response.attestationObject)});
st.textContent=r.ok?'Passkey added. Use it to sign in.':(r.error||'Try again.')}catch(e){st.textContent='No passkey added.'}}}`;
const EXCHANGE_SCRIPT = `(async()=>{const t=(location.hash.match(/t=([A-Za-z0-9._-]+)/)||[])[1];history.replaceState(null,'',location.pathname);
const st=document.querySelector('[role=status]');if(!t){st.textContent='No token.';return}
const r=await fetch('/__gate/owner/exchange',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ownerToken:t}),credentials:'same-origin'}).then(r=>r.json()).catch(()=>({ok:false}));
if(r.ok)location.replace('/');else st.textContent='That sign-in has expired. Sign in again.'})()`;

const hashes = new Map<string, Promise<string>>();
const hashOf = (s: string) => {
  let h = hashes.get(s);
  if (!h) { h = crypto.subtle.digest('SHA-256', enc.encode(s)).then((d) => `'sha256-${btoa(String.fromCharCode(...new Uint8Array(d)))}'`); hashes.set(s, h); }
  return h;
};
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
async function shell(title: string, inner: string, script: string): Promise<Response> {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="dark"><title>${esc(title)} · owner</title><link rel="icon" href="data:,">
<style>${STYLE}</style></head><body><main>${inner}</main><script>${script}</script></body></html>`;
  return new Response(html, { status: 200, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Gate': 'owner', 'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; script-src ${await hashOf(script)}; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  } });
}
function ownerPage(title: string, owner: boolean, app: boolean): Promise<Response> {
  const name = esc(title.slice(0, 40));
  const add = `<hr><p>${owner ? 'Add a passkey on this device.' : 'First passkey: paste the enrol code from the Mac.'}</p>
${owner ? '' : '<label for="code">Enrol code</label><input id="code" autocomplete="off" spellcheck="false">'}
<label for="pkname">Name</label><input id="pkname" value="passkey" maxlength="64"><button id="en" type="button">Add a passkey</button>`;
  return shell(title, `<h1>${name}</h1><p role="status">${owner ? 'You are signed in as the owner.' : 'Owner sign-in.'}</p>
${owner && !app ? '' : `<button id="pk" class="primary" type="button">Use passkey</button>
<form id="tf" method="post"><hr><p>Or a code from your authenticator, then the PIN.</p>
<label for="totp">Code</label><input id="totp" name="totp" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required>
<label for="pin">PIN</label><input id="pin" name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="off">
<button type="submit">Sign in</button></form>`}${add}`, OWNER_SCRIPT);
}
const exchangePage = () => shell('ozo', '<p role="status">Signing in…</p>', EXCHANGE_SCRIPT);
