import { expect, test } from 'bun:test';
import net from 'node:net';
import { flvArgs, teeArgs } from './ffmpeg';
import { HANDSHAKE, KeySwap, parseTarget, placeholder, startRelay, SWAPS } from './relay';

const KEY = 'live_000000000_FAKEfakeFAKEfake00'; // a made-up key: never a real one in a test

test('parseTarget reads rtmp and rtmps addresses', () => {
  expect(parseTarget(`rtmps://ingest.global-contribute.live-video.net/app/${KEY}`)).toEqual({ tls: true, host: 'ingest.global-contribute.live-video.net', port: 443, app: 'app', key: KEY });
  expect(parseTarget(`rtmp://a.rtmp.youtube.com/live2/${KEY}`)).toMatchObject({ tls: false, port: 1935, app: 'live2' });
  expect(parseTarget(`rtmp://127.0.0.1:19350/app/sub/${KEY}`)).toMatchObject({ port: 19350, app: 'app/sub', key: KEY });
  expect(parseTarget('/tmp/file.flv')).toBeNull();
  expect(parseTarget('rtmp://host/onlyapp')).toBeNull();
});

test('the stand-in has the key\'s length and none of it', () => {
  const p = placeholder(KEY.length);
  expect(p.length).toBe(KEY.length);
  expect(p).not.toContain('/');
  expect(p.startsWith('ozokey')).toBe(true);
  expect(() => placeholder(4)).toThrow();
});

const hs = () => Buffer.alloc(HANDSHAKE, 7);
const msg = (s: string) => Buffer.concat([Buffer.from([2, 0, s.length]), Buffer.from(s), Buffer.from('live')]);

test('KeySwap swaps the stand-in after the handshake, three times, and leaves the handshake alone', () => {
  const p = placeholder(KEY.length);
  const sw = new KeySwap(Buffer.from(p), Buffer.from(KEY));
  // a stand-in hidden in the handshake bytes is not touched (it is random data there)
  const h = hs(); Buffer.from(p).copy(h, 100);
  const out1 = sw.push(h);
  expect(out1.toString('latin1')).toContain(p);
  const out = Buffer.concat([sw.push(msg(p)), sw.push(msg(p)), sw.push(msg(p)), sw.push(msg(p))]).toString('latin1');
  expect(sw.done).toBe(SWAPS);
  expect(out.split(KEY).length - 1).toBe(3);
  expect(out).toContain(p); // the fourth one is past the swaps (ffmpeg never sends one)
});

test('KeySwap finds a stand-in split across chunks, at any cut', () => {
  const p = placeholder(KEY.length);
  const body = Buffer.concat([hs(), Buffer.from('connect'), msg(p), Buffer.from('more')]);
  for (let cut = HANDSHAKE; cut < body.length; cut++) {
    const sw = new KeySwap(Buffer.from(p), Buffer.from(KEY));
    const out = Buffer.concat([sw.push(body.subarray(0, cut)), sw.push(body.subarray(cut)), sw.flush()]);
    expect(out.length).toBe(body.length);
    expect(out.toString('latin1')).toContain(KEY);
    expect(out.toString('latin1')).not.toContain(p);
  }
});

test('KeySwap holds back only a possible start of the stand-in, and flush gives it back', () => {
  const p = placeholder(KEY.length);
  const sw = new KeySwap(Buffer.from(p), Buffer.from(KEY));
  sw.push(hs());
  const a = sw.push(Buffer.from('abc' + p.slice(0, 5)));
  expect(a.toString()).toBe('abc');
  expect(sw.flush().toString()).toBe(p.slice(0, 5));
  expect(sw.push(Buffer.from('xyz')).toString()).toBe('xyz');
});

test('KeySwap never changes the caller\'s buffer', () => {
  const p = placeholder(KEY.length);
  const sw = new KeySwap(Buffer.from(p), Buffer.from(KEY));
  sw.push(hs());
  const m = msg(p); const copy = Buffer.from(m);
  sw.push(m);
  expect(m.equals(copy)).toBe(true);
});

