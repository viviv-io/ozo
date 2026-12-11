// PIN gate for a Cloudflare Pages site. Every request needs a signed cookie, which you get by typing the 4-digit PIN
// on a dark page that shows nothing else (its name from GATE_TITLE). No dependencies: Web Crypto only. Pages runs it through
// functions/_middleware.ts. The same file sits in each gated site (ozo-site, ozo-fm, viviv-site); keep the copies
// identical. One PIN (the owner's Keychain) and one reset cover all of them.
//
//   PIN_HASH, a Pages secret (production and preview): "pbkdf2-sha256$<iterations>$<salt>$<hash>", base64url,
//     100,000 rounds (the most Workers allows) over a random 16-byte salt. Missing or malformed, every request gets a
//     "locked" page: the gate fails closed.
//   Session cookie: "<expiry>.<sig>", sig = HMAC-SHA256(key = the whole PIN_HASH, "ok|<host>|<expiry>"). Each reset
//     draws a new salt, so the key changes and every session ends: resetting the PIN logs everyone out.
//   Guest code: GUEST_PIN_HASH (same format) works only before GUEST_EXPIRES; its session cookies ("<expiry>.g.<sig>")
//     end at that time too, and stop working if GUEST_EXPIRES is moved earlier or removed. The main PIN is unaffected.
//     With a GATE_DB (D1) binding the same two values come from one row read at request time, so Set and End Now are live at
//     once with no deploy (see GateDb below); GET /__gate/guest-probe answers a public fingerprint of that state, never the code.
//   Ping / PIN gate open (instant): GATE_DB table ping_gate (id=1, open 0|1), read on every request. When open=1 the site
//     is served without a PIN cookie (X-Gate: open). Starfield's Command Center flips that row; no deploy, no restart.
//     GATE_OPEN Pages var ("1" / "0") overrides the row when set. Missing row and unset var: gated (fail closed).
//     GET /__gate/ping-status answers { open: boolean }. This only lifts the public-site PIN gate — not Starfield itself.
//   Attempts: each one waits at least a second, longer after each miss. MAX_FAILS misses pause the address for LOCK_MS,
//     and each pause after that is twice as long (up to a day). Counted per IP in the edge cache (best effort, per data
//     centre) and in a signed cookie, whichever is higher. The PIN is compared as a PBKDF2 digest, byte by byte with
//     no early exit.
//   Owner sign-in (owner.ts): a passkey, or a TOTP code plus the PIN, makes a 12-hour owner session ("<expiry>.o.<sig>")
//     under /__gate/owner. Owner sessions open the site like a PIN session; only they can add or remove passkeys.

/** PIN_HASH: the secret. GATE_TITLE: the name on the PIN page (a plain var in wrangler.toml), "ozo" when unset. */
/** GUEST_PIN_HASH and GUEST_EXPIRES (an ISO time): a temporary guest code, accepted only until then; its cookies end
 *  then too. Either missing or malformed: no guest code. */
/** GATE_OPEN: optional Pages var "1" (ungated) or "0" (gated); overrides the D1 ping_gate row when set. */
export interface Env extends OwnerEnv { PIN_HASH?: string; GATE_TITLE?: string; GUEST_PIN_HASH?: string; GUEST_EXPIRES?: string; GATE_DB?: GateDb; GATE_OPEN?: string }
/** The slice of a D1 binding the gate uses. GATE_DB (one database, "ozo-gate", bound in every gated site) holds the guest code's
 *  hash and end time in one row, and the ping_gate open flag, both read on each request that needs them, so a change takes
 *  effect at once with no deploy. Hashes only in guest. A guest row there wins over the GUEST_* secrets (an ended code stays
 *  ended); with no binding, no row, or a database error the secrets / fail-closed defaults are used. */
export interface GateDb { prepare(sql: string): { first<T = unknown>(): Promise<T | null> } }
import { ownerRoutes, type OwnerEnv } from './owner';

export interface Lock { fails: number; until: number; locks: number }
export interface Store { get(id: string): Promise<Lock | null>; put(id: string, v: Lock): Promise<void>; del(id: string): Promise<void> }
export interface Opts { now?: () => number; sleep?: (ms: number) => Promise<void>; store?: Store }

