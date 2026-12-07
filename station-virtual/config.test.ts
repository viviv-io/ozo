import { expect, test } from 'bun:test';
import { browserArgs, dark, encoding, findBrowser, gpuBusy, health, pageUrl, parseConfig, target, treeUsage } from './config';

const cfg = parseConfig({
  ozo: 'http://127.0.0.1:5847/',
  streams: [
    { id: 'ozo-d', dest: 'twitch', theme: 'd', lockup: 'L3', genre: 'dnb' },
    { id: 'ozo-f', dest: 'youtube', key: 'my-yt-key', theme: 'F', genre: 'polka' },
    { id: 'ozo-d', dest: 'file' },
    { id: 'Bad Id', dest: 'file' },
    { id: 'x', dest: 'ftp' },
  ],
});

test('config: streams cleaned, defaults filled, problems named', () => {
  const { config, problems } = cfg;
  expect(config.ozo).toBe('http://127.0.0.1:5847');
  expect(config.streams.map((s) => s.id)).toEqual(['ozo-d', 'ozo-f']);
  expect(config.streams[0]).toEqual({ id: 'ozo-d', dest: 'twitch', key: 'ozo-twitch-stream-key', url: null, theme: 'D', lockup: 'L3', genre: 'dnb', look: null, mood: null });
  expect(config.streams[1].key).toBe('my-yt-key'); expect(config.streams[1].genre).toBeNull(); expect(config.streams[1].lockup).toBe('L3');
  expect(problems.length).toBe(4);
  expect(parseConfig({ ozo: 'http://example.com' }).config.ozo).toBe('http://127.0.0.1:5847');
});

test('the page and the browser: own look, own port, own throwaway profile, never throttled', () => {
  const u = pageUrl(cfg.config, cfg.config.streams[0], 41000);
  expect(u).toBe('http://127.0.0.1:5847/#/broadcast?virtual=ozo-d&ingest=41000&theme=D&lockup=L3&monitor=0&genre=dnb');
  const a = browserArgs(u, '/tmp/p');
  expect(a).toContain('--headless=new'); expect(a).toContain('--window-size=1920,1080');
  expect(a).toContain('--autoplay-policy=no-user-gesture-required'); expect(a).toContain('--disable-background-timer-throttling');
  expect(a.at(-1)).toBe(u);
  expect(findBrowser(cfg.config, (p) => p.includes('Brave'))).toContain('Brave');
  expect(findBrowser(cfg.config, () => false)).toBeNull();
});

test('targets: test mode always writes a local file; live keys never in what is shown', () => {
  const [tw, yt] = cfg.config.streams;
  const t = target(tw, 'test', '/out', 's1', 'SECRET');
  expect(t.url).toBe('/out/ozo-d-s1.flv'); expect(t.secret).toBeNull(); expect(t.shown).not.toContain('SECRET');
  const l = target(yt, 'live', '/out', 's1', 'SECRET');
  expect(l.url.endsWith('/SECRET')).toBe(true); expect(l.shown).not.toContain('SECRET'); expect(l.secret).toBe('SECRET');
  expect(() => target(yt, 'live', '/out', 's1', null)).toThrow();
});

test('health and usage', () => {
  const base = { now: 10_000, started: 0, connected: true, began: true, lastChunk: 9_000, error: null, stopped: false };
  expect(health(base)).toBe('recording');
  expect(health({ ...base, lastChunk: 1000 })).toBe('stalled');
  expect(health({ ...base, connected: false })).toBe('starting');
  expect(health({ ...base, connected: false, now: 60_000 })).toBe('stalled');
  expect(health({ ...base, error: 'x' })).toBe('error');
  expect(health({ ...base, stopped: true })).toBe('stopped');
  const ps = '  10 1 50.0 102400\n  11 10 30.5 51200\n  12 11 1.5 1024\n  13 1 99.0 1\n';
  expect(treeUsage(ps, [10])).toEqual({ cpu: 82, rssMB: 151 });
  expect(gpuBusy('"Device Utilization %"=42,"x"=1')).toBe(42); expect(gpuBusy('')).toBeNull();
});

test('dark: a Holo layer near black with no spread', () => {
  expect(dark(2.5, 3)).toBe(true);
  expect(dark(9.5, 14)).toBe(false);
  expect(dark(2, 12)).toBe(false); // dark but drawing (a starfield)
  expect(dark(null, null)).toBe(false);
});

test('encoding: live stays under Twitch\'s 6000 kbps, CBR, 2 s keyframes; test copies unless asked', () => {
  const [tw, yt] = cfg.config.streams;
  expect(encoding(tw, 'test').opts.copyVideo).toBe(true);
  const live = encoding(tw, 'live');
  expect(live.opts).toMatchObject({ copyVideo: false, cbr: true, keyframeSeconds: 2, fps: 30 });
  expect(live.kbps!).toBeLessThanOrEqual(6000);
  expect(encoding(tw, 'test', true).kbps).toBe(live.kbps);
  expect(encoding(yt, 'live').kbps).toBe(6160);
});

