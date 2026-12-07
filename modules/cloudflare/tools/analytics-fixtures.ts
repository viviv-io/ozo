// Writes fixtures/analytics.json: made-up numbers in Cloudflare's answer shapes (bun modules/cloudflare/tools/analytics-fixtures.ts).
import { buckets, type Range } from '../analytics';
const NOW = new Date('2026-12-07T12:00:00Z');
const ACC = '0123456789abcdef0123456789abcdef';
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const TAG = { viviv: 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1', ozo: 'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2', fm: 'c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3', other: 'd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4' };
const proj = (name: string, domains: string[]) => ({ name, subdomain: `${name}.pages.dev`, domains: [`${name}.pages.dev`, ...domains], production_branch: 'main', created_on: '2026-11-20T10:00:00Z',
  canonical_deployment: { id: '99999999-0000-4000-8000-00000000000' + name.length, short_id: '99999999', environment: 'production', url: `https://99999999.${name}.pages.dev`, created_on: '2026-12-06T18:00:00Z', latest_stage: { name: 'deploy', status: 'success' }, deployment_trigger: { type: 'ad_hoc', metadata: { branch: 'main', commit_hash: 'abc1230000000000000000000000000000000000', commit_message: 'demo' } } },
  env_vars: { SECRET: { value: 'never-sent' } } });
const rest: Record<string, unknown> = {
  [`GET /accounts/${ACC}/pages/projects`]: { success: true, errors: [], result: [proj('ozo-site', ['ozo.viviv.io']), proj('ozo-fm', ['fm.ozo.viviv.io']), proj('viviv-site', ['viviv.io', 'www.viviv.io']), proj('ozo-studio', [])] },
  [`GET /accounts/${ACC}/rum/site_info/list`]: { success: true, errors: [], result: [
    ...([['viviv', 'viviv.io'], ['ozo', 'ozo.viviv.io'], ['fm', 'fm.ozo.viviv.io'], ['other', 'example.org']] as const).map(([k, host]) => ({ site_tag: TAG[k], site_token: 'never-sent', snippet: '<script>never-sent</script>', auto_install: true, host, created: '2026-11-20T00:00:00Z', ruleset: { zone_name: host === 'example.org' ? 'example.org' : 'viviv.io', zone_tag: 'zone0000000000000000000000000001', enabled: true } })),
  ] },
  'GET /zones?name=viviv.io': { success: true, errors: [], result: [{ id: 'zone0000000000000000000000000001', name: 'viviv.io', status: 'active' }] },
};
const gql: Record<string, unknown> = {};
const scale = { [TAG.viviv]: 60, [TAG.ozo]: 140, [TAG.fm]: 90 } as Record<string, number>;
const PAGES: Record<string, string[]> = { [TAG.viviv]: ['/', '/about', '/work', '/contact'], [TAG.ozo]: ['/', '/download', '/docs', '/changelog', '/docs/engines', '/press'], [TAG.fm]: ['/', '/?look=holo', '/about'] };
const split = (total: number, names: string[], w: number[]) => names.map((n, i) => ({ n, v: Math.round(total * w[i]! / w.reduce((a, b) => a + b, 0)) }));
for (const range of ['24h', '7d', '30d'] as Range[]) {
  const keys = buckets(range, NOW);
  for (const tag of [TAG.viviv, TAG.ozo, TAG.fm]) {
    const per = range === '24h' ? scale[tag]! / 24 : scale[tag]!;
    const series = keys.map((t, i) => { const v = Math.max(0, Math.round(per * (0.6 + rnd() * 0.8) * (range === '24h' ? 0.4 + 0.6 * Math.sin((i / 24) * Math.PI) : 1 + i / keys.length))); return { t, v, c: Math.round(v * (1.3 + rnd() * 0.6)) }; });
    const visits = series.reduce((a, b) => a + b.v, 0), views = series.reduce((a, b) => a + b.c, 0);
    const dim = range === '24h' ? 'datetimeHour' : 'date';
    const g = (alias: string, d: string, rows: { n: string; v: number }[], countFactor = 1.4) => [alias, rows.map((r) => ({ count: Math.round(r.v * countFactor), sum: { visits: r.v }, dimensions: { [d]: r.n } }))];
    const acc = Object.fromEntries([
      ['total', [{ count: views, sum: { visits } }]],
      ['series', series.map((s) => ({ count: s.c, sum: { visits: s.v }, dimensions: { [dim]: s.t } }))],
      g('pages', 'requestPath', split(views, PAGES[tag]!, PAGES[tag]!.map((_, i) => 1 / (i + 1))), 1),
      g('referrers', 'refererHost', split(visits, ['', 'www.google.com', 'news.ycombinator.com', 'bandcamp.com', 'duckduckgo.com'], [5, 3, 2, 1, 1])),
      g('countries', 'countryName', split(visits, ['US', 'DE', 'GB', 'JP', 'FR', 'NL', 'CA'], [6, 4, 3, 2, 2, 1, 1])),
      g('devices', 'deviceType', split(visits, ['desktop', 'mobile', 'tablet'], [6, 4, 0.5])),
      g('browsers', 'userAgentBrowser', split(visits, ['Chrome', 'Safari', 'Firefox', 'Edge'], [5, 4, 1, 1])),
      ['vitals', [{ count: Math.round(views * 0.8), quantiles: { largestContentfulPaintP75: tag === TAG.fm ? 2_900_000 : 1_650_000, interactionToNextPaintP75: tag === TAG.fm ? 240_000 : 96_000, cumulativeLayoutShiftP75: tag === TAG.ozo ? 0.12 : 0.02 },
        sum: { lcpGood: Math.round(views * 0.7), lcpTotal: Math.round(views * 0.8), inpGood: Math.round(views * 0.5), inpTotal: Math.round(views * 0.55), clsGood: Math.round(views * 0.75), clsTotal: Math.round(views * 0.8) } }]],
    ]);
    gql[`SiteStats ${range} ${tag}`] = { data: { viewer: { accounts: [acc] } }, errors: null };
  }
  const zdim = range === '24h' ? 'datetime' : 'date';
  gql[`ZoneTotals ${range}`] = { data: { viewer: { zones: [{ g: keys.map((t) => { const r = Math.round((range === '24h' ? 900 : 21000) * (0.6 + rnd() * 0.8)); const c = Math.round(r * (0.55 + rnd() * 0.2));
    return { dimensions: { [zdim]: t }, sum: { requests: r, bytes: r * 41000, cachedRequests: c, cachedBytes: c * 52000, threats: Math.round(r * 0.004 * rnd()), pageViews: Math.round(r * 0.18),
      responseStatusMap: [{ edgeResponseStatus: 200, requests: Math.round(r * 0.86) }, { edgeResponseStatus: 304, requests: Math.round(r * 0.08) }, { edgeResponseStatus: 404, requests: Math.round(r * 0.05) }, { edgeResponseStatus: 503, requests: Math.round(r * 0.002) }],
      countryMap: [['US', 0.35], ['DE', 0.2], ['GB', 0.12], ['JP', 0.08], ['NL', 0.06], ['T1', 0.01]].map(([n, f]) => ({ clientCountryName: n, requests: Math.round(r * (f as number)), threats: 0 })) } }; }) }] } }, errors: null };
}
const T = (s: number) => ({ count: s });
gql['ZoneLimits'] = { data: { viewer: { zones: [{ settings: { httpRequestsAdaptiveGroups: { enabled: true, maxDuration: 259200, notOlderThan: 2678400 }, firewallEventsAdaptiveGroups: { enabled: true, maxDuration: 259200, notOlderThan: 2678400 } } }] } }, errors: null };
gql['ZoneTop'] = { data: { viewer: { zones: [{
  hosts: [['ozo.viviv.io', 18200, 2100], ['fm.ozo.viviv.io', 12900, 1300], ['viviv.io', 7400, 820], ['www.viviv.io', 210, 40]].map(([h, c, v]) => ({ ...T(c as number), sum: { visits: v }, dimensions: { clientRequestHTTPHost: h } })),
  paths: [['/', 6100], ['/assets/index.js', 5200], ['/assets/index.css', 5100], ['/holo-shards.wasm', 2400], ['/download', 900], ['/favicon.svg', 700], ['/wp-login.php', 120], ['/reset/abcdefghijklmnopqrstuvwxyz0123456789', 3]].map(([p, c]) => ({ ...T(c as number), dimensions: { clientRequestPath: p } })),
}] } }, errors: null };
gql['ZoneBlocked'] = { data: { viewer: { zones: [{ actions: [['managed_challenge', 140], ['block', 36], ['jschallenge', 12]].map(([a, c]) => ({ ...T(c as number), dimensions: { action: a } })) }] } }, errors: null };
gql['RumProbe'] = { data: { viewer: { accounts: [{ p: [] }] } }, errors: null };
const out = { _note: 'Made-up analytics numbers in the shapes of Cloudflare answers (REST and GraphQL), for ?demo=1 and the tests. Generated once; the demo clock is 2026-12-07T12:00:00Z. Includes fields the module must drop (site_token, snippet, env_vars) and a path with an id-like segment.', now: NOW.toISOString(), rest, gql };
await Bun.write(new URL('../fixtures/analytics.json', import.meta.url).pathname, JSON.stringify(out));
console.log('ok', Object.keys(gql).length);