export const ITERATIONS = 100_000;
export const SESSION_S = 7 * 24 * 3600;
export const MAX_FAILS = 5;
export const LOCK_MS = 15 * 60_000;
export const MAX_LOCK_MS = 24 * 3600_000;
export const COOKIE = '__Host-gate';
export const LOCK_COOKIE = '__Host-gate-lock';

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
/** Wait before an attempt is checked: one second, doubling with each miss since the last pause, up to eight. */
export const delayFor = (fails: number) => Math.min(1000 * 2 ** fails, 8000);
/** Length of the n-th pause (n from 1): 15 min, 30, 60, ... up to a day. */
export const lockFor = (n: number) => Math.min(LOCK_MS * 2 ** Math.max(0, n - 1), MAX_LOCK_MS);

/** Equal contents, compared in time that depends only on b's length (the expected value), never on where they differ. */
export function safeEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i]!;
  return diff === 0;
}

export function parseHash(s?: string): { iter: number; salt: Uint8Array; hash: Uint8Array } | null {
  const m = /^pbkdf2-sha256\$(\d{5,6})\$([A-Za-z0-9_-]{22,64})\$([A-Za-z0-9_-]{43})$/.exec((s ?? '').trim());
  if (!m) return null;
  const iter = Number(m[1]);
  return iter >= 20_000 && iter <= ITERATIONS ? { iter, salt: unb64(m[2]!), hash: unb64(m[3]!) } : null;
}

export const normalizePin = (pin: string) => pin.normalize('NFKC').replace(/[\s-]/g, '').slice(0, 64);

export async function derive(pin: string, salt: Uint8Array, iter: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(normalizePin(pin)), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: iter }, key, 256));
}

/** The PIN_HASH secret for a PIN, with a fresh random salt. */
export async function makePinHash(pin: string, iter = ITERATIONS, salt = crypto.getRandomValues(new Uint8Array(16))): Promise<string> {
  return `pbkdf2-sha256$${iter}$${b64(salt)}$${b64(await derive(pin, salt, iter))}`;
}

const hmacKey = (secret: string) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const sign = async (key: CryptoKey, msg: string) => new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));

/** A session cookie's value: "<expiry>.<sig>", "<expiry>.g.<sig>" for a guest session, "<expiry>.o.<sig>" for the owner. */
export async function sessionValue(secret: string, host: string, expiry: number, kind: boolean | 'owner' = false): Promise<string> {
  const k = kind === 'owner' ? 'o' : kind ? 'g' : '';
  const sig = b64(await sign(await hmacKey(secret.trim()), `${KIND_MSG[k]}|${host}|${expiry}`));
  return k ? `${expiry}.${k}.${sig}` : `${expiry}.${sig}`;
}
const KIND_MSG: Record<string, string> = { '': 'ok', g: 'guest', o: 'owner' };

export interface Guest { hash?: string; expires?: string }
/** The guest window's end (ms), or 0 when there is no usable guest code. */
export const guestUntil = (g: Guest) => {
  if (!parseHash(g.hash)) return 0;
  const t = Date.parse((g.expires ?? '').trim());
  return Number.isFinite(t) ? t : 0;
};
/** The guest code as the gate sees it now: the D1 row when there is one, else the secrets. */
export async function guestOf(env: Env): Promise<Guest> {
  if (env.GATE_DB) {
    try {
      const r = await env.GATE_DB.prepare('SELECT hash, expires FROM guest WHERE id = 1').first<{ hash: string | null; expires: string | null }>();
      if (r) return { hash: r.hash ?? undefined, expires: r.expires ?? undefined };
    } catch { /* fall back to the secrets */ }
  }
  return { hash: env.GUEST_PIN_HASH, expires: env.GUEST_EXPIRES };
}
/** A public fingerprint of the guest state ("none" when there is no usable code): it lets the owner's Mac see that a site has the
 *  new state without any code being sent. A one-way digest of the hash and end time; it does not reveal the hash. */
