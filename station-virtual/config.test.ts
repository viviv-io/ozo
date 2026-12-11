import { expect, test } from 'bun:test';
import { browserArgs, dark, encoding, findBrowser, gpuBusy, health, pageUrl, parseConfig, savedStream, target, treeUsage, validateStream as validateStreamOf } from './config';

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
  expect(problems).toContain('stream x: dest must be twitch, youtube, kick or file');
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

test('applyLivePlatforms rebuilds dest + also and drops YouTube when unchecked', async () => {
  const { applyLivePlatforms, liveDests, validateStream } = await import('./config');
  const base = validateStream({
    id: 'ozo-d', dest: 'twitch', key: 'ozo-twitch-stream-key', theme: 'D',
    also: [
      { dest: 'kick', key: 'ozo-kick-stream-key', url: 'rtmps://abc.global-contribute.live-video.net/app' },
      { dest: 'youtube', key: 'ozo-youtube-stream-key' },
    ],
  }).spec!;
  expect(liveDests(base).sort()).toEqual(['kick', 'twitch', 'youtube']);
  const offYt = applyLivePlatforms(base, ['twitch', 'kick']);
  expect(offYt.problem).toBeNull();
  expect(liveDests(offYt.spec!).sort()).toEqual(['kick', 'twitch']);
  expect(offYt.spec!.also?.map((a) => a.dest)).toEqual(['kick']);
  expect(offYt.spec!.also?.[0]?.url).toContain('global-contribute');
  const empty = applyLivePlatforms(base, []);
  expect(empty.problem).toContain('at least one');
  const kickOnly = applyLivePlatforms({ ...base, dest: 'file', also: undefined, url: null, key: null }, ['kick']);
  expect(kickOnly.problem).toContain('Kick needs');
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

test('kick: its own Stream URL is required, the key has its own Keychain name, encode caps like YouTube, key redacted', async () => {
  const { DEFAULT_KEY, LIVE_KBPS } = await import('./config');
  const { redact } = await import('../modules/broadcast/ffmpeg');
  const { keychainNames } = await import('../modules/legacy/names');
  const URL_ = 'rtmps://abc123def456.global-contribute.live-video.net/app';
  const KEY = 'sk_us-west-2_FAKEfakeFAKEfake0000'; // made up
  // no url: reported and left out, with the reason named
  const none = validateStreamOf({ id: 'ozo-k', dest: 'kick' });
  expect(none.spec).toBeNull(); expect(none.problem).toContain('needs url');
  expect(validateStreamOf({ id: 'ozo-k', dest: 'kick', url: 'rtmps://<your kick ingest>/app' }).problem).toContain('rtmp');
  expect(validateStreamOf({ id: 'ozo-k', dest: 'kick', url: `${URL_}/${KEY}` }).problem).toContain('stream key in it');
  // with it: the default key name and the url kept (trailing slash dropped)
  const k = validateStreamOf({ id: 'ozo-k', dest: 'kick', url: `${URL_}/` }).spec!;
  expect(k).toMatchObject({ dest: 'kick', key: 'ozo-kick-stream-key', url: URL_ });
  expect(DEFAULT_KEY.kick).toBe('ozo-kick-stream-key');
  expect(keychainNames('ozo-kick-stream-key')[0]).toBe('ozo-kick-stream-key');
  // the encode: 6000k + 160k, CBR, 2 s keyframes, 1080p30
  expect(LIVE_KBPS.kick).toEqual({ video: 6000, audio: 160 });
  const e = encoding(k, 'live');
  expect(e.opts).toMatchObject({ copyVideo: false, cbr: true, keyframeSeconds: 2, fps: 30, width: 1920, height: 1080, videoKbps: 6000, audioKbps: 160 });
  expect(e.kbps).toBe(6160); expect(e.label).toContain("kick's limits");
  // the target: the stream's own ingest with the key; what is shown and redacted never has it
  const t = target(k, 'live', '/out', 's1', KEY);
  expect(t.url).toBe(`${URL_}/${KEY}`); expect(t.secret).toBe(KEY);
  expect(t.shown).toBe(`${URL_}/****`);
  expect(redact(`Error opening ${t.url}`)).not.toContain('sk_us-west-2');
  expect(redact(`Error opening ${t.url}`, [KEY])).not.toContain(KEY);
  expect(target(k, 'test', '/out', 's1', null).url).toBe('/out/ozo-k-s1.flv');
  // a kick spec without a url (built by hand) refuses to go live rather than guess an address
  expect(() => target({ ...k, url: null }, 'live', '/out', 's1', KEY)).toThrow('needs its own url');
  expect(savedStream(k)).toEqual({ id: 'ozo-k', dest: 'kick', key: 'ozo-kick-stream-key', url: URL_, theme: 'D', lockup: 'L3' });
});

test('youtube: the default ingest is RTMPS, an old plain-rtmp url is upgraded and left out of the saved stream', async () => {
  const { DEFAULT_URL } = await import('./config');
  const { redact } = await import('../modules/broadcast/ffmpeg');
  expect(DEFAULT_URL.youtube).toBe('rtmps://a.rtmps.youtube.com:443/live2');
  const KEY = 'abcd-efgh-ijkl-mnop-qrst'; // made up
  const yt = validateStreamOf({ id: 'ozo-f', dest: 'youtube' }).spec!;
  const t = target(yt, 'live', '/out', 's1', KEY);
  expect(t.url).toBe(`rtmps://a.rtmps.youtube.com:443/live2/${KEY}`);
  expect(t.shown).toBe('rtmps://a.rtmps.youtube.com:443/live2/****');
  expect(redact(`Error opening ${t.url}`)).not.toContain(KEY);
  // the old address (as written in an older virtual.json) means the default: no url kept, no problem reported
  for (const old of ['rtmp://a.rtmp.youtube.com/live2', 'rtmp://a.rtmp.youtube.com/live2/', 'rtmps://a.rtmps.youtube.com:443/live2']) {
    const v = validateStreamOf({ id: 'ozo-f', dest: 'youtube', url: old });
    expect(v.problem).toBeNull(); expect(v.spec!.url).toBeNull();
    expect(savedStream(v.spec!)).not.toHaveProperty('url');
    expect(target(v.spec!, 'live', '/out', 's1', KEY).url.startsWith('rtmps://a.rtmps.youtube.com:443/live2/')).toBe(true);
  }
  // any other address stays as written
  expect(validateStreamOf({ id: 'ozo-f', dest: 'youtube', url: 'rtmp://b.rtmp.youtube.com/live2' }).spec!.url).toBe('rtmp://b.rtmp.youtube.com/live2');
});

// ---------- also: the same show to several platforms ----------
const KICK_URL = 'rtmps://abc123def456.global-contribute.live-video.net/app';
const multi = () => validateStreamOf({ id: 'ozo-m', dest: 'twitch', also: [{ dest: 'youtube' }, { dest: 'kick', url: KICK_URL, key: 'ozo-kick-2' }] });

test('also: each extra destination cleaned like the stream\'s own, keys by Keychain name, saved back as written', () => {
  const v = multi();
  expect(v.problem).toBeNull();
  expect(v.spec!.also).toEqual([{ dest: 'youtube', key: 'ozo-youtube-stream-key', url: null }, { dest: 'kick', key: 'ozo-kick-2', url: KICK_URL }]);
  const saved = savedStream(v.spec!);
  expect(saved.also).toEqual([{ dest: 'youtube', key: 'ozo-youtube-stream-key' }, { dest: 'kick', key: 'ozo-kick-2', url: KICK_URL }]);
  // what the Streams page store writes reads back the same
  expect(validateStreamOf(saved).spec).toEqual(v.spec);
  // and a picker's change (the manager validates the whole spec again) keeps it
  expect(validateStreamOf({ ...v.spec!, theme: 'A' }).spec!.also).toEqual(v.spec!.also);
  // no also, or an empty one: no field at all
  expect(validateStreamOf({ id: 'a', dest: 'twitch', also: [] }).spec).not.toHaveProperty('also');
  expect(savedStream(validateStreamOf({ id: 'a', dest: 'twitch' }).spec!)).not.toHaveProperty('also');
  // YouTube's old plain address in an also entry is its rtmps default
  expect(validateStreamOf({ id: 'a', dest: 'twitch', also: [{ dest: 'youtube', url: 'rtmp://a.rtmp.youtube.com/live2' }] }).spec!.also![0].url).toBeNull();
});

test('also: problems named like the stream\'s own, and the stream left out', () => {
  const p = (also: unknown, dest = 'twitch') => validateStreamOf({ id: 'ozo-m', dest, also }).problem;
  expect(p({ dest: 'youtube' })).toContain('also must be a list');
  expect(p([{ dest: 'file' }])).toBe('stream ozo-m: also 1: dest must be twitch, youtube or kick');
  expect(p([{ dest: 'ftp' }])).toContain('dest must be twitch, youtube or kick');
  expect(p([{ dest: 'youtube' }], 'file')).toContain('a file stream never leaves this Mac');
  expect(p([{ dest: 'kick' }])).toBe('stream ozo-m: also 1 (kick): a kick destination needs url, the Stream URL from its dashboard (rtmps://<your kick ingest>/app, without the key)');
  expect(p([{ dest: 'kick', url: 'rtmps://<your kick ingest>/app' }])).toContain('url must be an rtmp:// or rtmps:// address');
  expect(p([{ dest: 'kick', url: `${KICK_URL}/sk_us-west-2_FAKEfakeFAKEfake0000` }])).toContain('stream key in it');
  expect(p([{ dest: 'youtube', url: 'rtmps://a.rtmps.youtube.com/live2/abcd-efgh-ijkl-mnop-qrst' }])).toContain('stream key in it');
  expect(p([{ dest: 'twitch', url: 'rtmps://ingest.global-contribute.live-video.net/app/live_1_FAKEfake' }])).toContain('stream key in it');
  // a duplicate of the stream's own destination (same platform, address and key) or of another entry
  expect(p([{ dest: 'twitch' }])).toBe("stream ozo-m: also 1 (twitch): the same address and key as the stream's own twitch destination: leave one out");
  expect(p([{ dest: 'twitch', url: 'rtmps://ingest.global-contribute.live-video.net/app' }])).toContain('the same address and key as the stream\'s own');
  expect(p([{ dest: 'youtube' }, { dest: 'youtube', key: 'ozo-youtube-stream-key' }])).toBe('stream ozo-m: also 2 (youtube): the same address and key as also 1: leave one out');
  // a second channel on the same platform (its own key) is a different destination
  expect(p([{ dest: 'twitch', key: 'ozo-twitch-second' }])).toBeNull();
  // the main url's checks are unchanged, and a YouTube key pasted into the main url is refused too
  expect(validateStreamOf({ id: 'y', dest: 'youtube', url: 'rtmps://a.rtmps.youtube.com/live2/abcd-efgh-ijkl-mnop-qrst' }).problem).toContain('stream key in it');
  // parseConfig reports it with the stream's id and leaves only that stream out
  const c = parseConfig({ streams: [{ id: 'ok', dest: 'twitch' }, { id: 'bad', dest: 'twitch', also: [{ dest: 'kick' }] }] });
  expect(c.config.streams.map((s) => s.id)).toEqual(['ok']);
  expect(c.problems[0]).toMatch(/^stream bad: also 1 \(kick\): a kick destination needs url/);
});

test('also, live: every destination with its own key; a missing one fails the start; test mode stays one local file', () => {
  const s = multi().spec!;
  const t = target(s, 'live', '/out', 's1', 'live_1_FAKEmain', ['yt-FAKE-key-0000', 'sk_FAKEkick0000']);
  expect(t.url).toBe('rtmps://ingest.global-contribute.live-video.net/app/live_1_FAKEmain');
  expect(t.more).toEqual([
    { dest: 'youtube', url: 'rtmps://a.rtmps.youtube.com:443/live2/yt-FAKE-key-0000', shown: 'rtmps://a.rtmps.youtube.com:443/live2/****', secret: 'yt-FAKE-key-0000' },
    { dest: 'kick', url: `${KICK_URL}/sk_FAKEkick0000`, shown: `${KICK_URL}/****`, secret: 'sk_FAKEkick0000' },
  ]);
  expect(t.shown).toBe(`rtmps://ingest.global-contribute.live-video.net/app/**** + rtmps://a.rtmps.youtube.com:443/live2/**** + ${KICK_URL}/****`);
  for (const k of ['live_1_FAKEmain', 'yt-FAKE-key-0000', 'sk_FAKEkick0000']) expect(t.shown).not.toContain(k);
  expect(() => target(s, 'live', '/out', 's1', 'live_1_FAKEmain', ['yt-FAKE-key-0000', null])).toThrow('no key in the Keychain for its kick destination (also 2: ozo-kick-2)');
  expect(() => target(s, 'live', '/out', 's1', 'live_1_FAKEmain', [])).toThrow('its youtube destination');
  const f = target(s, 'test', '/out', 's1', null);
  expect(f.url).toBe('/out/ozo-m-s1.flv'); expect(f.secret).toBeNull(); expect(f).not.toHaveProperty('more');
  // a single-destination stream has no `more`
  expect(target(cfg.config.streams[0], 'live', '/out', 's1', 'live_1_FAKEmain')).not.toHaveProperty('more');
});

test('also: the keys are read for every destination at start (live only), the bandwidth test on each Twitch one', async () => {
  const { streamKeys } = await import('./ozo');
  const asked: string[] = [];
  const read = (k: string) => { asked.push(k); return k === 'ozo-kick-2' ? null : `FAKE-${k}`; };
  const s = validateStreamOf({ id: 'm', dest: 'youtube', also: [{ dest: 'twitch' }, { dest: 'kick', url: KICK_URL, key: 'ozo-kick-2' }] }).spec!;
  expect(streamKeys(s, 'test', read, true)).toEqual({ key: null, alsoKeys: [] });
  expect(asked).toEqual([]); // test mode reads nothing
  const k = streamKeys(s, 'live', read, true);
  expect(asked).toEqual(['ozo-youtube-stream-key', 'ozo-twitch-stream-key', 'ozo-kick-2']);
  expect(k).toEqual({ key: 'FAKE-ozo-youtube-stream-key', alsoKeys: ['FAKE-ozo-twitch-stream-key?bandwidthtest=true', null] });
  expect(() => target(s, 'live', '/out', 's1', k.key, k.alsoKeys)).toThrow('kick destination');
  expect(streamKeys(s, 'live', read, false).alsoKeys[0]).toBe('FAKE-ozo-twitch-stream-key');
});

test('also: one encode under the lowest cap among the destinations', async () => {
  const { LIVE_KBPS } = await import('./config');
  const yt = validateStreamOf({ id: 'y', dest: 'youtube', also: [{ dest: 'kick', url: KICK_URL }] }).spec!;
  expect(encoding(yt, 'live').opts.videoKbps).toBe(6000);
  expect(encoding(yt, 'live').label).toContain('the lowest of youtube, kick');
  const withTwitch = validateStreamOf({ id: 'y', dest: 'youtube', also: [{ dest: 'twitch' }] }).spec!;
  const e = encoding(withTwitch, 'live');
  expect(e.opts).toMatchObject({ videoKbps: LIVE_KBPS.twitch.video, audioKbps: LIVE_KBPS.twitch.audio, cbr: true });
  expect(e.kbps).toBe(5960);
  expect(encoding(withTwitch, 'test').opts.copyVideo).toBe(true); // test still copies unless --encode
  expect(encoding(withTwitch, 'test', true).kbps).toBe(5960);
});

test('also: a tee output failing is logged by destination, each at most every 30 s', async () => {
  const { teeWarn } = await import('./ozo');
  const urls = ['rtmp://127.0.0.1:4001/app/ozokeyaaaa', 'rtmp://127.0.0.1:4002/live2/ozokeybbbb', 'rtmp://127.0.0.1:4003/app/ozokeycccc'];
  const lines: string[] = []; let now = 0;
  const w = teeWarn(['twitch', 'youtube', 'kick'], urls, (l) => lines.push(l), () => now);
  w('[flv @ 0x1] Failed to update header with correct duration.'); // not a tee failure: not logged
  w('[tee @ 0x2] Slave muxer #1 failed: Broken pipe, continuing with 2/3 slaves.');
  w('[tee @ 0x2] Slave muxer #1 failed: Broken pipe, continuing with 2/3 slaves.');
  w(`[tee @ 0x2] Slave '[f=flv:onfail=ignore]${urls[2]}': error opening: Connection refused`);
  w('[tee @ 0x2] Slave muxer #2 failed: Connection refused, continuing with 1/3 slaves.'); // the same failure, said again
  expect(lines.length).toBe(2);
  expect(lines[0]).toMatch(/^✗ youtube \(destination 2 of 3\): .*Slave muxer #1 failed.*the others keep going/);
  expect(lines[1]).toMatch(/^✗ kick \(destination 3 of 3\): .*error opening/);
  now = 31_000; w('[tee @ 0x2] Slave muxer #1 failed: Broken pipe, continuing with 2/3 slaves.');
  w('[tee @ 0x2] All tee outputs failed.');
  expect(lines.length).toBe(4);
  expect(lines[3]).toBe('✗ every destination: [tee @ 0x2] All tee outputs failed.');
});
