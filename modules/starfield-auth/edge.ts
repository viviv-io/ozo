import {
  APPLE_ISSUER,
  appleClientSecret,
  constantTimeEqual,
  verifyAppleBootstrapIdToken,
  verifyAppleCallback as verifyCoreCallback,
  type AppleJwks,
  type Fetcher,
} from './auth';

const enc = new TextEncoder();
const dec = new TextDecoder();
const AUTHORIZE = `${APPLE_ISSUER}/auth/authorize`;

export interface AppleAuthorizationInput {
  clientId: string;
  redirectUri: string;
  sessionSecret: string;
  now?: number;
}

export interface AppleBootstrapAuthorizationInput extends AppleAuthorizationInput {
  bootstrapPassword: string;
  bootstrapHash: string;
}

export interface AppleCallbackInput {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
  ownerSubject: string;
  sessionSecret: string;
  redirectUri: string;
  transactionCookie: string;
  code: string;
  state: string;
  now?: number;
  fetcher?: Fetcher;
  jwks?: AppleJwks;
}

export type AppleBootstrapInput = Omit<AppleCallbackInput, 'ownerSubject'>;

export type AppleBootstrapStage =
  | 'transaction_decrypt'
  | 'client_secret_sign'
  | 'apple_exchange'
  | 'id_token_missing'
  | 'apple_token_verify';

export class StarfieldAuthStageError extends Error {
  constructor(
    readonly stage: AppleBootstrapStage,
    options?: ErrorOptions,
  ) {
    super(stage, options);
    this.name = 'StarfieldAuthStageError';
  }
}

export interface AppleKeyPreflightInput {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
  now?: number;
}

export interface AppleSessionSealInput {
  sessionSecret: string;
  subject: string;
  ownerSubject: string;
  csrfToken: string;
  issuedAt?: number;
  expiresInSeconds?: number;
  now?: number;
}

export interface AppleSessionOpenInput {
  sessionSecret: string;
  cookieValue: string;
  ownerSubject: string;
  now?: number;
  revokedBefore?: number;
}

export interface AppleSessionRotateInput extends AppleSessionOpenInput {
  csrfToken: string;
}

interface Transaction {
  v: 1;
  purpose: 'login' | 'bootstrap';
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  verifier: string;
  expiresAt: number;
}

function required(value: string, label: string, max = 8192): string {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean || clean.length > max) throw new Error(`${label} is required`);
  return clean;
}

function secret(value: string): string {
  const clean = required(value, 'session secret');
  if (clean.length < 32) throw new Error('session secret must contain at least 32 characters');
  return clean;
}

function callbackUrl(value: string): string {
  const parsed = new URL(required(value, 'redirect URI', 2048));
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('redirect URI must be an exact HTTPS URL');
  }
  return parsed.href;
}

function unix(now?: number): number {
  return Math.floor((now ?? Date.now()) / 1000);
}

function b64(value: ArrayBuffer | Uint8Array): string {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid opaque token');
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function random(length: number): string {
  return b64(crypto.getRandomValues(new Uint8Array(length)));
}

async function bootstrapPasswordMatches(password: string, expected: string): Promise<boolean> {
  const clean = required(password, 'bootstrap password', 1024);
  const hash = required(expected, 'bootstrap hash', 1024);
  if (clean.length < 32 || !/^[A-Za-z0-9_-]{43}$/.test(hash)) return false;
  return constantTimeEqual(b64(await crypto.subtle.digest('SHA-256', enc.encode(clean))), hash);
}

async function keyFor(sessionSecret: string, purpose: 'transaction' | 'session'): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(`${purpose}\0${secret(sessionSecret)}`));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(sessionSecret: string, purpose: 'transaction' | 'session', payload: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode(`starfield-${purpose}-v1`) },
    await keyFor(sessionSecret, purpose),
    enc.encode(JSON.stringify(payload)),
  );
  return `${purpose === 'transaction' ? 't1' : 's1'}.${b64(iv)}.${b64(ciphertext)}`;
}

async function open(sessionSecret: string, purpose: 'transaction' | 'session', value: string): Promise<Record<string, unknown>> {
  const parts = value.split('.');
  if (parts.length !== 3 || parts[0] !== (purpose === 'transaction' ? 't1' : 's1')) throw new Error('invalid opaque token');
  const iv = unb64(parts[1]!);
  if (iv.length !== 12) throw new Error('invalid opaque token');
  const plaintext = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: enc.encode(`starfield-${purpose}-v1`) as BufferSource,
    },
    await keyFor(sessionSecret, purpose),
    unb64(parts[2]!) as BufferSource,
  );
  const parsed = JSON.parse(dec.decode(plaintext));
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('invalid opaque token');
  return parsed as Record<string, unknown>;
}

