# Starfield Apple authentication

This edge-safe Ozo contract is shared by the separate `viviv-io/starfield` Cloudflare Pages project. It is pure
ESM/TypeScript and uses only Web Crypto, `fetch`, `Request`, and `Response`.

```ts
import {
  createAppleAuthorization,
  createAppleBootstrapAuthorization,
  verifyAppleCallback,
  verifyAppleBootstrap,
  sealAppleSession,
  openAppleSession,
  rotateAppleSession,
} from 'ozo/modules/starfield-auth';
```

The package remains named `ozo`. For trusted local Ozo development, `ozo/modules/starfield-auth/edge` is the edge-only
source import. Public Starfield deployments must not install that private Git repository.

## Deployable artifact

Run `bun run auth:starfield` after a source change. It writes one self-contained ESM artifact plus a matching declaration
under `modules/starfield-auth/generated/`. The JavaScript has **no imports**. `manifest.json` gives its immutable
content-addressed version, full SHA-256 and exact declaration hash.

For the public Starfield repository, copy the two named files into its own source tree and commit them with the
manifest version. Import the relative JavaScript artifact; do not install Ozo from GitHub and do not depend on this
machine's checkout or credentials. A Starfield build test must:

1. read the committed `manifest.json`;
2. verify the JavaScript's SHA-256 against `sha256`;
3. verify the declaration against `declarationsSha256`;
4. refuse an unpinned `edge.js`, mutable remote URL, or private package fetch.

Any source change produces a new content-addressed filename. Retain the old Starfield-pinned file until the Starfield
change moves to the new immutable version, then remove it in that repository.

## Security boundary

Apple OIDC runs in a Cloudflare Pages Function before private Starfield assets are served. Cloudflare Access is not used
as the final owner decision: the Pages function receives Apple's pairwise `sub` and this module validates it against
the one configured stable subject.

Ozo's Bun server stays bound to loopback. Tailscale remains a separate, opt-in owner-device path. The Starfield Pages
project must never proxy `/api`, WebSockets, loopback addresses, a tailnet host, SSH, or command mutations to Ozo.
Only an explicitly public or Cloudflare-hosted operation may pass after authentication. Unsupported private Ozo
operations return `401`, `404`, or `501`, never a local proxy.

Authenticate before `next()` returns any private response. Keep protected responses `private, no-store` and
`noindex, nofollow`.

## Contract

- `createAppleAuthorization({ clientId, redirectUri, sessionSecret, now? })` returns an Apple URL and an opaque
  10-minute transaction cookie. AES-GCM protects the client ID, redirect URI, state, nonce, and PKCE S256 verifier.
  Apple uses `response_mode=form_post`, so the authorization code is not placed in a browser URL.
- `createAppleBootstrapAuthorization({ clientId, redirectUri, sessionSecret, bootstrapPassword, bootstrapHash,
  now? })` checks the one-time bootstrap password before redirect and marks the encrypted transaction for bootstrap.
  The password/hash are not stored in the transaction and do not cross the Apple redirect.
- `verifyAppleCallback({ clientId, teamId, keyId, privateKey, ownerSubject, sessionSecret, redirectUri,
  transactionCookie, code, state, now? })` decrypts the transaction and checks state/expiry; creates an ES256 Apple
  client-secret JWT; exchanges the one-time code; verifies Apple's RS256 ID-token signature, issuer, audience, nonce,
  issue time, and expiration; then checks the exact owner `sub`. It returns only `{ subject, nonce }`.
- `verifyAppleBootstrap({ clientId, teamId, keyId, privateKey, sessionSecret, redirectUri, transactionCookie, code,
  state, now? })` accepts only a transaction created by the bootstrap function, validates the same Apple callback,
  and returns the `sub` without issuing a session. It cannot accept an ordinary login transaction. The Pages route
  must not exist while `APPLE_OWNER_SUB` is configured.
- `sealAppleSession({ sessionSecret, subject, ownerSubject, issuedAt?, expiresInSeconds?, csrfToken, now? })`
  checks the exact owner and returns an opaque cookie value.
- `openAppleSession({ sessionSecret, cookieValue, ownerSubject, now?, revokedBefore? })` checks encryption integrity,
  issue/expiry times, revocation boundary, and exact owner.
- `rotateAppleSession({ sessionSecret, cookieValue, ownerSubject, csrfToken, now?, revokedBefore? })` rotates the
  encryption nonce, session ID, and CSRF token without extending the original absolute expiry.

All required strings fail closed. The module does not log secrets, codes, tokens, claims, or subjects. The Apple client
secret is ES256; Apple ID-token signatures are RS256. This distinction is deliberate.

## Pages responsibilities

1. Transaction cookie: `__Host-starfield-txn=<opaque>; Path=/; HttpOnly; Secure; SameSite=None`, maximum 10 minutes.
   `SameSite=None` is only for Apple's cross-site form-post callback.
2. Session cookie: `__Host-starfield=<opaque>; Path=/; HttpOnly; Secure; SameSite=Lax`; rotate before the chosen age
   threshold without extending expiry, and expire it on logout.
