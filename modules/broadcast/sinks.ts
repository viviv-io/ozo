// Where the page's chunks go. FfmpegSink pipes them into ffmpeg's stdin (to RTMP, a local FLV file or radio HLS);
// TestSink only counts them and keeps the first few megabytes as a raw capture, so the path can be tested without
// ffmpeg. Neither ever logs its arguments: an RTMP address carries the stream key.
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { emptyProgress, parseProgress, redact, type Progress } from './ffmpeg';

export interface Sink {
  readonly name: string;
  /** What the dashboard shows (never the key). */
  readonly label: string;
  readonly progress: Progress | null;
  readonly pid: number | null;
  write(chunk: Uint8Array): void;
  stop(): void;
}
export interface SinkEvents { exit: (why: string) => void; warn: (line: string) => void; /** ffmpeg has gone, for any reason (the key relay closes here). */ closed?: () => void }

export type Spawner = (argv: string[]) => { pid: number; stdin: { write(b: Uint8Array): unknown; end(): unknown; flush?(): unknown }; stdout: ReadableStream<Uint8Array>; stderr: ReadableStream<Uint8Array>; exited: Promise<number>; kill(sig?: number | NodeJS.Signals): void };
export const bunSpawner: Spawner = (argv) => Bun.spawn(argv, { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' }) as unknown as ReturnType<Spawner>;

async function lines(stream: ReadableStream<Uint8Array>, on: (text: string) => void) {
  const dec = new TextDecoder(); let buf = '';
  try {
    for await (const part of stream as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(part, { stream: true });
      let i; while ((i = buf.indexOf('\n')) >= 0) { on(buf.slice(0, i)); buf = buf.slice(i + 1); }
    }
  } catch { /* the process went away */ }
  if (buf) on(buf);
}

export class FfmpegSink implements Sink {
  progress: Progress = emptyProgress();
  private proc: ReturnType<Spawner> | null;
  private stopped = false;
  private block: string[] = [];
  readonly tail: string[] = [];
  constructor(readonly name: string, readonly label: string, bin: string, args: string[], private secrets: () => (string | null)[], ev: SinkEvents, spawn: Spawner = bunSpawner) {
    this.proc = spawn([bin, ...args]);
    void lines(this.proc.stdout, (l) => { this.block.push(l); if (l.startsWith('progress=')) { parseProgress(this.block.join('\n'), this.progress); this.block = []; } });
    void lines(this.proc.stderr, (l) => { const r = redact(l, this.secrets()).trim(); if (!r) return; this.tail.push(r); if (this.tail.length > 20) this.tail.shift(); ev.warn(r); });
    void this.proc.exited.then((code) => { const was = this.stopped; this.proc = null; try { ev.closed?.(); } catch { /* closing only */ } if (!was) ev.exit(`${this.name}: ffmpeg exited (${code})${this.tail.length ? ': ' + this.tail[this.tail.length - 1] : ''}`); });
  }
  get pid() { return this.proc?.pid ?? null; }
  write(chunk: Uint8Array) { if (!this.proc || this.stopped) return; try { this.proc.stdin.write(chunk); this.proc.stdin.flush?.(); } catch { /* exit handler reports it */ } }
  stop() {
    if (this.stopped) return; this.stopped = true;
    const p = this.proc; if (!p) return;
    try { p.stdin.end(); } catch { /* closed */ }
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 4000);
    void p.exited.then(() => clearTimeout(t));
    setTimeout(() => { try { p.kill('SIGINT'); } catch { /* gone */ } }, 1500);
  }
}

/** No ffmpeg: counts the chunks and keeps the start of the stream (up to `cap` bytes) so it can be checked. */
export class TestSink implements Sink {
  readonly name = 'test';
  readonly progress = null;
  readonly pid = null;
  bytes = 0;
  chunks = 0;
  private fd: number | null = null;
  constructor(readonly label: string, private file: string | null, private cap = 32_000_000) {
    if (file) { mkdirSync(dirname(file), { recursive: true }); this.fd = openSync(file, 'w'); }
  }
  write(chunk: Uint8Array) {
    this.chunks++; this.bytes += chunk.byteLength;
    if (this.fd !== null) {
      if (this.bytes <= this.cap) writeSync(this.fd, chunk); else { closeSync(this.fd); this.fd = null; }
    }
  }
  stop() { if (this.fd !== null) { closeSync(this.fd); this.fd = null; } }
}
