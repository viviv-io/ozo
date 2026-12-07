// Viewer counts: nothing when off, a labelled sim in local test mode, real counts summed when live, never a key in
// an error, and YouTube quota counted.
import { expect, test } from 'bun:test';
import { Viewers, VIEWER_POLL_MS, VIEWER_SERVICES } from './viewers';
import { readConfig, twitchLogin } from './config';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TW = 'cid123:tok456secret', YT = 'AIzaSECRETKEY';
function rig(opts: { tw?: string | null; yt?: string | null; twitch?: number | null; youtube?: string | null; status?: number } = {}) {
  let now = 1_000_000; const calls: string[] = [];
  const fake = (async (url: string, init?: RequestInit) => {
    calls.push(url + ' ' + JSON.stringify(init?.headers ?? {}));
    if (opts.status) return new Response('{}', { status: opts.status });
    if (url.includes('api.twitch.tv')) return Response.json({ data: opts.twitch === null ? [] : [{ viewer_count: opts.twitch ?? 40 }] });
    return Response.json({ items: [{ liveStreamingDetails: opts.youtube === null ? {} : { concurrentViewers: opts.youtube ?? '15' } }] });
  }) as unknown as typeof fetch;
  const secrets: Record<string, string | null> = { [VIEWER_SERVICES.twitch]: opts.tw === undefined ? TW : opts.tw, [VIEWER_SERVICES.youtube]: opts.yt === undefined ? YT : opts.yt };
  const v = new Viewers({ fetch: fake, secret: (s) => secrets[s] ?? null, ids: () => ({ twitch: 'ozofm', youtube: 'vid123' }), now: () => now, rand: () => 0.5 });
  return { v, calls, step: (ms: number) => { now += ms; } };
}
const flush = () => new Promise((r) => setTimeout(r, 5));

test('off shows nothing; local test mode shows a simulated count, marked sim', () => {
  const { v, calls } = rig();
  v.tick('off'); expect(v.view()).toMatchObject({ total: null, sim: false });
  v.tick('sim'); const s = v.view(); expect(s.sim).toBe(true); expect(s.total).toBeGreaterThan(0);
  expect(calls.length).toBe(0);
});
test('live on both: Twitch and YouTube are read every 60 s and summed, with the split kept', async () => {
  const { v, calls, step } = rig();
  v.tick('live', { twitch: true, youtube: true }); await flush();
  expect(v.view()).toMatchObject({ total: 55, sim: false, twitch: { n: 40 }, youtube: { n: 15, quota: { used: 1 } } });
  expect(calls.find((c) => c.includes('helix/streams?user_login=ozofm'))).toContain('"Client-Id":"cid123"');
  step(30_000); v.tick('live', { twitch: true, youtube: true }); await flush(); expect(calls.length).toBe(2);
  step(VIEWER_POLL_MS); v.tick('live', { twitch: true, youtube: true }); await flush(); expect(calls.length).toBe(4);
  expect(v.view().youtube.quota.used).toBe(2);
});
test('no credential, no number: the reason says which Keychain item, and nothing is fetched', async () => {
  const { v, calls } = rig({ tw: null, yt: null });
  v.tick('live', { twitch: true, youtube: true }); await flush();
  const w = v.view();
  expect(w.total).toBeNull(); expect(calls.length).toBe(0);
  expect(w.twitch.why).toContain('ozo-twitch-api'); expect(w.youtube.why).toContain('ozo-youtube-api-key');
});
test('not live yet is null, not zero; errors never carry a credential', async () => {
  const a = rig({ twitch: null }); a.v.tick('live', { twitch: true, youtube: false }); await flush();
  expect(a.v.view()).toMatchObject({ total: null, twitch: { n: null, why: 'not live on Twitch yet' } });
  const b = rig({ status: 401 }); b.v.tick('live', { twitch: true, youtube: true }); await flush();
  const w = b.v.view(), text = JSON.stringify(w);
  expect(w.twitch.why).toContain('401'); expect(text).not.toContain('tok456secret'); expect(text).not.toContain('AIzaSECRETKEY');
});
test('the Twitch channel comes from station.json, and only a valid login is kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cfg-')), f = join(dir, 'station.json');
  writeFileSync(f, JSON.stringify({ twitch: { channel: 'OzoFM' } }));
  expect(readConfig(f).twitch.channel).toBe('ozofm');
  expect(twitchLogin('https://twitch.tv/ozofm')).toBe('ozofm');
  expect(twitchLogin('bad name!')).toBeNull();
  expect(readConfig(join(dir, 'none.json')).twitch.channel).toBeNull();
});