3. Accept only `https://appleid.apple.com` as the form-post callback origin. Other mutations must have the exact
   application `Origin`, must not be `Sec-Fetch-Site: cross-site`, and must carry the exact session CSRF value in
   `X-Starfield-CSRF`.
4. Redirect unauthenticated HTML navigation to login. Private API or asset requests return `401`. Missing/unusable
   auth configuration returns `503`, and no private response is served.
5. Never put Apple codes, ID tokens, session values, private keys, or subjects in URLs, localStorage, analytics, logs,
   errors, commits, tests, or reports. The allowlist is a stable Apple `sub`, never an email, name, or domain.
6. Rotating `AUTH_SESSION_SECRET` revokes all sessions. `revokedBefore` revokes sessions issued before a Unix-second
   boundary. Deleting a cookie logs out only that browser; per-session revocation requires a server-side denylist or
   session store.

## Blank setup checklist

Do not fill secrets in this file, screenshots, pull requests, shell history, or committed Pages configuration.

### Apple Developer

- [ ] Services ID identifier: `________________________________`
- [ ] Enable **Sign in with Apple** for that Services ID.
- [ ] Add and verify the intended app/domain through Apple's current domain-verification flow.
- [ ] Return URL: `https://starfield.viviv.io/__auth/callback` (use the actual deployed callback route if different).
- [ ] Team ID: store only in deployment configuration.
- [ ] Create a Sign in with Apple key. Key ID: `________________________________`
- [ ] Download the `.p8` PKCS#8 private key once, store it only in the deployment secret store, and remove the local
  working copy under the owner's key policy.

### Cloudflare Pages and domain

- [ ] Confirm the Pages project/custom domain is `viviv-io/starfield`, not an Ozo or station project.
- [ ] Bind `starfield.viviv.io`, provision TLS, and protect every preview/custom hostname that can serve private data.
- [ ] Install the Starfield `functions/_middleware.ts` before the complete protected surface.
- [ ] Verify no Function, Worker route, `_redirects`, service binding, Tunnel, or fallback forwards Ozo/loopback/tailnet
  traffic.
- [ ] Verify unsupported operations are answered locally with no forwarding.
- [ ] Verify all protected responses are private/non-indexable and run foreign-origin, unauthenticated, callback, logout,
  and API tests.

### Deployment secret and variable names

- `APPLE_SERVICES_ID` — Services ID identifier.
- `APPLE_TEAM_ID` — Apple developer Team ID.
- `APPLE_KEY_ID` — Sign in with Apple key ID.
- `APPLE_PRIVATE_KEY` — complete `.p8` PKCS#8 PEM, secret.
- `APPLE_OWNER_SUB` — the single stable pairwise Apple subject, secret.
- `AUTH_SESSION_SECRET` — at least 32 random bytes of server-held entropy, secret.
- `STARFIELD_APP_URL` — exact `https://starfield.viviv.io` origin.
- `STARFIELD_APPLE_CALLBACK_URL` — exact registered callback URL.
- Optional `AUTH_REVOKED_BEFORE` — Unix seconds for global old-session revocation.

Use distinct random values for `APPLE_PRIVATE_KEY` and `AUTH_SESSION_SECRET`. Rotating `AUTH_SESSION_SECRET` logs
everyone out; rotating the Apple key affects new sign-ins.

### Safe owner-subject bootstrap

Apple's `sub` is pairwise for this Services ID and cannot be inferred from an email.

1. Leave `APPLE_OWNER_SUB` unset. The normal gate stays `503` and serves no private data.
2. Set a short-lived `AUTH_BOOTSTRAP_HASH` to the SHA-256/base64url digest of a one-time random bootstrap password.
3. Expose a Starfield-only bootstrap route that checks the password in
   `createAppleBootstrapAuthorization` with an origin-checked POST, then redirects using its encrypted
   state/nonce/PKCE transaction. The password is not stored or sent across the redirect. The route exists only while
   `APPLE_OWNER_SUB` is unset.
4. After a cryptographically valid Apple callback, show the stable `sub` once to the owner. Do not create a session,
   log it, cache it, or put it in a redirect.
5. Set `APPLE_OWNER_SUB`, remove `AUTH_BOOTSTRAP_HASH` and the bootstrap password, then redeploy. Confirm the bootstrap
   route is unavailable and normal owner sign-in succeeds.

`verifyAppleBootstrap` deliberately does not create an "allow any Apple account" session. The Pages bootstrap route
must preserve this sequence and is disabled as soon as the owner allowlist is configured.

## Security tests

`bun test modules/starfield-auth/auth.test.ts` covers state/nonce/PKCE transaction binding, state/tamper/expiry handling,
ES256 client secrets, RS256 signature and claim validation, exact owner allowlisting, opaque-session integrity/expiry,
global revocation, and rotation. `bun run auth:starfield` independently bundles and loads the public artifact, with
SHA-256 verification. Starfield owns request-level tests for cookie attributes, callback origin, mutation CSRF/origin
protection, unauthenticated redirect/401 behavior, logout, and proof that no private Ozo endpoint is proxied.
