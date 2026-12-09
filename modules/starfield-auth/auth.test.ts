import { describe, expect, test } from 'bun:test';
import {
  APPLE_ISSUER,
  appleClientSecret,
  verifyAppleIdToken,
  type AppleJwks,
  type Fetcher,
} from './auth';
import {
  createAppleAuthorization,
  createAppleBootstrapAuthorization,
  openAppleSession,
  rotateAppleSession,
  sealAppleSession,
  verifyAppleBootstrap,
  preflightAppleKey,
  verifyAppleCallback,
} from './edge';

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value instanceof Uint8Array ? value : new Uint8Array(value))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sessionSecret = 'a sufficiently long test-only session secret';
const owner = '000000.unit-test-owner.opaque';
const other = '000000.some-other-owner.opaque';
const now = 1_900_000_000_000;
const servicesId = 'io.viviv.starfield.test';
const callbackUrl = 'https://starfield.example/__auth/callback';
const teamId = ['TEAM', 'ID', '1234'].join('');
const keyId = ['KEY', 'ID', '12345'].join('');

const ecdsa = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
const pkcs8 = await crypto.subtle.exportKey('pkcs8', ecdsa.privateKey);
const pemLabel = ['PRIVATE', 'KEY'].join(' ');
const privateKey = `-----${['BEGIN', pemLabel].join(' ')}-----\n${b64(pkcs8).replace(/-/g, '+').replace(/_/g, '/')}\n-----${['END', pemLabel].join(' ')}-----`;

const rsa = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify'],
) as CryptoKeyPair;
const publicJwk = await crypto.subtle.exportKey('jwk', rsa.publicKey);
const jwks: AppleJwks = {
  keys: [{
    kty: 'RSA',
    kid: 'test-key',
    use: 'sig',
    alg: 'RS256',
    n: publicJwk.n!,
    e: publicJwk.e!,
  }],
};

async function idToken(claims: Record<string, unknown> = {}, nonce = 'expected-nonce', alg = 'RS256'): Promise<string> {
  const header = b64(enc.encode(JSON.stringify({ alg, kid: 'test-key', typ: 'JWT' })));
  const nowSeconds = Math.floor(now / 1000);
  const payload = b64(enc.encode(JSON.stringify({
    iss: APPLE_ISSUER,
    aud: servicesId,
    sub: owner,
    nonce,
    iat: nowSeconds,
    exp: nowSeconds + 300,
    ...claims,
  })));
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', rsa.privateKey, enc.encode(unsigned)))}`;
}

async function callbackFlow(nonce = 'expected-nonce', state = '') {
  const authorization = await createAppleAuthorization({
    clientId: servicesId,
    redirectUri: callbackUrl,
    sessionSecret,
    now,
  });
  const params = new URL(authorization.url).searchParams;
  const token = await idToken({}, nonce || params.get('nonce')!);
  let tokenBody = '';
  const fetcher: Fetcher = async (input, init) => {
    expect(String(input)).toBe(`${APPLE_ISSUER}/auth/token`);
    tokenBody = String(init?.body);
    return Response.json({ id_token: token });
  };
  return {
    authorization,
    state: state || params.get('state')!,
    result: () => verifyAppleCallback({
      clientId: servicesId,
      teamId,
      keyId,
      privateKey,
      ownerSubject: owner,
      sessionSecret,
      redirectUri: callbackUrl,
      transactionCookie: authorization.transactionCookie,
      code: 'one-time-code',
      state: state || params.get('state')!,
      now,
      fetcher,
      jwks,
    }),
    tokenBody: () => tokenBody,
  };
}

