// Viewer counts: nothing when off, real platform counts when live, never a simulated total, never a key in an error.
import { expect, test } from 'bun:test';
import { Viewers, VIEWER_POLL_MS, VIEWER_SERVICES, TWITCH_WEB_CLIENT_ID } from './viewers';
import { readConfig, twitchLogin } from './config';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TW = 'cid123:tok456secret', YT = 'AIzaSECRETKEY';
function rig(opts: {
  tw?: string | null; yt?: string | null;
  twitch?: number | null; youtube?: string | null; kick?: number | null;
  status?: number; gql?: boolean;
} = {}) {
  let now = 1_000_000; const calls: string[] = [];
  const fake = (async (url: string, init?: RequestInit) => {
    calls.push(url + ' ' + JSON.stringify(init?.headers ?? {}));
    if (opts.status) return new Response('{}', { status: opts.status });
    if (url.includes('gql.twitch.tv')) {
      const n = opts.twitch;
      return Response.json({ data: { user: { stream: n === null || n === undefined ? null : { viewersCount: n } } } });
    }
    if (url.includes('api.twitch.tv')) return Response.json({ data: opts.twitch === null ? [] : [{ viewer_count: opts.twitch ?? 40 }] });
    if (url.includes('kick.com')) {
      return Response.json({ livestream: opts.kick === null ? null : { viewer_count: opts.kick ?? 7 } });
    }
    return Response.json({ items: [{ liveStreamingDetails: opts.youtube === null ? {} : { concurrentViewers: opts.youtube ?? '15' } }] });
  }) as unknown as typeof fetch;
  const secrets: Record<string, string | null> = {
    [VIEWER_SERVICES.twitch]: opts.tw === undefined ? TW : opts.tw,
    [VIEWER_SERVICES.youtube]: opts.yt === undefined ? YT : opts.yt,
  };
  const v = new Viewers({
    fetch: fake,
    secret: (s) => secrets[s] ?? null,
    ids: () => ({ twitch: 'ozofm', youtube: 'vid123', kick: 'ozofm' }),
    now: () => now,
  });
  return { v, calls, step: (ms: number) => { now += ms; } };
}
const flush = () => new Promise((r) => setTimeout(r, 5));

test('off shows nothing; local test never invents a SIM total', () => {
  const { v, calls } = rig();
  v.tick('off'); expect(v.view()).toMatchObject({ total: null, sim: false, kick: { n: null } });
  expect(calls.length).toBe(0);
});

test('live on Twitch Helix + YouTube + Kick: summed, split kept, no sim', async () => {
  const { v, calls, step } = rig({ twitch: 40, youtube: '15', kick: 7 });
  v.tick('live'); await flush();
  expect(v.view()).toMatchObject({
    total: 62, sim: false,
    twitch: { n: 40 }, youtube: { n: 15, quota: { used: 1 } }, kick: { n: 7 },
  });
  expect(calls.find((c) => c.includes('helix/streams?user_login=ozofm'))).toContain('"Client-Id":"cid123"');
  expect(calls.some((c) => c.includes('kick.com/api/v2/channels/ozofm'))).toBe(true);
  step(30_000); v.tick('live'); await flush(); expect(calls.filter((c) => c.includes('helix') || c.includes('youtube') || c.includes('kick')).length).toBe(3);
  step(VIEWER_POLL_MS); v.tick('live'); await flush();
  expect(v.view().youtube.quota.used).toBe(2);
});

test('no Twitch Keychain item: public GraphQL fallback still reads a real count', async () => {
  const { v, calls } = rig({ tw: null, yt: null, twitch: 3, kick: null });
  v.tick('live', { youtube: false }); await flush();
  expect(v.view()).toMatchObject({ total: 3, sim: false, twitch: { n: 3 }, kick: { n: null } });
  const gql = calls.find((c) => c.includes('gql.twitch.tv'));
  expect(gql).toContain(TWITCH_WEB_CLIENT_ID);
  expect(calls.every((c) => !c.includes('api.twitch.tv'))).toBe(true);
});

test('no YouTube key: blank, not a made-up number', async () => {
  const { v, calls } = rig({ tw: null, yt: null, twitch: null, kick: null });
  v.tick('live'); await flush();
  const w = v.view();
  expect(w.youtube.n).toBeNull();
  expect(w.youtube.why).toContain('ozo-youtube-api-key');
  expect(w.sim).toBe(false);
  expect(calls.every((c) => !c.includes('googleapis.com'))).toBe(true);
});

test('not live yet is null, not zero; errors never carry a credential', async () => {
  const a = rig({ twitch: null, kick: null, yt: null }); a.v.tick('live', { youtube: false }); await flush();
  expect(a.v.view()).toMatchObject({ total: null, twitch: { n: null, why: 'not live on Twitch yet' }, kick: { n: null } });
  const b = rig({ status: 401 }); b.v.tick('live', { youtube: false, kick: false }); await flush();
  const w = b.v.view(), text = JSON.stringify(w);
  expect(w.twitch.why).toContain('401'); expect(text).not.toContain('tok456secret'); expect(text).not.toContain('AIzaSECRETKEY');
});

test('the Twitch channel comes from station.json, and only a valid login is kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cfg-')), f = join(dir, 'station.json');
  writeFileSync(f, JSON.stringify({ twitch: { channel: 'OzoFM' }, kick: { channel: 'OzoFM' } }));
  expect(readConfig(f).twitch.channel).toBe('ozofm');
  expect(readConfig(f).kick.channel).toBe('ozofm');
  expect(twitchLogin('https://twitch.tv/ozofm')).toBe('ozofm');
  expect(twitchLogin('bad name!')).toBeNull();
  expect(readConfig(join(dir, 'none.json')).twitch.channel).toBeNull();
});
