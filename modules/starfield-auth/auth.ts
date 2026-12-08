// Edge-safe Sign in with Apple and opaque session primitives for Starfield's Cloudflare Pages Functions.
// This module has no Node, browser-storage, or Ozo-server dependency.

export const APPLE_ISSUER = 'https://appleid.apple.com';
const AUTHORIZE = `${APPLE_ISSUER}/auth/authorize`;
const TOKEN = `${APPLE_ISSUER}/auth/token`;
const JWKS = `${APPLE_ISSUER}/auth/keys`;
const enc = new TextEncoder();
const dec = new TextDecoder();
const SECOND = 1000;

export type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface AppleConfig {
  /** Apple Services ID (the web client_id). */
  servicesId: string;
  /** Apple developer Team ID. */
  teamId: string;
  /** Key ID for the Sign in with Apple private key. */
  keyId: string;
  /** PKCS#8 `.p8` private key, including PEM delimiters. */
  privateKey: string;
  /** Exact stable Apple `sub` allowed to use Starfield. */
  ownerSub: string;
  /** Exact HTTPS callback registered with the Services ID. */
  callbackUrl: string;
}

export type AppleClientConfig = Omit<AppleConfig, 'ownerSub'>;

export interface AppleAuthorization {
  url: string;
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
  expiresAt: number;
}

export interface AppleCallback {
  code: string;
  state: string;
  expectedState: string;
  expectedNonce: string;
  codeVerifier: string;
  now?: number;
  fetcher?: Fetcher;
  jwks?: AppleJwks;
}

export interface AppleIdentity {
  sub: string;
  expiresAt: number;
}

export interface AppleJwk {
  kty: string;
  kid?: string;
  use?: string;
  alg?: string;
  n: string;
  e: string;
}

export interface AppleJwks {
  keys: AppleJwk[];
}

export interface Session {
  id: string;
  sub: string;
  issuedAt: number;
  expiresAt: number;
  csrf: string;
}

export interface SessionCreate {
  sub: string;
  now?: number;
  ttlSeconds: number;
}

export interface SessionVerify {
  ownerSub: string;
  now?: number;
  /** Reject sessions issued before this global revocation boundary. */
  revokedBefore?: number;
}

function text(bytes: ArrayBuffer | Uint8Array): string {
  return dec.decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid base64url');
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

function randomToken(bytes = 32): string {
  return base64url(randomBytes(bytes));
}

function nowSeconds(now?: number): number {
  const value = now ?? Date.now();
  return Math.floor(value / SECOND);
}

export function constantTimeEqual(left: string | Uint8Array, right: string | Uint8Array): boolean {
  const a = typeof left === 'string' ? enc.encode(left) : left;
  const b = typeof right === 'string' ? enc.encode(right) : right;
  let difference = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) difference |= (a[i] ?? 0) ^ b[i]!;
  return difference === 0;
}

function sameOriginHttps(url: string): URL {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error('invalid callback URL'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash || parsed.search) {
    throw new Error('callback URL must be an exact HTTPS URL');
  }
  return parsed;
}

function clientConfigValue(config: AppleClientConfig): AppleClientConfig {
  const clean = {
    servicesId: config.servicesId.trim(),
    teamId: config.teamId.trim(),
    keyId: config.keyId.trim(),
    privateKey: config.privateKey.replace(/\\n/g, '\n').trim(),
    callbackUrl: sameOriginHttps(config.callbackUrl.trim()).href,
  };
  if (!clean.servicesId || clean.servicesId.length > 255) throw new Error('invalid Apple Services ID');
  if (!/^[A-Z0-9]{10}$/i.test(clean.teamId)) throw new Error('invalid Apple Team ID');
  if (!/^[A-Z0-9]{10}$/i.test(clean.keyId)) throw new Error('invalid Apple key ID');
  if (!clean.privateKey.includes('BEGIN PRIVATE KEY')) throw new Error('invalid Apple private key');
  return clean;
}

function configValue(config: AppleConfig): AppleConfig {
  const ownerSub = config.ownerSub.trim();
  if (!ownerSub || ownerSub.length > 512) throw new Error('invalid Apple owner subject');
  return { ...clientConfigValue(config), ownerSub };
}