test('one stream from the Streams page: cleaned, mood checked, saved without empty fields', async () => {
  const { validateStream, savedStream } = await import('./config');
  const v = validateStream({ id: 'n', dest: 'file', theme: 'a', mood: 'dark' });
  expect(v.spec).toMatchObject({ id: 'n', dest: 'file', key: null, theme: 'A', lockup: 'L3', mood: 'dark' });
  expect(validateStream({ id: 'n', dest: 'file', mood: 'nope' }).problem).toContain('no mood');
  expect(validateStream({ id: 'N N', dest: 'file' }).spec).toBeNull();
  expect(savedStream(v.spec!)).toEqual({ id: 'n', dest: 'file', theme: 'A', lockup: 'L3', mood: 'dark' });
});

test('Twitch\'s bandwidth test mode rides on the key, Twitch only, and only when asked', async () => {
  const { withBandwidthTest } = await import('./ozo');
  expect(withBandwidthTest('live_1_abc', 'twitch', true)).toBe('live_1_abc?bandwidthtest=true');
  expect(withBandwidthTest('live_1_abc', 'twitch', false)).toBe('live_1_abc');
  expect(withBandwidthTest('abcd-efgh', 'youtube', true)).toBe('abcd-efgh');
  expect(withBandwidthTest(null, 'twitch', true)).toBeNull();
});

test('the stream browser is held to this Mac (no proxy answers, only loopback names resolve)', async () => {
  const { LOOPBACK_ONLY } = await import('./config');
  const a = browserArgs('http://127.0.0.1:5847/#/broadcast', '/tmp/p');
  for (const f of LOOPBACK_ONLY) expect(a).toContain(f);
  expect(a.at(-1)).toBe('http://127.0.0.1:5847/#/broadcast');
  expect(a.some((x) => /remote-debugging|fake-ui-for-media|auto-select-desktop/.test(x))).toBe(false);
});

test('a stream keeps the overlay pieces it hides, saves them and passes them to its page', async () => {
  const { validateStream, savedStream } = await import('./config');
  const v = validateStream({ id: 'n', dest: 'file', theme: 'D', hide: 'bursts, poll,ident' });
  expect(v.spec!.hide).toBe('poll,bursts');
  expect(savedStream(v.spec!)).toMatchObject({ hide: 'poll,bursts' });
  expect(pageUrl(parseConfig({}).config, v.spec!, 41000)).toContain('hide=poll%2Cbursts');
  const all = validateStream({ id: 'm', dest: 'file', hide: '' });
  expect(all.spec!.hide).toBeUndefined();
  expect(savedStream(all.spec!)).not.toHaveProperty('hide');
  expect(pageUrl(parseConfig({}).config, all.spec!, 41000)).not.toContain('hide=');
  expect(validateStream({ id: 'k', dest: 'file', hide: ['viewers'] }).spec!.hide).toBe('viewers');
});

test('a stream may show a folof preset: saved, passed to its page, control=0 only when turned off', async () => {
  const { validateStream, savedStream } = await import('./config');
  const v = validateStream({ id: 'f', dest: 'file', folof: 'voxel-shell' });
  expect(v.spec!.folof).toBe('voxel-shell');
  expect(savedStream(v.spec!)).toMatchObject({ folof: 'voxel-shell' });
  expect(savedStream(v.spec!)).not.toHaveProperty('folofControl');
  const u = pageUrl(parseConfig({}).config, v.spec!, 41000);
  expect(u).toContain('folof=voxel-shell'); expect(u).not.toContain('control=');
  const deaf = validateStream({ id: 'g', dest: 'file', folof: 'voxel-chrome', folofControl: false });
  expect(savedStream(deaf.spec!)).toMatchObject({ folof: 'voxel-chrome', folofControl: false });
  expect(pageUrl(parseConfig({}).config, deaf.spec!, 41000)).toContain('control=0');
  expect(validateStream({ id: 'h', dest: 'file', folof: '../x' }).problem).toContain('folof');
  expect(pageUrl(parseConfig({}).config, validateStream({ id: 'i', dest: 'file' }).spec!, 41000)).not.toContain('folof=');
});

test('a stream may drift: saved as one line, passed to its page as the overlay\'s options, bad lines refused', async () => {
  const { validateStream, savedStream } = await import('./config');
  const v = validateStream({ id: 'd', dest: 'file', drift: '  voxel-shell:3,voxel-ecto-bloom:2   hold=90 meld=4 ' });
  expect(v.spec!.drift).toBe('voxel-shell:3,voxel-ecto-bloom:2 hold=90 meld=4');
  expect(savedStream(v.spec!)).toMatchObject({ drift: 'voxel-shell:3,voxel-ecto-bloom:2 hold=90 meld=4' });
  const u = new URLSearchParams(pageUrl(parseConfig({}).config, v.spec!, 41000).split('?')[1]);
  expect(u.get('drift')).toBe('voxel-shell:3,voxel-ecto-bloom:2'); expect(u.get('hold')).toBe('90'); expect(u.get('meld')).toBe('4');
  expect(validateStream({ id: 'e', dest: 'file', drift: 'voxel-shell; rm' }).problem).toContain('drift');
  expect(savedStream(validateStream({ id: 'f', dest: 'file', drift: '' }).spec!)).not.toHaveProperty('drift');
});