/** One-time Apple OAuth transaction. Its opaque cookie binds state, nonce and the PKCE verifier. */
async function createAuthorization(
  input: AppleAuthorizationInput,
  purpose: Transaction['purpose'],
): Promise<{ url: string; transactionCookie: string }> {
  const clientId = required(input.clientId, 'client ID', 255);
  const redirectUri = callbackUrl(input.redirectUri);
  const state = random(24);
  const nonce = random(32);
  const verifier = random(48);
  const challenge = b64(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const transaction: Transaction = {
    v: 1,
    purpose,
    clientId,
    redirectUri,
    state,
    nonce,
    verifier,
    expiresAt: unix(input.now) + 10 * 60,
  };
  const url = new URL(AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    response_mode: 'form_post',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  return { url: url.toString(), transactionCookie: await seal(input.sessionSecret, 'transaction', transaction) };
}

export function createAppleAuthorization(input: AppleAuthorizationInput): Promise<{ url: string; transactionCookie: string }> {
  return createAuthorization(input, 'login');
}

/** Verify the one-time bootstrap password before redirect and bind only a purpose flag in the transaction. */
export async function createAppleBootstrapAuthorization(
  input: AppleBootstrapAuthorizationInput,
): Promise<{ url: string; transactionCookie: string }> {
  if (!await bootstrapPasswordMatches(input.bootstrapPassword, input.bootstrapHash)) {
    throw new Error('invalid bootstrap password');
  }
  return createAuthorization(input, 'bootstrap');
}

/** Local-only proof that Apple client-secret signing works with this exact runtime key. */
export async function preflightAppleKey(
  input: AppleKeyPreflightInput,
): Promise<void> {
  let clientSecret: string;
  try {
    clientSecret = await appleClientSecret({
      servicesId: required(input.clientId, 'client ID', 255),
      teamId: required(input.teamId, 'team ID', 32),
      keyId: required(input.keyId, 'key ID', 32),
      privateKey: required(input.privateKey.replace(/\\n/g, '\n'), 'Apple private key', 32_768),
      callbackUrl: 'https://appleid.apple.com',
    }, input.now);
  } catch (cause) {
    throw new StarfieldAuthStageError('client_secret_sign', { cause });
  }
  if (clientSecret.split('.').length !== 3) {
    throw new StarfieldAuthStageError('client_secret_sign');
  }
}

/** Verify state, transaction expiry, PKCE, Apple token signature/claims and the exact stable owner subject. */
export async function verifyAppleCallback(input: AppleCallbackInput): Promise<{ subject: string; nonce: string }> {
  const clientId = required(input.clientId, 'client ID', 255);
  const redirectUri = callbackUrl(input.redirectUri);
  const ownerSubject = required(input.ownerSubject, 'owner subject', 512);
  const state = required(input.state, 'OAuth state', 1024);
  const code = required(input.code, 'authorization code', 4096);
  const parsed = await open(input.sessionSecret, 'transaction', required(input.transactionCookie, 'transaction cookie'));
  if (parsed.v !== 1 || parsed.purpose !== 'login' || typeof parsed.clientId !== 'string' || typeof parsed.redirectUri !== 'string' ||
    typeof parsed.state !== 'string' || typeof parsed.nonce !== 'string' || typeof parsed.verifier !== 'string' ||
    typeof parsed.expiresAt !== 'number') throw new Error('invalid OAuth transaction');
  if (!constantTimeEqual(parsed.clientId, clientId) || parsed.redirectUri !== redirectUri ||
    !constantTimeEqual(parsed.state, state) || parsed.expiresAt <= unix(input.now)) throw new Error('invalid OAuth transaction');
  const identity = await verifyCoreCallback({
    servicesId: clientId,
    teamId: required(input.teamId, 'team ID', 32),
    keyId: required(input.keyId, 'key ID', 32),
    privateKey: required(input.privateKey.replace(/\\n/g, '\n'), 'Apple private key', 32_768),
    ownerSub: ownerSubject,
    callbackUrl: redirectUri,
  }, {
    code,
    state,
    expectedState: parsed.state,
    expectedNonce: parsed.nonce,
    codeVerifier: parsed.verifier,
    now: input.now,
    fetcher: input.fetcher,
    jwks: input.jwks,
  });
  if (!constantTimeEqual(identity.sub, ownerSubject)) throw new Error('Apple subject is not allowed');
  return { subject: identity.sub, nonce: parsed.nonce };
}

/** One-time owner bootstrap. The Pages route must expose it only while no owner subject is configured. */
export async function verifyAppleBootstrap(input: AppleBootstrapInput): Promise<{ subject: string; nonce: string }> {
  const clientId = required(input.clientId, 'client ID', 255);
  const redirectUri = callbackUrl(input.redirectUri);
  const state = required(input.state, 'OAuth state', 1024);
  const code = required(input.code, 'authorization code', 4096);
  let parsed: Record<string, unknown>;
  try {
    parsed = await open(input.sessionSecret, 'transaction', required(input.transactionCookie, 'transaction cookie'));
  } catch (cause) {
    throw new StarfieldAuthStageError('transaction_decrypt', { cause });
  }
  if (parsed.v !== 1 || parsed.purpose !== 'bootstrap' || typeof parsed.clientId !== 'string' || typeof parsed.redirectUri !== 'string' ||
    typeof parsed.state !== 'string' || typeof parsed.nonce !== 'string' || typeof parsed.verifier !== 'string' ||
    typeof parsed.expiresAt !== 'number') throw new Error('invalid OAuth transaction');
  if (!constantTimeEqual(parsed.clientId, clientId) || parsed.redirectUri !== redirectUri ||
    !constantTimeEqual(parsed.state, state) || parsed.expiresAt <= unix(input.now)) throw new Error('invalid OAuth transaction');
  const privateKey = required(input.privateKey.replace(/\\n/g, '\n'), 'Apple private key', 32_768);
  let clientSecret: string;
  try {
    clientSecret = await appleClientSecret({
      servicesId: clientId,
      teamId: required(input.teamId, 'team ID', 32),
      keyId: required(input.keyId, 'key ID', 32),
      privateKey,
      callbackUrl: redirectUri,
    }, input.now);
  } catch (cause) {
    throw new StarfieldAuthStageError('client_secret_sign', { cause });
  }
  let response: Response;
  try {
    response = await (input.fetcher ?? fetch)(`${APPLE_ISSUER}/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code_verifier: parsed.verifier,
      }),
      redirect: 'error',
    });
  } catch (cause) {
    throw new StarfieldAuthStageError('apple_exchange', { cause });
  }
  if (!response.ok) throw new StarfieldAuthStageError('apple_exchange');
  const token = await response.json() as { id_token?: unknown };
  if (typeof token.id_token !== 'string') throw new StarfieldAuthStageError('id_token_missing');
  let identity: { sub: string };
  try {
    identity = await verifyAppleBootstrapIdToken(token.id_token, clientId, parsed.nonce, {
      now: input.now,
      fetcher: input.fetcher,
      jwks: input.jwks,
    });
  } catch (cause) {
    throw new StarfieldAuthStageError('apple_token_verify', { cause });
  }
  return { subject: identity.sub, nonce: parsed.nonce };
}

/** Seal the owner session and CSRF token in an opaque AEAD cookie value. */
export async function sealAppleSession(input: AppleSessionSealInput): Promise<{ cookieValue: string; expiresAt: number }> {
  const subject = required(input.subject, 'subject', 512);
  const ownerSubject = required(input.ownerSubject, 'owner subject', 512);
  if (!constantTimeEqual(subject, ownerSubject)) throw new Error('Apple subject is not allowed');
  const csrfToken = required(input.csrfToken, 'CSRF token', 4096);
  const issuedAt = input.issuedAt ?? unix(input.now);
  const ttl = input.expiresInSeconds ?? 12 * 3600;
  if (!Number.isInteger(issuedAt) || issuedAt > unix(input.now) + 60 || !Number.isInteger(ttl) || ttl < 60 || ttl > 30 * 24 * 3600) {
    throw new Error('invalid session lifetime');
  }
  const expiresAt = issuedAt + ttl;
  const cookieValue = await seal(input.sessionSecret, 'session', {
    v: 1,
    id: random(24),
    subject,
    issuedAt,
    expiresAt,
    csrfToken,
  });
  return { cookieValue, expiresAt };
}

/** Open an opaque session, checking expiry, future issuance, global revocation boundary and exact owner subject. */
export async function openAppleSession(input: AppleSessionOpenInput): Promise<{ subject: string; expiresAt: number; csrfToken: string }> {
  const ownerSubject = required(input.ownerSubject, 'owner subject', 512);
  const value = await open(input.sessionSecret, 'session', required(input.cookieValue, 'session cookie'));
  if (value.v !== 1 || typeof value.subject !== 'string' || typeof value.expiresAt !== 'number' ||
    typeof value.issuedAt !== 'number' || typeof value.csrfToken !== 'string') throw new Error('invalid session');
  const now = unix(input.now);
  if (!Number.isInteger(value.expiresAt) || !Number.isInteger(value.issuedAt) || value.issuedAt > now + 60 ||
    value.expiresAt <= now || value.expiresAt <= value.issuedAt ||
    (input.revokedBefore !== undefined && value.issuedAt < input.revokedBefore) ||
    !constantTimeEqual(value.subject, ownerSubject)) throw new Error('invalid session');
  return { subject: value.subject, expiresAt: value.expiresAt, csrfToken: value.csrfToken };
}

/** Rotate the cookie nonce, CSRF token and session ID without extending the original absolute expiry. */
export async function rotateAppleSession(input: AppleSessionRotateInput): Promise<{ cookieValue: string; expiresAt: number }> {
  const current = await openAppleSession(input);
  const now = unix(input.now);
  const remaining = current.expiresAt - now;
  if (remaining < 60) throw new Error('session expires too soon to rotate');
  return sealAppleSession({
    sessionSecret: input.sessionSecret,
    subject: current.subject,
    ownerSubject: input.ownerSubject,
    csrfToken: input.csrfToken,
    issuedAt: now,
    expiresInSeconds: remaining,
    now: input.now,
  });
}