function assertNonEmpty(value: string, name: string): void {
  if (!value) throw new Error(`${name} is required`);
}

/** Start a 10-minute Apple authorization code + PKCE transaction. Persist the returned expectations server-side. */
export function appleAuthorization(config: AppleConfig, now = Date.now()): AppleAuthorization {
  const c = configValue(config);
  const state = randomToken(24);
  const nonce = randomToken(32);
  const codeVerifier = randomToken(48);
  return {
    url: authorizeUrl(c, state, nonce, ''), // filled synchronously below after the Web Crypto digest
    state,
    nonce,
    codeVerifier,
    codeChallenge: '',
    expiresAt: Math.floor(now / SECOND) + 10 * 60,
  };
}

function authorizeUrl(config: AppleConfig, state: string, nonce: string, codeChallenge: string): string {
  const url = new URL(AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: config.servicesId,
    redirect_uri: config.callbackUrl,
    response_type: 'code',
    response_mode: 'form_post',
    state,
    nonce,
    ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: 'S256' } : {}),
  }).toString();
  return url.toString();
}

async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
}

/** Async variant that includes PKCE in the Apple authorization URL. */
export async function appleAuthorizationPkce(config: AppleConfig, now = Date.now()): Promise<AppleAuthorization> {
  const initial = appleAuthorization(config, now);
  const codeChallenge = await pkceChallenge(initial.codeVerifier);
  return { ...initial, codeChallenge, url: authorizeUrl(configValue(config), initial.state, initial.nonce, codeChallenge) };
}

function pemBytes(pem: string): Uint8Array {
  const raw = pem.replace(/-----BEGIN [^-]+-----/, '').replace(/-----END [^-]+-----/, '').replace(/\s+/g, '');
  return fromBase64url(raw.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
}

async function importAppleSigningKey(pem: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'pkcs8',
    pemBytes(pem) as BufferSource,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

/** Apple client secret: ES256 JWT, valid for at most six months. */
export async function appleClientSecret(config: AppleClientConfig, now = Date.now(), ttlSeconds = 180 * 24 * 3600): Promise<string> {
  const c = clientConfigValue(config);
  const issuedAt = nowSeconds(now);
  const expiresAt = issuedAt + Math.min(Math.max(ttlSeconds, 60), 180 * 24 * 3600);
  const header = base64url(enc.encode(JSON.stringify({ alg: 'ES256', kid: c.keyId })));
  const payload = base64url(enc.encode(JSON.stringify({
    iss: c.teamId,
    iat: issuedAt,
    exp: expiresAt,
    aud: APPLE_ISSUER,
    sub: c.servicesId,
  })));
  const unsigned = `${header}.${payload}`;
  const key = await importAppleSigningKey(c.privateKey);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned)));
  return `${unsigned}.${base64url(signature.length === 64 ? signature : derToJose(signature))}`;
}

function derToJose(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error('invalid Apple signature');
  let offset = 2;
  if (der[1]! & 0x80) offset = 2 + (der[1]! & 0x7f);
  const read = () => {
    if (der[offset] !== 0x02) throw new Error('invalid Apple signature');
    let bytes = der.slice(offset + 2, offset + 2 + der[offset + 1]!);
    offset += 2 + der[offset + 1]!;
    while (bytes.length > 32 && bytes[0] === 0) bytes = bytes.slice(1);
    if (bytes.length > 32) throw new Error('invalid Apple signature');
    const part = new Uint8Array(32);
    part.set(bytes, 32 - bytes.length);
    return part;
  };
  const output = new Uint8Array(64);
  output.set(read(), 0);
  output.set(read(), 32);
  return output;
}

function parseJwt(token: string): { header: Record<string, unknown>; payload: Record<string, unknown>; data: Uint8Array; signature: Uint8Array } {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('invalid Apple ID token');
  const header = JSON.parse(text(fromBase64url(parts[0]!)));
  const payload = JSON.parse(text(fromBase64url(parts[1]!)));
  if (!header || Array.isArray(header) || typeof header !== 'object' || !payload || Array.isArray(payload) || typeof payload !== 'object') {
    throw new Error('invalid Apple ID token');
  }
  return { header: header as Record<string, unknown>, payload: payload as Record<string, unknown>, data: enc.encode(`${parts[0]}.${parts[1]}`), signature: fromBase64url(parts[2]!) };
}