test('the relay listens on loopback only, takes one connection, and the ingest gets the key while the client only knew the stand-in', async () => {
  const got: Buffer[] = [];
  const ingest = net.createServer((s) => { s.on('data', (d) => got.push(Buffer.from(d))); s.write('S0S1S2'); });
  await new Promise<void>((r) => ingest.listen(0, '127.0.0.1', () => r()));
  const port = (ingest.address() as net.AddressInfo).port;
  const relay = startRelay(`rtmp://127.0.0.1:${port}/app/${KEY}`);
  expect(relay.url).toMatch(/^rtmp:\/\/127\.0\.0\.1:\d+\/app\/ozokey/);
  expect(relay.url).not.toContain(KEY);
  expect(relay.tcUrl).toBe(`rtmp://127.0.0.1:${port}/app`);
  const stand = relay.url.split('/').pop()!;
  const fromServer: Buffer[] = [];
  const c = net.connect(relay.port, '127.0.0.1');
  c.on('data', (d) => fromServer.push(Buffer.from(d)));
  await new Promise<void>((r) => c.on('connect', () => r()));
  c.write(hs()); c.write(msg(stand)); c.write(msg(stand)); c.write(msg(stand));
  await Bun.sleep(300);
  // a second client is refused: the listener closed when ffmpeg connected
  const second = await new Promise<string>((r) => { const s = net.connect(relay.port, '127.0.0.1'); s.on('error', () => r('refused')); s.on('connect', () => { s.on('close', () => r('closed')); }); });
  expect(['refused', 'closed']).toContain(second);
  const all = Buffer.concat(got).toString('latin1');
  expect(all.split(KEY).length - 1).toBe(3);
  expect(all).not.toContain(stand);
  expect(Buffer.concat(fromServer).toString()).toBe('S0S1S2');
  expect(relay.swaps()).toBe(3);
  c.destroy(); relay.close(); ingest.close();
});

test('live ffmpeg arguments name only the loopback relay and the keyless ingest', () => {
  const relay = { url: 'rtmp://127.0.0.1:5000/app/ozokeyabc123', tcUrl: 'rtmps://ingest.global-contribute.live-video.net/app' };
  const a = flvArgs({ input: 'mp4' }, relay.url, relay.tcUrl);
  expect(a.at(-1)).toBe(relay.url);
  expect(a).toContain('-rtmp_tcurl');
  expect(a.join(' ')).not.toContain(KEY);
  const t = teeArgs({ input: 'mp4' }, [relay.url, 'rtmp://127.0.0.1:5001/live2/ozokeyxyz789'], [relay.tcUrl, 'rtmp://a.rtmp.youtube.com/live2']);
  expect(t.at(-1)).toContain('rtmp_tcurl=rtmps\\\\://ingest');
  expect(flvArgs({ input: 'mp4' }, '/tmp/x.flv', 'rtmps://x/app')).not.toContain('-rtmp_tcurl');
});

test('any rtmps host works, not only Twitch or YouTube: a Kick account ingest gets the key over TLS on 443', async () => {
  const KICK_KEY = 'sk_us-west-2_FAKEfakeFAKEfake0000'; // made up
  const host = 'abc123def456.global-contribute.live-video.net';
  expect(parseTarget(`rtmps://${host}/app/${KICK_KEY}`)).toEqual({ tls: true, host, port: 443, app: 'app', key: KICK_KEY });
  const got: Buffer[] = [];
  const ingest = net.createServer((s) => { s.on('data', (d) => got.push(Buffer.from(d))); });
  await new Promise<void>((r) => ingest.listen(0, '127.0.0.1', () => r()));
  const port = (ingest.address() as net.AddressInfo).port;
  let asked: { tls: boolean; host: string; port: number } | null = null;
  // the test stands in for the TLS connection; the relay would open tls.connect({ host, servername: host, port: 443 })
  const relay = startRelay(`rtmps://${host}/app/${KICK_KEY}`, { connect: (t) => { asked = { tls: t.tls, host: t.host, port: t.port }; return net.connect(port, '127.0.0.1'); } });
  expect(relay.url).toMatch(/^rtmp:\/\/127\.0\.0\.1:\d+\/app\/ozokey/);
  expect(relay.url).not.toContain(KICK_KEY);
  expect(relay.tcUrl).toBe(`rtmps://${host}/app`);
  const stand = relay.url.split('/').pop()!;
  expect(stand.length).toBe(KICK_KEY.length);
  const c = net.connect(relay.port, '127.0.0.1');
  await new Promise<void>((r) => c.on('connect', () => r()));
  c.write(hs()); c.write(msg(stand)); c.write(msg(stand)); c.write(msg(stand));
  await Bun.sleep(300);
  expect(asked!).toEqual({ tls: true, host, port: 443 });
  expect(Buffer.concat(got).toString('latin1').split(KICK_KEY).length - 1).toBe(3);
  expect(relay.swaps()).toBe(3);
  c.destroy(); relay.close(); ingest.close();
});

