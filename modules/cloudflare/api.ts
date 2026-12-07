// The Cloudflare API client, server side only (the dev server on this Mac). The token is read from the Keychain at the
// moment of each call, used for that one request and dropped; it is never logged, written, cached or sent to a page.
// The owner makes the token himself (scopes in README.md) and stores it with:
//   security add-generic-password -a "$USER" -s ozo-cloudflare-api -w        (he types the token)
//   security add-generic-password -a "$USER" -s ozo-cloudflare-account -w    (the account id)
// The deploy pipeline's wrangler login is a different credential and is never read here.
import { readSecret } from '../broadcast/keychain';

export const TOKEN_ITEM = 'ozo-cloudflare-api';
export const ACCOUNT_ITEM = 'ozo-cloudflare-account';
export const BASE = 'https://api.cloudflare.com/client/v4';

export interface CfError { code: number; message: string }
export interface CfAnswer<T = unknown> { ok: boolean; status: number; result: T | null; errors: CfError[]; info: Record<string, unknown> | null }
export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
/** One call to the Cloudflare API: method, a path under /client/v4, an optional JSON body. */
export type Call = <T = unknown>(method: Method, path: string, body?: unknown) => Promise<CfAnswer<T>>;
export type Fetcher = (url: string, init: RequestInit) => Promise<{ status: number; json: () => Promise<unknown> }>;
export type Secret = (item: string) => string | null;

/** Whether the two Keychain items are there (values are read and dropped at once). */
export function setupState(secret: Secret = readSecret) {
  return { token: secret(TOKEN_ITEM) !== null, account: secret(ACCOUNT_ITEM) !== null };
}

const ACCOUNT_RE = /^[0-9a-f]{32}$/;
/** The account id, when it is there and looks like one. */
export function accountId(secret: Secret = readSecret): string | null {
  const a = secret(ACCOUNT_ITEM)?.trim() ?? null;
  return a && ACCOUNT_RE.test(a) ? a : null;
}

/** Plain-words errors only: Cloudflare's code and message, never a header or the request. */
export const errorText = (a: { status: number; errors: CfError[] }) =>
  a.errors.length ? a.errors.map((e) => `${e.message}${e.code ? ` (${e.code})` : ''}`).join('; ') : `HTTP ${a.status}`;

/** One GraphQL Analytics answer: `data` and the errors, each with Cloudflare's code (`authz` when the token lacks a
 *  permission). Messages are kept only server side to tell which permission is missing; they are never sent on. */
export interface GqlError { message: string; code: string | null; path: string[] }
export interface GqlAnswer<T = unknown> { ok: boolean; status: number; data: T | null; errors: GqlError[] }
export type Gql = <T = unknown>(query: string, variables: Record<string, unknown>) => Promise<GqlAnswer<T>>;

/** A GraphQL call (POST /client/v4/graphql) that reads the token for this request only. */
export function makeGql(secret: Secret = readSecret, f: Fetcher = (u, i) => fetch(u, i)): Gql {
  return async <T,>(query: string, variables: Record<string, unknown>): Promise<GqlAnswer<T>> => {
    const token = secret(TOKEN_ITEM);
    if (!token) return { ok: false, status: 0, data: null, errors: [{ message: 'no token in the Keychain', code: null, path: [] }] };
    let r: { status: number; json: () => Promise<unknown> };
    try {
      r = await f(`${BASE}/graphql`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'ozo-starfield' },
        body: JSON.stringify({ query, variables }),
      });
    } catch (e) {
      return { ok: false, status: 0, data: null, errors: [{ message: `could not reach Cloudflare (${(e as Error).name})`, code: null, path: [] }] };
    }
    let j: Record<string, unknown> = {};
    try { const x = await r.json(); if (x && typeof x === 'object') j = x as Record<string, unknown>; } catch { /* not JSON */ }
    const errors = (Array.isArray(j.errors) ? j.errors : []).map((e: Record<string, unknown>) => ({
      message: String(e?.message ?? '').slice(0, 300),
      code: typeof (e?.extensions as Record<string, unknown> | undefined)?.code === 'string' ? String((e.extensions as Record<string, unknown>).code) : null,
      path: Array.isArray(e?.path) ? (e.path as unknown[]).map(String) : [],
    }));
    const data = j.data && typeof j.data === 'object' ? j.data as T : null;
    return { ok: r.status >= 200 && r.status < 300 && !errors.length && data !== null, status: r.status, data, errors };
  };
}

/** A Call that reads the token for this request only. Only https://api.cloudflare.com/client/v4 paths are allowed. */
export function makeCall(secret: Secret = readSecret, f: Fetcher = (u, i) => fetch(u, i)): Call {
  return async <T,>(method: Method, path: string, body?: unknown): Promise<CfAnswer<T>> => {
    if (!path.startsWith('/') || path.includes('..') || /[\s#]/.test(path)) throw new Error('cloudflare: bad path');
    const token = secret(TOKEN_ITEM);
    if (!token) return { ok: false, status: 0, result: null, errors: [{ code: 0, message: 'no token in the Keychain' }], info: null };
    let r: { status: number; json: () => Promise<unknown> };
    try {
      r = await f(BASE + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'ozo-starfield' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (e) {
      return { ok: false, status: 0, result: null, errors: [{ code: 0, message: `could not reach Cloudflare (${(e as Error).name})` }], info: null };
    }
    let j: Record<string, unknown> = {};
    try { const x = await r.json(); if (x && typeof x === 'object') j = x as Record<string, unknown>; } catch { /* not JSON */ }
    const errors = (Array.isArray(j.errors) ? j.errors : []).map((e: Record<string, unknown>) => ({ code: Number(e?.code) || 0, message: String(e?.message ?? '').slice(0, 300) }));
    const ok = r.status >= 200 && r.status < 300 && j.success !== false;
    return { ok, status: r.status, result: ok ? (j.result as T) ?? null : null, errors, info: j.result_info && typeof j.result_info === 'object' ? j.result_info as Record<string, unknown> : null };
  };
}