async function appleJwks(fetcher: Fetcher = fetch): Promise<AppleJwks> {
  const response = await fetcher(JWKS, { headers: { Accept: 'application/json' }, redirect: 'error' });
  if (!response.ok) throw new Error('Apple key fetch failed');
  const result = await response.json() as AppleJwks;
  if (!Array.isArray(result.keys)) throw new Error('invalid Apple keys');
  return result;
}

/** Verify Apple's RS256 ID token, including key signature, issuer, audience, nonce and all time claims. */
async function verifyAppleIdentityToken(
  token: string,
  servicesId: string,
  expectedNonce: string,
  ownerSub: string | null,
  options: { now?: number; fetcher?: Fetcher; jwks?: AppleJwks; skewSeconds?: number },
): Promise<AppleIdentity> {
  assertNonEmpty(expectedNonce, 'nonce');
  const parsed = parseJwt(token);
  if (parsed.header.alg !== 'RS256' || typeof parsed.header.kid !== 'string') throw new Error('invalid Apple token algorithm');
  const keys = options.jwks ?? await appleJwks(options.fetcher);
  const jwk = keys.keys.find((key) => key.kid === parsed.header.kid && key.kty === 'RSA' && key.use !== 'enc');
  if (!jwk || jwk.alg !== 'RS256') throw new Error('unknown Apple signing key');
  const key = await crypto.subtle.importKey('jwk', jwk as JsonWebKey, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, parsed.signature as BufferSource, parsed.data as BufferSource)) {
    throw new Error('invalid Apple token signature');
  }

  const claim = parsed.payload;
  const now = nowSeconds(options.now);
  const skew = options.skewSeconds ?? 60;
  const audience = Array.isArray(claim.aud) ? claim.aud : [claim.aud];
  if (claim.iss !== APPLE_ISSUER) throw new Error('invalid Apple token issuer');
  if (!audience.some((aud) => typeof aud === 'string' && constantTimeEqual(aud, servicesId.trim()))) {
    throw new Error('invalid Apple token audience');
  }
  if (typeof claim.nonce !== 'string' || !constantTimeEqual(claim.nonce, expectedNonce)) throw new Error('invalid Apple token nonce');
  if (typeof claim.sub !== 'string' || !claim.sub || claim.sub.length > 512) throw new Error('invalid Apple subject');
  if (ownerSub !== null && !constantTimeEqual(claim.sub, ownerSub.trim())) throw new Error('Apple subject is not allowed');
  if (typeof claim.exp !== 'number' || !Number.isInteger(claim.exp) || claim.exp <= now) throw new Error('Apple token expired');
  if (typeof claim.iat !== 'number' || !Number.isInteger(claim.iat) || claim.iat > now + skew) throw new Error('invalid Apple token issue time');
  if ('nbf' in claim && (typeof claim.nbf !== 'number' || claim.nbf > now + skew)) throw new Error('Apple token not active');

  return { sub: claim.sub, expiresAt: claim.exp };
}

export async function verifyAppleIdToken(
  token: string,
  config: Pick<AppleConfig, 'servicesId' | 'ownerSub'>,
  expectedNonce: string,
  options: { now?: number; fetcher?: Fetcher; jwks?: AppleJwks; skewSeconds?: number } = {},
): Promise<AppleIdentity> {
  if (!config.ownerSub.trim()) throw new Error('invalid Apple owner subject');
  return verifyAppleIdentityToken(token, config.servicesId, expectedNonce, config.ownerSub, options);
}

/** One-time bootstrap only: validates Apple identity but intentionally never issues a session. Not package-exported. */
export async function verifyAppleBootstrapIdToken(
  token: string,
  servicesId: string,
  expectedNonce: string,
  options: { now?: number; fetcher?: Fetcher; jwks?: AppleJwks; skewSeconds?: number } = {},
): Promise<AppleIdentity> {
  return verifyAppleIdentityToken(token, servicesId, expectedNonce, null, options);
}

