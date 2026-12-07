// Demo data for the page (GET /api/cloudflare?demo=1): the recorded answers in fixtures/responses.json behind a fake
// fetch, so the place can be seen and checked without a token. Nothing leaves this Mac; changes are refused in demo.
import responses from './fixtures/responses.json';
import { BASE, makeCall, type Fetcher } from './api';
import { ACCOUNT_ITEM, TOKEN_ITEM } from './api';
import analyticsFix from './fixtures/analytics.json';
import type { Gql, GqlAnswer } from './api';
import type { Deps as AnalyticsDeps, Range } from './analytics';

const FIX = responses as Record<string, unknown>;
const ACC = '0123456789abcdef0123456789abcdef';
type Listed = { result: Array<{ name?: string; id?: string }> };

export const demoFetch: Fetcher = async (url, init) => {
  const path = url.slice(BASE.length), method = String(init.method);
  let ans = FIX[`${method} ${path}`];
  const proj = /^\/accounts\/\w+\/pages\/projects\/([\w-]+)$/.exec(path);
  if (!ans && method === 'GET' && proj) ans = { success: true, errors: [], result: (FIX[`GET /accounts/${ACC}/pages/projects`] as Listed).result.find((p) => p.name === proj[1]) };
  const dep = /^\/accounts\/\w+\/pages\/projects\/([\w-]+)\/deployments\/([\w-]+)$/.exec(path);
  if (!ans && method === 'GET' && dep) ans = { success: true, errors: [], result: (FIX[`GET /accounts/${ACC}/pages/projects/${dep[1]}/deployments?per_page=15&page=1`] as Listed | undefined)?.result.find((x) => x.id === dep[2]) };
  if (!ans) return { status: 404, json: async () => ({ success: false, errors: [{ code: 7003, message: 'not in the demo data' }] }) };
  return { status: (ans as { success?: boolean }).success === false ? 400 : 200, json: async () => ans };
};
export const demoSecret = (item: string) => (item === TOKEN_ITEM ? 'demo' : item === ACCOUNT_ITEM ? ACC : null);
export const demoDeps = () => ({ secret: demoSecret, call: makeCall(demoSecret, demoFetch), cache: false });

/* Analytics demo (GET /api/cloudflare/analytics?demo=1): made-up numbers in fixtures/analytics.json, answered by the
   operation name in the query (and the range and site it asks for), on a fixed clock so the buckets line up. */

const AF = analyticsFix as unknown as { now: string; rest: Record<string, unknown>; gql: Record<string, unknown> };
export const DEMO_NOW = new Date(AF.now);
/** The range a query asks for, from the window it reads (the demo clock is fixed). */
const rangeOf = (v: Record<string, unknown>): Range => {
  const f = (v.f ?? {}) as Record<string, string>;
  const since = f.datetime_geq ?? (f.date_geq ? `${f.date_geq}T00:00:00Z` : null);
  const days = since ? (DEMO_NOW.getTime() - Date.parse(since)) / 86_400_000 : 7;
  return days <= 1.01 ? '24h' : days <= 7.01 ? '7d' : '30d';
};
export function demoAnalyticsGql(fix = AF.gql): Gql {
  return async <T,>(query: string, variables: Record<string, unknown>): Promise<GqlAnswer<T>> => {
    const op = /query\s+(\w+)/.exec(query)?.[1] ?? '';
    const tag = ((variables.f ?? {}) as Record<string, string>).siteTag ?? '';
    const r = rangeOf(variables);
    const ans = (fix[`${op} ${r} ${tag}`] ?? fix[`${op} ${r}`] ?? fix[op]) as { data?: T; errors?: Array<{ message: string; extensions?: { code?: string }; path?: string[] }> | null } | undefined;
    if (!ans) return { ok: true, status: 200, data: { viewer: { accounts: [{}], zones: [{}] } } as T, errors: [] };
    const errors = (ans.errors ?? []).map((e) => ({ message: e.message, code: e.extensions?.code ?? null, path: e.path ?? [] }));
    return { ok: !errors.length && !!ans.data, status: 200, data: ans.data ?? null, errors };
  };
}
const demoRestFetch: Fetcher = async (url, init) => {
  const ans = AF.rest[`${String(init.method)} ${url.slice(BASE.length)}`];
  if (!ans) return { status: 404, json: async () => ({ success: false, errors: [{ code: 7003, message: 'not in the demo data' }] }) };
  return { status: 200, json: async () => ans };
};
export const demoAnalyticsDeps = (): AnalyticsDeps => ({ secret: demoSecret, call: makeCall(demoSecret, demoRestFetch), gql: demoAnalyticsGql(), now: () => DEMO_NOW, cache: false });