describe('Apple OAuth transaction', () => {
  test('binds state, nonce and PKCE in one opaque encrypted transaction cookie', async () => {
    const authorization = await createAppleAuthorization({
      clientId: servicesId,
      redirectUri: callbackUrl,
      sessionSecret,
      now,
    });
    const url = new URL(authorization.url);
    expect(url.origin).toBe(APPLE_ISSUER);
    expect(url.searchParams.get('response_mode')).toBe('form_post');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')!.length).toBeGreaterThan(30);
    expect(url.searchParams.get('nonce')!.length).toBeGreaterThan(40);
    expect(url.searchParams.get('code_challenge')!.length).toBeGreaterThan(40);
    expect(authorization.transactionCookie).toMatch(/^t1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(authorization.transactionCookie).not.toContain(url.searchParams.get('state')!);
    expect(authorization.transactionCookie).not.toContain(servicesId);
    expect(authorization.url).not.toContain(sessionSecret);
  });

  test('rejects state tampering before exchanging the code', async () => {
    const authorization = await createAppleAuthorization({
      clientId: servicesId,
      redirectUri: callbackUrl,
      sessionSecret,
      now,
    });
    let fetched = false;
    await expect(verifyAppleCallback({
      clientId: servicesId,
      teamId,
      keyId,
      privateKey,
      ownerSubject: owner,
      sessionSecret,
      redirectUri: callbackUrl,
      transactionCookie: authorization.transactionCookie,
      code: 'one-time-code',
      state: 'wrong-state',
      now,
      fetcher: async () => { fetched = true; return Response.json({}); },
      jwks,
    })).rejects.toThrow('transaction');
    expect(fetched).toBe(false);
  });

  test('exchanges a one-time code and verifies the Apple token, nonce and owner', async () => {
    const auth = await callbackFlow();
    // The callback helper signed a token before learning the generated nonce, so build it with that nonce.
    const params = new URL(auth.authorization.url).searchParams;
    const nonce = params.get('nonce')!;
    const token = await idToken({}, nonce);
    const bodies: string[] = [];
    const result = await verifyAppleCallback({
      clientId: servicesId,
      teamId,
      keyId,
      privateKey,
      ownerSubject: owner,
      sessionSecret,
      redirectUri: callbackUrl,
      transactionCookie: auth.authorization.transactionCookie,
      code: 'one-time-code',
      state: params.get('state')!,
      now,
      fetcher: async (_input, init) => {
        bodies.push(String(init?.body));
        return Response.json({ id_token: token });
      },
      jwks,
    });
    expect(result.subject).toBe(owner);
    expect(result.nonce).toBe(nonce);
    const posted = new URLSearchParams(bodies[0]!);
    expect(posted.get('code')).toBe('one-time-code');
    expect(posted.get('code_verifier')!.length).toBeGreaterThan(50);
    expect(posted.get('redirect_uri')).toBe(callbackUrl);
    expect(posted.get('client_secret')).toMatch(/^[^.]+\.[^.]+\.[^.]+$/);
  });

  test('expires the transaction and rejects a tampered opaque cookie', async () => {
    const auth = await createAppleAuthorization({
      clientId: servicesId,
      redirectUri: callbackUrl,
      sessionSecret,
      now,
    });
    const state = new URL(auth.url).searchParams.get('state')!;
    const call = (transactionCookie: string, at: number) => verifyAppleCallback({
      clientId: servicesId,
      teamId,
      keyId,
      privateKey,
      ownerSubject: owner,
      sessionSecret,
      redirectUri: callbackUrl,
      transactionCookie,
      code: 'code',
      state,
      now: at,
      fetcher: async () => Response.json({ id_token: 'unused' }),
      jwks,
    });
    await expect(call(auth.transactionCookie, now + 10 * 60 * 1000 + 1)).rejects.toThrow();
    const [a, b, c] = auth.transactionCookie.split('.');
    const tampered = `${a}.${b}.${(c![0] === 'A' ? 'B' : 'A')}${c!.slice(1)}`;
    await expect(call(tampered, now)).rejects.toThrow();
  });

  test('one-time bootstrap verifies a password and Apple token without issuing a session', async () => {
    const phrase = 'a-random-bootstrap-password-for-tests-only';
    const hash = b64(await crypto.subtle.digest('SHA-256', enc.encode(phrase)));
    await expect(createAppleBootstrapAuthorization({
      clientId: servicesId,
      redirectUri: callbackUrl,
      sessionSecret,
      bootstrapPassword: 'wrong',
      bootstrapHash: hash,
      now,
    })).rejects.toThrow('bootstrap');
    const auth = await createAppleBootstrapAuthorization({
      clientId: servicesId,
      redirectUri: callbackUrl,
      sessionSecret,
      bootstrapPassword: phrase,
      bootstrapHash: hash,
      now,
    });
    const params = new URL(auth.url).searchParams;
    const nonce = params.get('nonce')!;
    const token = await idToken({}, nonce);
    const result = await verifyAppleBootstrap({
      clientId: servicesId,
      teamId,
      keyId,
      privateKey,
      sessionSecret,
      redirectUri: callbackUrl,
      transactionCookie: auth.transactionCookie,
      code: 'one-time-code',
      state: params.get('state')!,
      now,
      fetcher: async () => Response.json({ id_token: token }),
      jwks,
    });
    expect(result).toEqual({ subject: owner, nonce });
    expect(auth.transactionCookie).not.toContain(phrase);
    expect(auth.transactionCookie).not.toContain(hash);
  });
});

describe('Apple token and client-secret validation', () => {
  test('preflights the configured Apple key with the runtime client-secret signer', async () => {
    await expect(preflightAppleKey({
      clientId: servicesId,
      teamId,
      keyId,
      privateKey,
    })).resolves.toBeUndefined();
    await expect(preflightAppleKey({
      clientId: servicesId,
      teamId,
      keyId,
      privateKey: 'not a key',
    })).rejects.toMatchObject({
      name: 'StarfieldAuthStageError',
      stage: 'client_secret_sign',
    });
  });

  test('client secret is ES256 and carries the exact Apple issuer, Services ID and Team ID', async () => {
    const token = await appleClientSecret({
      servicesId,
      teamId,
      keyId,
      privateKey,
      callbackUrl,
    }, now, 3600);
    const [header, payload, signature] = token.split('.');
    expect(JSON.parse(dec.decode(Uint8Array.from(atob(header!.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))))).toEqual({
      alg: 'ES256',
      kid: keyId,
    });
    const claims = JSON.parse(dec.decode(Uint8Array.from(atob(payload!.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    expect(claims.iss).toBe(teamId);
    expect(claims.aud).toBe(APPLE_ISSUER);
    expect(claims.sub).toBe(servicesId);
    expect(claims.exp - claims.iat).toBe(3600);
    expect(signature!.length).toBeGreaterThan(80);
  });

  test('accepts only the right signed token algorithm, issuer, audience, nonce, expiry and owner subject', async () => {
    const good = await idToken();
    await expect(verifyAppleIdToken(good, { servicesId, ownerSub: owner }, 'expected-nonce', { now, jwks })).resolves.toEqual({
      sub: owner,
      expiresAt: Math.floor(now / 1000) + 300,
    });
    const bad = [
      idToken({ iss: 'https://evil.example' }),
      idToken({ aud: 'another.client' }),
      idToken({ exp: Math.floor(now / 1000) - 1 }),
      idToken({ iat: Math.floor(now / 1000) + 301 }),
      idToken({}, 'wrong-nonce'),
      idToken({ sub: other }),
      idToken({}, 'expected-nonce', 'HS256'),
    ];
    for (const token of await Promise.all(bad)) {
      await expect(verifyAppleIdToken(token, { servicesId, ownerSub: owner }, 'expected-nonce', { now, jwks })).rejects.toThrow();
    }
  });

  test('rejects a valid signature from an unknown Apple key', async () => {
    await expect(verifyAppleIdToken(await idToken(), { servicesId, ownerSub: owner }, 'expected-nonce', {
      now,
      jwks: { keys: [] },
    })).rejects.toThrow('unknown Apple signing key');
  });
});

describe('opaque owner sessions', () => {
  test('stores no plaintext subject or CSRF token and round-trips the allowlisted owner', async () => {
    const sealed = await sealAppleSession({
      sessionSecret,
      subject: owner,
      ownerSubject: owner,
      csrfToken: 'csrf-token-for-this-test-session',
      now,
      expiresInSeconds: 3600,
    });
    expect(sealed.cookieValue).toMatch(/^s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(sealed.cookieValue).not.toContain(owner);
    expect(sealed.cookieValue).not.toContain('csrf-token');
    const opened = await openAppleSession({
      sessionSecret,
      cookieValue: sealed.cookieValue,
      ownerSubject: owner,
      now: now + 1000,
    });
    expect(opened).toEqual({
      subject: owner,
      expiresAt: Math.floor(now / 1000) + 3600,
      csrfToken: 'csrf-token-for-this-test-session',
    });
  });

  test('rejects another owner, expiry, revocation boundary, malformed values and wrong secrets', async () => {
    const sealed = await sealAppleSession({
      sessionSecret,
      subject: owner,
      ownerSubject: owner,
      csrfToken: 'csrf-token-for-this-test-session',
      now,
      expiresInSeconds: 60,
    });
    await expect(openAppleSession({ sessionSecret, cookieValue: sealed.cookieValue, ownerSubject: other, now })).rejects.toThrow();
    await expect(openAppleSession({ sessionSecret, cookieValue: sealed.cookieValue, ownerSubject: owner, now: now + 60_001 })).rejects.toThrow();
    await expect(openAppleSession({ sessionSecret: sessionSecret + '-other', cookieValue: sealed.cookieValue, ownerSubject: owner, now })).rejects.toThrow();
    await expect(openAppleSession({ sessionSecret, cookieValue: sealed.cookieValue, ownerSubject: owner, now, revokedBefore: Math.floor(now / 1000) + 1 })).rejects.toThrow();
    await expect(openAppleSession({ sessionSecret, cookieValue: 'not-a-cookie', ownerSubject: owner, now })).rejects.toThrow();
    await expect(sealAppleSession({
      sessionSecret,
      subject: other,
      ownerSubject: owner,
      csrfToken: 'csrf',
      now,
    })).rejects.toThrow('not allowed');
  });

  test('rotation refreshes the opaque value and CSRF token without extending absolute expiry', async () => {
    const first = await sealAppleSession({
      sessionSecret,
      subject: owner,
      ownerSubject: owner,
      csrfToken: 'first-csrf-token-long-enough',
      now,
      expiresInSeconds: 1800,
    });
    const second = await rotateAppleSession({
      sessionSecret,
      cookieValue: first.cookieValue,
      ownerSubject: owner,
      csrfToken: 'second-csrf-token-long-enough',
      now: now + 600_000,
    });
    expect(second.cookieValue).not.toBe(first.cookieValue);
    expect(second.expiresAt).toBe(first.expiresAt);
    expect((await openAppleSession({
      sessionSecret,
      cookieValue: second.cookieValue,
      ownerSubject: owner,
      now: now + 600_000,
    })).csrfToken).toBe('second-csrf-token-long-enough');
  });
});

test('fails closed for blank or malformed deployment inputs', async () => {
  await expect(createAppleAuthorization({ clientId: '', redirectUri: callbackUrl, sessionSecret })).rejects.toThrow();
  await expect(createAppleAuthorization({ clientId: servicesId, redirectUri: 'http://starfield.example/callback', sessionSecret })).rejects.toThrow();
  await expect(createAppleAuthorization({ clientId: servicesId, redirectUri: callbackUrl, sessionSecret: 'short' })).rejects.toThrow();
  await expect(sealAppleSession({ sessionSecret, subject: owner, ownerSubject: owner, csrfToken: '', now })).rejects.toThrow();
});