export async function guestProbe(g: Guest): Promise<string> {
  if (!parseHash(g.hash)) return 'none';
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`probe|${g.hash!.trim()}|${(g.expires ?? '').trim()}`)));
  return Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Whether the public PIN / ping gate is lifted right now. GATE_OPEN var wins; else the D1 ping_gate row; else gated. */
export async function pingGateOpen(env: Env): Promise<boolean> {
  const v = (env.GATE_OPEN ?? '').trim();
  if (v === '1') return true;
  if (v === '0') return false;
  if (env.GATE_DB) {
    try {
      const r = await env.GATE_DB.prepare('SELECT open FROM ping_gate WHERE id = 1').first<{ open: number | null }>();
      if (r) return Number(r.open) === 1;
    } catch { /* no table / no binding: stay gated */ }
  }
  return false;
}

/** The session a cookie holds: '' none, 'ok' the PIN, 'g' a guest, 'o' the owner. */
async function validSession(key: CryptoKey, host: string, v: string | undefined, now: number, guestEnd: number): Promise<'' | 'ok' | 'g' | 'o'> {
  const m = /^(\d{10,13})\.(?:([go])\.)?([A-Za-z0-9_-]{43})$/.exec(v ?? '');
  if (!m || Number(m[1]) * 1000 <= now) return '';
  const k = m[2] ?? '';
  if (k === 'g' && now >= guestEnd) return '';               // guest sessions end with the guest window, even if moved up
  return safeEqual(unb64(m[3]!), await sign(key, `${KIND_MSG[k]}|${host}|${m[1]}`)) ? ((k || 'ok') as 'ok' | 'g' | 'o') : '';
}

const lockMsg = (host: string, l: Lock) => `lock|${host}|${l.fails}|${l.until}|${l.locks}`;
async function readLock(key: CryptoKey, host: string, v: string | undefined): Promise<Lock | null> {
  const m = /^(\d{1,3})\.(\d{1,13})\.(\d{1,3})\.([A-Za-z0-9_-]{43})$/.exec(v ?? '');
  if (!m) return null;
  const l: Lock = { fails: Number(m[1]), until: Number(m[2]), locks: Number(m[3]) };
  return safeEqual(unb64(m[4]!), await sign(key, lockMsg(host, l))) ? l : null;
}

const cookies = (req: Request) => Object.fromEntries((req.headers.get('Cookie') ?? '').split(/;\s*/).filter(Boolean).map((c) => {
  const i = c.indexOf('=');
  return [c.slice(0, i), c.slice(i + 1)];
}));
const cookie = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

/** The typed PIN: the four boxes d1..d4 joined, or a single "pin" field. Null for anything that is not a small form. */
async function readPin(req: Request): Promise<string | null> {
  if (Number(req.headers.get('Content-Length') ?? 0) > 2048) return null;
  if (!/^application\/x-www-form-urlencoded/i.test(req.headers.get('Content-Type') ?? '')) return null;
  const text = await req.text().catch(() => '');
  if (text.length > 2048) return null;
  const f = new URLSearchParams(text);
  const boxes = ['d1', 'd2', 'd3', 'd4'].map((k) => f.get(k) ?? '').join('');
  return f.get('pin') ?? (boxes || null);
}

/** Failures per IP in the edge cache. Best effort: per data centre, and a no-op where the Cache API is not available. */
function edgeStore(origin: string): Store {
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const k = (id: string) => new Request(`${origin}/__gate/${id}`);
  return {
    async get(id) { const r = cache && (await cache.match(k(id))); return r ? ((await r.json()) as Lock) : null; },
    async put(id, v) { await cache?.put(k(id), new Response(JSON.stringify(v), { headers: { 'Cache-Control': `max-age=${MAX_LOCK_MS / 1000}` } })); },
    async del(id) { await cache?.delete(k(id)); },
  };
}

