// The key relay: keeps a stream key out of every process's argv (which `ps` shows to anything on the Mac).
// ffmpeg publishes to rtmp://127.0.0.1:<port>/<app>/<placeholder>, a stand-in of the key's exact length. This relay
// runs inside the runner's own process, accepts that one connection, swaps the stand-in for the key in the RTMP
// commands (releaseStream, FCPublish, publish) and carries the bytes on to the real ingest, over TLS for rtmps.
// The key exists only in this process's memory. ffmpeg itself only ever talks to 127.0.0.1.
// AMF strings carry their length, so a same-length swap keeps every RTMP message intact.
import net from 'node:net';
import tls from 'node:tls';
import { Transform, type TransformCallback } from 'node:stream';

/** The RTMP handshake the client sends (C0 + C1 + C2): random bytes, never scanned. */
export const HANDSHAKE = 1 + 1536 + 1536;
/** Past this many bytes after the handshake the publish commands are long done: bytes pass through unscanned. */
export const SCAN_BYTES = 256 * 1024;
/** releaseStream, FCPublish and publish each name the stream once. */
export const SWAPS = 3;

export interface IngestTarget { tls: boolean; host: string; port: number; app: string; key: string }
/** rtmp(s)://host[:port]/app[/more]/key → its parts. Null when it isn't one. */
export function parseTarget(url: string): IngestTarget | null {
  const m = url.match(/^(rtmps?):\/\/([^/:\s]+)(?::(\d+))?\/(.+)\/([^/\s]+)$/);
  if (!m) return null;
  const secure = m[1] === 'rtmps';
  return { tls: secure, host: m[2], port: m[3] ? Number(m[3]) : secure ? 443 : 1935, app: m[4], key: m[5] };
}

/** A stand-in the same length as the key: no secret in it, and no slash, so ffmpeg reads it as the play path. */
export function placeholder(len: number, rand: () => number = Math.random): string {
  if (len < 8) throw new Error('a stream key is at least 8 characters');
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = 'ozokey';
  while (s.length < len) s += abc[Math.floor(rand() * abc.length)];
  return s.slice(0, len);
}

/** Swaps `from` for `to` (same length) in a byte stream, past the handshake and within the scan window. Holds back
 *  only a tail that could be the start of `from`, and only until the next chunk or a short timeout. Pure apart from
 *  the timer it is handed. */
export class KeySwap {
  done = 0;
  private seen = 0;
  private held: Buffer = Buffer.alloc(0);
  constructor(private from: Buffer, private to: Buffer) { if (from.length !== to.length) throw new Error('same length only'); }
  get scanning() { return this.done < SWAPS && this.seen < HANDSHAKE + SCAN_BYTES; }
  /** The bytes that may go on now. */
  push(chunk: Buffer): Buffer {
    if (!this.scanning && !this.held.length) { this.seen += chunk.length; return chunk; }
    let buf: Buffer = this.held.length ? Buffer.concat([this.held, chunk]) : chunk;
    const start = this.seen; // stream offset of buf[0] (held bytes are not counted until they go on)
    this.held = Buffer.alloc(0);
    this.seen = start + buf.length;
    // the handshake part of this buffer passes untouched
    const skip = Math.max(0, Math.min(buf.length, HANDSHAKE - start));
    if (skip === buf.length || this.done >= SWAPS) return buf;
    buf = Buffer.from(buf); // our own copy, so the caller's chunk is never changed
    let i = skip;
    for (;;) {
      const at = buf.indexOf(this.from, i);
      if (at < 0) break;
      this.to.copy(buf, at); this.done++; i = at + this.from.length;
      if (this.done >= SWAPS) return buf;
    }
    // a tail that may be the first part of the stand-in waits for the next chunk
    for (let k = Math.min(this.from.length - 1, buf.length - Math.max(i, skip)); k > 0; k--) {
      if (buf.subarray(buf.length - k).equals(this.from.subarray(0, k))) { this.held = buf.subarray(buf.length - k); this.seen -= k; return buf.subarray(0, buf.length - k); }
    }
    return buf;
  }
  /** Whatever is held back (the timeout, or the end of the stream). */
  flush(): Buffer { const h = this.held; this.seen += h.length; this.held = Buffer.alloc(0); return h; }
}