test('YouTube over RTMPS: the relay opens TLS to the ingest, names a.rtmps.youtube.com (SNI), and nothing goes in the clear', async () => {
  const { YOUTUBE_RTMPS } = await import('./ffmpeg');
  const host = 'a.rtmps.youtube.com';
  expect(parseTarget(`${YOUTUBE_RTMPS}/${KEY}`)).toEqual({ tls: true, host, port: 443, app: 'live2', key: KEY });
  // a plain TCP listener stands where the ingest would be: what arrives must be a TLS ClientHello, not RTMP
  const got: Buffer[] = [];
  const ingest = net.createServer((s) => { s.on('data', (d) => { got.push(Buffer.from(d)); s.destroy(); }); s.on('error', () => {}); });
  await new Promise<void>((r) => ingest.listen(0, '127.0.0.1', () => r()));
  const port = (ingest.address() as net.AddressInfo).port;
  const lines: string[] = [];
  const relay = startRelay(`${YOUTUBE_RTMPS}/${KEY}`, { via: { host: '127.0.0.1', port }, log: (l) => lines.push(l) });
  expect(relay.url).toMatch(/^rtmp:\/\/127\.0\.0\.1:\d+\/live2\/ozokey/);
  expect(relay.url).not.toContain(KEY);
  expect(relay.tcUrl).toBe(`rtmps://${host}/live2`);
  const stand = relay.url.split('/').pop()!;
  const c = net.connect(relay.port, '127.0.0.1'); c.on('error', () => {});
  await new Promise<void>((r) => c.on('connect', () => r()));
  c.write(hs()); c.write(msg(stand)); c.write(msg(stand)); c.write(msg(stand));
  await Bun.sleep(300);
  const first = Buffer.concat(got);
  expect(first[0]).toBe(0x16); // a TLS handshake record
  expect(first[5]).toBe(0x01); // ClientHello
  expect(first.includes(Buffer.from(host))).toBe(true); // the server name the certificate is checked against
  expect(first.includes(Buffer.alloc(64, 7))).toBe(false); // the RTMP handshake bytes are not in the clear
  expect(first.toString('latin1')).not.toContain(KEY);
  c.destroy(); relay.close(); ingest.close();
});