// The four boxes: typing moves to the next box, Backspace on an empty box goes back, pasting four digits fills them
// all, and the PIN goes off with fetch once all four are in. On success the script writes the site into this same
// document (no second load) and sets window.__gateUnlocked; nothing plays on its own, the site invites a press.
// Without JavaScript the form posts as usual.
const SCRIPT = `const b=[...document.querySelectorAll('.d')],f=document.querySelector('form'),st=document.querySelector('[role=status]');let busy=0;
const send=async()=>{const pin=b.map(x=>x.value).join('');if(busy||!/^\\d{4}$/.test(pin))return;busy=1;st.textContent='Checking…';
try{const r=await fetch(location.href,{method:'POST',body:new URLSearchParams({pin}),credentials:'same-origin'}),html=await r.text();
if(r.ok&&!r.headers.get('X-Gate')){window.__gateUnlocked=true;document.open();document.write(html);document.close();return}
const d=new DOMParser().parseFromString(html,'text/html');st.textContent=(d.querySelector('[role=status]')||{}).textContent||'Try again.';
if(!d.querySelector('form')){f.remove();return}b.forEach(x=>x.value='');b[0].focus()}catch(e){f.submit();return}busy=0};
f.addEventListener('submit',e=>{e.preventDefault();send()});
b.forEach((x,i)=>{x.addEventListener('input',()=>{const v=x.value.replace(/\\D/g,'');if(v.length>1){[...v.slice(0,4-i)].forEach((c,j)=>b[i+j].value=c);b[Math.min(i+v.length,4)-1].focus()}else{x.value=v;if(v&&b[i+1])b[i+1].focus()}send()});
x.addEventListener('keydown',e=>{if(e.key==='Backspace'&&!x.value&&b[i-1]){b[i-1].focus();b[i-1].value='';e.preventDefault()}})});`;
let scriptHash: Promise<string> | null = null;
const hashOfScript = () => (scriptHash ??= crypto.subtle.digest('SHA-256', enc.encode(SCRIPT)).then((d) => `'sha256-${btoa(String.fromCharCode(...new Uint8Array(d)))}'`));
const STRICT = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'";

/** The PIN page's CSP: the site's own (so the site, once written into this document, runs under the rules it ships
 *  with), plus the gate script's hash, form-action 'self' and connect-src 'self' (the PIN goes with fetch). */