class SwapStream extends Transform {
  private t: ReturnType<typeof setTimeout> | null = null;
  constructor(private swap: KeySwap) { super(); }
  override _transform(chunk: Buffer, _e: BufferEncoding, cb: TransformCallback) {
    if (this.t) { clearTimeout(this.t); this.t = null; }
    const out = this.swap.push(chunk);
    if (out.length) this.push(out);
    // never sit on bytes the server is waiting for
    this.t = setTimeout(() => { this.t = null; const h = this.swap.flush(); if (h.length) this.push(h); }, 150);
    cb();
  }
  override _flush(cb: TransformCallback) { if (this.t) clearTimeout(this.t); const h = this.swap.flush(); if (h.length) this.push(h); cb(); }
}

export interface Relay {
  /** What ffmpeg is given: loopback, with the stand-in where the key was. */
  url: string;
  /** The real ingest address without the key (ffmpeg's -rtmp_tcurl, so the connect looks like a direct one). */
  tcUrl: string;
  port: number;
  /** How many stand-ins were swapped on the connection so far (3 once publishing). */
  swaps(): number;
  close(): void;
}
export interface RelayOpts {
  /** Tests: connect somewhere else instead of the parsed host (the TLS name stays the parsed host). */
  connect?: (t: IngestTarget) => net.Socket;
  /** Tests: dial this host and port instead, with everything else as for the real ingest (TLS for rtmps, its name). */
  via?: { host: string; port: number };
  log?: (line: string) => void;
}

/** The connection to the ingest: TLS for rtmps (the ingest's own name for SNI and the certificate check), plain TCP
 *  for rtmp. `via` (tests) only changes where it dials. */
export function dialIngest(t: IngestTarget, via?: { host: string; port: number }): net.Socket {
  const host = via?.host ?? t.host, port = via?.port ?? t.port;
  return t.tls ? tls.connect({ host, port, servername: t.host }) : net.connect({ host, port });
}

/** Starts a one-connection relay to `target` (an rtmp(s) address with the key). The listener closes once ffmpeg
 *  has connected, so nothing else on the Mac can use the key through it. */
export function startRelay(target: string, o: RelayOpts = {}): Relay {
  const t = parseTarget(target);
  if (!t) throw new Error('not an rtmp(s)://host/app/key address');
  const stand = placeholder(t.key.length);
  const swap = new KeySwap(Buffer.from(stand), Buffer.from(t.key));
  const log = o.log ?? (() => {});
  let client: net.Socket | null = null, up: net.Socket | null = null;
  const server = net.createServer({ pauseOnConnect: true }, (c) => {
    if (client) { c.destroy(); return; }
    client = c; server.close();
    up = o.connect ? o.connect(t) : dialIngest(t, o.via);
    const end = (why: string) => { if (why) log(`relay: ${why}`); client?.destroy(); up?.destroy(); };
    up.on('error', (e) => end(`ingest: ${(e as Error).message}`));
    c.on('error', () => end(''));
    up.on('close', () => end(''));
    c.on('close', () => end(''));
    c.pipe(new SwapStream(swap)).pipe(up);
    up.pipe(c);
    c.resume();
  });
  server.listen(0, '127.0.0.1');
  const addr = server.address();
  if (!addr || typeof addr === 'string') { server.close(); throw new Error('the relay could not listen'); }
  const base = `rtmp://127.0.0.1:${addr.port}/${t.app}`;
  return {
    url: `${base}/${stand}`,
    tcUrl: `${t.tls ? 'rtmps' : 'rtmp'}://${t.host}${(t.tls && t.port !== 443) || (!t.tls && t.port !== 1935) ? `:${t.port}` : ''}/${t.app}`,
    port: addr.port,
    swaps: () => swap.done,
    close() { try { server.close(); } catch { /* closed */ } client?.destroy(); up?.destroy(); },
  };
}