test('one encode to several platforms: a relay each, the tee names only their stand-ins, each output on its own (onfail=ignore)', async () => {
  const { YOUTUBE_RTMPS, TWITCH_RTMPS, teeFailure } = await import('./ffmpeg');
  const YT_KEY = 'abcd-efgh-ijkl-mnop-qrst', KICK_KEY = 'sk_us-west-2_FAKEfakeFAKEfake0000'; // made up
  const KICK = 'rtmps://abc123def456.global-contribute.live-video.net/app';
  const got = new Map<string, Buffer[]>();
  const servers = await Promise.all([0, 1, 2].map(async (i) => {
    const s = net.createServer((c) => { c.on('data', (d) => got.set(String(i), [...(got.get(String(i)) ?? []), Buffer.from(d)])); });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
    return s;
  }));
  const port = (i: number) => (servers[i].address() as net.AddressInfo).port;
  const targets = [`${TWITCH_RTMPS}/${KEY}`, `${YOUTUBE_RTMPS}/${YT_KEY}`, `${KICK}/${KICK_KEY}`];
  const relays = targets.map((t, i) => startRelay(t, { connect: () => net.connect(port(i), '127.0.0.1') }));
  const args = teeArgs({ input: 'webm', cbr: true }, relays.map((r) => r.url), relays.map((r) => r.tcUrl));
  const line = args.join(' ');
  for (const k of [KEY, YT_KEY, KICK_KEY]) expect(line).not.toContain(k);
  const outs = args.at(-1)!.split('|');
  expect(outs.length).toBe(3);
  for (const [i, o] of outs.entries()) { expect(o).toContain('onfail=ignore'); expect(o.endsWith(relays[i].url)).toBe(true); }
  expect(outs[1]).toContain('rtmp_tcurl=rtmps\\\\://a.rtmps.youtube.com/live2');
  // each relay hands its own key to its own ingest only
  for (const [i, r] of relays.entries()) {
    const c = net.connect(r.port, '127.0.0.1');
    await new Promise<void>((ok) => c.on('connect', () => ok()));
    const stand = r.url.split('/').pop()!;
    c.write(hs()); c.write(msg(stand)); c.write(msg(stand)); c.write(msg(stand));
    await Bun.sleep(200);
    const all = Buffer.concat(got.get(String(i)) ?? []).toString('latin1');
    expect(all.split([KEY, YT_KEY, KICK_KEY][i]).length - 1).toBe(3);
    for (const [j, k] of [KEY, YT_KEY, KICK_KEY].entries()) if (j !== i) expect(all).not.toContain(k);
    c.destroy();
  }
  // ffmpeg's word that one output failed names it by number or by its (keyless) address
  const urls = relays.map((r) => r.url);
  expect(teeFailure('[tee @ 0x1] Slave muxer #2 failed: Connection reset by peer, continuing with 2/3 slaves.', urls)).toEqual({ index: 2 });
  expect(teeFailure(`[tee @ 0x1] Slave '[f=flv:onfail=ignore]${urls[1]}': error opening: I/O error`, urls)).toEqual({ index: 1 });
  expect(teeFailure('[tee @ 0x1] All tee outputs failed.', urls)).toEqual({ index: null });
  expect(teeFailure('[flv @ 0x1] Failed to update header', urls)).toBeNull();
  for (const r of relays) r.close();
  for (const s of servers) s.close();
});

test.skipIf(!Bun.which('ffmpeg'))('ffmpeg takes the tee as written: each output connects with its own tcUrl, and one failing leaves the next going', async () => {
  // a tiny CPU-only encode (64x64 test pattern) into two fake ingests on 127.0.0.1; the first refuses the connection
  const got: Buffer[] = [];
  const refuse = net.createServer((c) => c.destroy());
  const ingest = net.createServer((c) => {
    let shook = false; c.on('error', () => {});
    c.on('data', (d) => { got.push(Buffer.from(d)); const all = Buffer.concat(got); if (!shook && all.length >= 1537) { shook = true; c.write(Buffer.concat([Buffer.from([3]), Buffer.alloc(1536), all.subarray(1, 1537)])); } });
  });
  await Promise.all([refuse, ingest].map((s) => new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))));
  const port = (s: net.Server) => (s.address() as net.AddressInfo).port;
  const urls = [`rtmp://127.0.0.1:${port(refuse)}/app/ozokeyfirst`, `rtmp://127.0.0.1:${port(ingest)}/live2/ozokeysecond`];
  const tee = teeArgs({ input: 'webm' }, urls, ['rtmps://first.example/app', 'rtmps://a.rtmps.youtube.com/live2']).at(-1)!;
  const p = Bun.spawn(['ffmpeg', '-hide_banner', '-loglevel', 'warning', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=5', '-f', 'lavfi', '-i', 'sine', '-map', '0:v', '-map', '1:a', '-t', '1', '-c:v', 'flv1', '-c:a', 'aac', '-f', 'tee', '-flags', '+global_header', tee], { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' });
  let err = ''; void (async () => { for await (const c of p.stderr as unknown as AsyncIterable<Uint8Array>) err += new TextDecoder().decode(c); })();
  for (let i = 0; i < 40 && !Buffer.concat(got).includes('tcUrl'); i++) await Bun.sleep(100);
  p.kill(9); await p.exited; refuse.close(); ingest.close();
  const all = Buffer.concat(got).toString('latin1').replace(/\xc3/g, ''); // drop RTMP chunk headers inside long strings
  expect(err).not.toContain('No option found');
  expect(all).toContain('rtmps://a.rtmps.youtube.com/live2');
  const { teeFailure } = await import('./ffmpeg');
  expect(err.split('\n').map((l) => teeFailure(l, urls)).find((f) => f)).toEqual({ index: 0 });
});
