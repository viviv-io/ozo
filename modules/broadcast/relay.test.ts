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
  expect(t.at(-1)).toContain('rtmp_tcurl=rtmps\\://ingest');
  expect(flvArgs({ input: 'mp4' }, '/tmp/x.flv', 'rtmps://x/app')).not.toContain('-rtmp_tcurl');
});