/** Exchange one Apple code and return only the allowlisted stable owner identity. No token or claim is logged. */
export async function verifyAppleCallback(config: AppleConfig, callback: AppleCallback): Promise<AppleIdentity> {
  const c = configValue(config);
  if (!callback.code || callback.code.length > 4096) throw new Error('invalid Apple authorization code');
  if (!constantTimeEqual(callback.state, callback.expectedState)) throw new Error('invalid OAuth state');
  const clientSecret = await appleClientSecret(c, callback.now);
  const response = await (callback.fetcher ?? fetch)(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: c.servicesId,
      client_secret: clientSecret,
      code: callback.code,
      grant_type: 'authorization_code',
      redirect_uri: c.callbackUrl,
      code_verifier: callback.codeVerifier,
    }),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Apple code exchange failed');
  const body = await response.json() as { id_token?: unknown };
  if (typeof body.id_token !== 'string') throw new Error('Apple token response missing identity');
  return verifyAppleIdToken(body.id_token, c, callback.expectedNonce, {
    now: callback.now,
    fetcher: callback.fetcher,
    jwks: callback.jwks,
  });
}

async function sessionKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 32) throw new Error('session secret must contain at least 32 characters');
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(secret));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Authenticated-encrypted, opaque session token. AES-GCM's tag authenticates every field. */
export async function createSession(secret: string, input: SessionCreate): Promise<{ token: string; session: Session }> {
  const issuedAt = nowSeconds(input.now);
  if (!Number.isInteger(input.ttlSeconds) || input.ttlSeconds < 60 || input.ttlSeconds > 30 * 24 * 3600) {
    throw new Error('session TTL must be between 60 seconds and 30 days');
  }
  if (!input.sub || input.sub.length > 512) throw new Error('invalid session subject');
  const session: Session = {
    id: randomToken(24),
    sub: input.sub,
    issuedAt,
    expiresAt: issuedAt + input.ttlSeconds,
    csrf: randomToken(32),
  };
  const iv = randomBytes(12);
  const plaintext = enc.encode(JSON.stringify({ v: 1, ...session }));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode('starfield-session-v1') }, await sessionKey(secret), plaintext);
  return { token: `s1.${base64url(iv)}.${base64url(encrypted)}`, session };
}

/** Verify an opaque Starfield session and its exact owner allowlist; malformed or expired values return null. */
export async function verifySession(secret: string, token: string, policy: SessionVerify): Promise<Session | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 's1') return null;
    const iv = fromBase64url(parts[1]!);
    if (iv.length !== 12) return null;
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode('starfield-session-v1') },
      await sessionKey(secret),
      fromBase64url(parts[2]!) as BufferSource,
    );
    const value = JSON.parse(text(plaintext)) as Record<string, unknown>;
    if (value.v !== 1 || typeof value.id !== 'string' || typeof value.sub !== 'string' ||
      typeof value.csrf !== 'string' || typeof value.issuedAt !== 'number' || typeof value.expiresAt !== 'number') return null;
    if (!Number.isInteger(value.issuedAt) || !Number.isInteger(value.expiresAt) || value.expiresAt <= value.issuedAt) return null;
    if (value.id.length < 16 || value.csrf.length < 16 || value.sub.length > 512) return null;
    const now = nowSeconds(policy.now);
    if (value.expiresAt <= now || value.issuedAt > now + 60 || (policy.revokedBefore !== undefined && value.issuedAt < policy.revokedBefore)) return null;
    if (!constantTimeEqual(value.sub, policy.ownerSub.trim())) return null;
    return {
      id: value.id,
      sub: value.sub,
      issuedAt: value.issuedAt,
      expiresAt: value.expiresAt,
      csrf: value.csrf,
    };
  } catch {
    return null;
  }
}

/** Re-encrypt a valid session with a fresh nonce, ID and CSRF token without extending its absolute expiry. */
export async function rotateSession(secret: string, token: string, policy: SessionVerify): Promise<{ token: string; session: Session } | null> {
  const old = await verifySession(secret, token, policy);
  if (!old) return null;
  const created = await createSession(secret, { sub: old.sub, now: policy.now, ttlSeconds: Math.max(60, old.expiresAt - nowSeconds(policy.now)) });
  if (created.session.expiresAt > old.expiresAt) {
    throw new Error('session rotation extended expiry');
  }
  return created;
}