export async function gateCsp(siteCsp: string | null): Promise<string> {
  const d = new Map<string, string[]>();
  for (const part of (siteCsp || STRICT).split(';')) { const [k, ...v] = part.trim().split(/\s+/); if (k) d.set(k.toLowerCase(), v); }
  const add = (k: string, v: string) => { const cur = (d.get(k) ?? []).filter((x) => x !== "'none'"); if (!cur.includes(v)) cur.push(v); d.set(k, cur); };
  add('script-src', await hashOfScript());
  add('connect-src', "'self'");
  add('style-src', "'unsafe-inline'");
  add('img-src', 'data:');
  d.set('form-action', ["'self'"]);
  return [...d].map(([k, v]) => [k, ...v].join(' ')).join('; ');
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function page(line: string, status: number, form = true, extra: [string, string][] = [], siteCsp: string | null = null, title = 'ozo'): Promise<Response> {
  const name = esc(title.slice(0, 40));
  const box = (n: number) => `<input class="d" name="d${n}" type="text" inputmode="numeric" pattern="[0-9]" maxlength="4" autocomplete="off" aria-label="Digit ${n} of 4" required${n === 1 ? ' autofocus' : ''}>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="dark"><title>${name} · private</title><link rel="icon" href="data:,">
<style>
:root{color-scheme:dark}*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:#05050a;color:#f6f6f3;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
body{display:grid;place-items:center;min-height:100vh;min-height:100dvh;padding:max(24px,env(safe-area-inset-top)) max(24px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(24px,env(safe-area-inset-left));background:radial-gradient(60vw 60vh at 50% 40%,rgba(169,155,255,.14),transparent 70%),#05050a}
main{width:min(340px,100%);padding:32px 28px;border-radius:24px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.10);text-align:center}
h1{margin:0 0 4px;font:600 34px/1.1 ui-rounded,"SF Pro Rounded",-apple-system,system-ui,sans-serif;letter-spacing:-.02em}
p{margin:0 0 20px;color:rgba(246,246,243,.74)}
fieldset{border:0;margin:0;padding:0;display:flex;gap:10px;justify-content:center}
legend{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.d{width:56px;height:64px;padding:0;border-radius:16px;border:1px solid rgba(255,255,255,.18);background:rgba(0,0,0,.35);color:#f6f6f3;font:600 28px/1 ui-monospace,"SF Mono",Menlo,monospace;text-align:center;caret-color:#a99bff}
.d:focus-visible,button:focus-visible{outline:2px solid #a99bff;outline-offset:3px}
button{margin-top:18px;width:100%;min-height:48px;padding:11px 18px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:rgba(169,155,255,.16);color:#f6f6f3;font:600 16px/1.2 inherit;cursor:pointer}
</style></head><body><main><h1>${name}</h1><p role="status">${line}</p>${form ? `<form method="post"><fieldset><legend>PIN, four digits</legend>${[1, 2, 3, 4].map(box).join('')}</fieldset>
<button type="submit">Enter</button></form><script>${SCRIPT}</script>` : ''}</main></body></html>`;
  const res = new Response(html, { status, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': await gateCsp(siteCsp), 'X-Gate': 'pin',
    'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  } });
  for (const [k, v] of extra) res.headers.append(k, v);
  return res;
}

/** The gate. `next` serves the site; it is called only with a valid session cookie (or when the ping gate is open). */
export async function gate(req: Request, env: Env, next: () => Promise<Response>, o: Opts = {}): Promise<Response> {
  const now = o.now?.() ?? Date.now();
  const url = new URL(req.url);
  const title = env.GATE_TITLE || 'ozo';
  // Public status of the instant open flag (no PIN, no site body).
  if (url.pathname === '/__gate/ping-status' && req.method === 'GET') {
    return new Response(JSON.stringify({ open: await pingGateOpen(env) }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
  // Instant open: serve the site without a PIN. Owner / guest-probe routes under /__gate/* still use the normal path.
  if (await pingGateOpen(env) && !url.pathname.startsWith('/__gate/')) {
    const site = await next();
    const res = new Response(site.body, site);
    const cc = res.headers.get('Cache-Control');
    res.headers.set('Cache-Control', cc ? cc.replace(/\bpublic\b/i, 'private') : 'private, no-cache');
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    res.headers.set('X-Gate', 'open');
    return res;
  }
  const parsed = parseHash(env.PIN_HASH);
  if (!parsed) return page('This site is locked for now.', 503, false, [], null, title);
  const key = await hmacKey(env.PIN_HASH!.trim());
  const jar = cookies(req);
  // The guest state is read only when something needs it: a guest cookie, a PIN attempt, or the probe.
  const needGuest = req.method !== 'GET' || /\.g\./.test(jar[COOKIE] ?? '') || url.pathname === '/__gate/guest-probe';
  const guestNow = needGuest ? await guestOf(env) : {};
  const guestEnd = guestUntil(guestNow);
  if (url.pathname === '/__gate/guest-probe' && req.method === 'GET') return new Response(JSON.stringify({ v: await guestProbe(guestNow) }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const session = await validSession(key, url.host, jar[COOKIE], now, guestEnd);
  const store = o.store ?? edgeStore(url.origin);
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const ipId = async () => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(req.headers.get('CF-Connecting-IP') ?? 'unknown')))).slice(0, 32);

  /** Runs one attempt under the lockout: a pause answers first, then the delay, then the check; misses count. */
  const limited = async (check: () => Promise<boolean>): Promise<Attempt> => {
    const id = await ipId();
    const a = await readLock(key, url.host, jar[LOCK_COOKIE]);
    const b = await store.get(id).catch(() => null);
    const st: Lock = { fails: Math.max(a?.fails ?? 0, b?.fails ?? 0), until: Math.max(a?.until ?? 0, b?.until ?? 0), locks: Math.max(a?.locks ?? 0, b?.locks ?? 0) };
    if (st.until > now) return { ok: false, paused: st.until - now, headers: wait(st.until - now), error: paused(st.until - now), status: 429 };
    await sleep(delayFor(st.fails));
    if (await check()) {
      await store.del(id).catch(() => {});
      return { ok: true, headers: [['Set-Cookie', cookie(LOCK_COOKIE, '', 0)]] };
    }
    const fails = st.fails + 1;
    const lock: Lock = fails >= MAX_FAILS ? { fails: 0, until: now + lockFor(st.locks + 1), locks: st.locks + 1 } : { fails, until: 0, locks: st.locks };
    await store.put(id, lock).catch(() => {});
    const sig = b64(await sign(key, lockMsg(url.host, lock)));
    const set: [string, string][] = [['Set-Cookie', cookie(LOCK_COOKIE, `${lock.fails}.${lock.until}.${lock.locks}.${sig}`, MAX_LOCK_MS / 1000)]];
    if (lock.until) return { ok: false, paused: lock.until - now, headers: [...set, ...wait(lock.until - now)], error: paused(lock.until - now), status: 429 };
    const left = MAX_FAILS - fails;
    return { ok: false, left, headers: set, error: `That didn't work. ${left} ${left === 1 ? 'try' : 'tries'} left before a pause.`, status: 401 };
  };

  const owned = await ownerRoutes(req, env, {
    now, owner: session === 'o',
    pinOk: async (pin) => pin !== '' && safeEqual(await derive(pin, parsed.salt, parsed.iter), parsed.hash),
    ownerCookie: async (exp) => cookie(COOKIE, await sessionValue(env.PIN_HASH!, url.host, exp, 'owner'), Math.max(1, exp - Math.floor(now / 1000))),
    limited,
  });
  if (owned) return owned;

  if (session) {
    // Signed in: the site as it is, kept out of shared caches and search engines.
    const site = await next();
    const res = new Response(site.body, site);
    const cc = res.headers.get('Cache-Control');
    res.headers.set('Cache-Control', cc ? cc.replace(/\bpublic\b/i, 'private') : 'private, no-cache');
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return res;
  }
  if (req.method !== 'POST') {
    // The site's CSP for this path (its body is never read), so the site can run in this document after the PIN.
    let csp: string | null = null;
    if (req.method === 'GET') try { const r = await next(); csp = r.headers.get('Content-Security-Policy'); await r.body?.cancel(); } catch { /* the strict one */ }
    return page('A private preview. Enter the PIN.', 401, true, [], csp, title);
  }

  let guest = false;
  const r = await limited(async () => {
    const pin = await readPin(req);
    const ok = safeEqual(await derive(pin ?? '', parsed.salt, parsed.iter), parsed.hash) && pin !== null;
    // The guest code, only while its window is open (so after it closes it is just a wrong PIN).
    const g = guestEnd > now ? parseHash(guestNow.hash) : null;
    guest = !ok && !!g && safeEqual(await derive(pin ?? '', g.salt, g.iter), g.hash) && pin !== null;
    return ok || guest;
  });
  if (r.ok) {
    const res = new Response(null, { status: 303, headers: { Location: url.pathname + url.search, 'Cache-Control': 'no-store' } });
    const end = guest ? Math.min(Math.floor(now / 1000) + SESSION_S, Math.floor(guestEnd / 1000)) : Math.floor(now / 1000) + SESSION_S;
    res.headers.append('Set-Cookie', cookie(COOKIE, await sessionValue(env.PIN_HASH!, url.host, end, guest), Math.max(1, end - Math.floor(now / 1000))));
    for (const [k, v] of r.headers) res.headers.append(k, v);
    return res;
  }
  if (r.paused) return page(r.error!, 429, false, r.headers, null, title);
  return page(`That PIN didn't work. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left before a pause.`, 401, true, r.headers, null, title);
}

interface Attempt { ok: boolean; headers: [string, string][]; error?: string; status?: number; paused?: number; left?: number }
const wait = (ms: number) => [['Retry-After', String(Math.ceil(ms / 1000))]] as [string, string][];
const paused = (ms: number) => `Too many tries. Try again in ${ms >= 3600_000 ? `${Math.ceil(ms / 3600_000)} h` : `${Math.ceil(ms / 60_000)} min`}.`;
