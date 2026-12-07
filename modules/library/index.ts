// Shared pieces for the server: where things live, CSV, safe paths, audio headers and peaks.
// Everything here only reads. Files are changed only by the project's own Python tools (see tools.ts).

import { existsSync, readFileSync, statSync, openSync, readSync, closeSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve, relative, sep, extname, basename } from 'node:path';
import { settings } from '../settings';
import { plugin } from '../plugin';

export const APP = resolve(import.meta.dir, '../..');
/** The open project (read once at start; settings say which). Empty until first-run setup. */
export const SANDBOX = settings().project ?? '';
export const STAGING = join(SANDBOX, 'Staging');
export const PYTHON = settings().python;
export const AUDIO_EXT = new Set(['.wav', '.wave', '.aif', '.aiff', '.mp3', '.m4a', '.flac', '.ogg']);

/** The catalogs the page may read, by short name (the project plugin lists them). Read-only. */
export const CATALOGS: Record<string, string> = plugin.catalogs ?? {};

/** RFC 4180-ish CSV: quotes, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export interface Table { columns: string[]; rows: Record<string, string>[]; path: string; modified: number }

export function readCatalog(name: string): Table {
  const rel = CATALOGS[name];
  if (!rel) return { columns: [], rows: [], path: '', modified: 0 };
  const path = join(SANDBOX, rel);
  if (!existsSync(path)) return { columns: [], rows: [], path: rel, modified: 0 };
  const [head = [], ...body] = parseCsv(readFileSync(path, 'utf8'));
  const rows = body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  return { columns: head, rows, path: rel, modified: statSync(path).mtimeMs };
}

/** A path relative to the project folder, refused if it climbs out. Symlinks inside are fine (staging pool links). */
export function inSandbox(rel: string): string {
  const p = resolve(SANDBOX, rel.replace(/^\/+/, ''));
  if (p !== SANDBOX && !p.startsWith(SANDBOX + sep)) throw new Error('outside the project folder');
  return p;
}

/** Folders the song picker may list (read-only). */
export const BROWSE_ROOTS = () => {
  const s = settings();
  const roots = [...s.roots];
  if (SANDBOX && !roots.some((r) => r.path === SANDBOX)) roots.unshift({ id: 'project', label: 'Project', path: SANDBOX });
  return roots;
};

export function inRoot(rootId: string, rel: string): string {
  const root = BROWSE_ROOTS().find((r) => r.id === rootId);
  if (!root) throw new Error('unknown root');
  const p = resolve(root.path, rel.replace(/^\/+/, ''));
  if (p !== root.path && !p.startsWith(root.path + sep)) throw new Error('outside root');
  return p;
}

/** A page path: project-relative, or root:<id>/<path> for a folder you added. */
export function resolvePath(p: string): string {
  const rm = /^root:([\w-]+)\/(.*)$/.exec(p);
  return rm ? inRoot(rm[1], rm[2]) : inSandbox(p);
}

export function rel(p: string): string { return relative(SANDBOX, p); }

export function listDir(abs: string) {
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true })
    .filter((d) => !d.name.startsWith('.'))
    .map((d) => {
      const full = join(abs, d.name);
      let size = 0, mtime = 0, dir = d.isDirectory();
      try { const s = statSync(full); size = s.size; mtime = s.mtimeMs; dir = s.isDirectory(); } catch { /* broken link */ }
      return { name: d.name, dir, size, mtime, audio: !dir && AUDIO_EXT.has(extname(d.name).toLowerCase()), als: !dir && d.name.endsWith('.als') };
    })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// ---------- audio headers ----------

export interface AudioInfo { format: 'wav' | 'aiff'; channels: number; rate: number; bits: number; float: boolean; dataOffset: number; dataBytes: number; seconds: number; bigEndian: boolean }

function readHead(path: string, n = 65536): Buffer {
  const fd = openSync(path, 'r');
  try { const b = Buffer.alloc(n); const got = readSync(fd, b, 0, n, 0); return b.subarray(0, got); } finally { closeSync(fd); }
}

function ext80(b: Buffer, o: number): number {
  const e = b.readUInt16BE(o) & 0x7fff; const m = Number(b.readBigUInt64BE(o + 2));
  return m * Math.pow(2, e - 16383 - 63);
}

/** WAV (PCM 16/24/32, float 32) and AIFF/AIFC headers. Null for anything else. */
export function audioInfo(path: string): AudioInfo | null {
  let b: Buffer;
  try { b = readHead(path); } catch { return null; }
  const size = statSync(path).size;
  const id = b.toString('ascii', 0, 4), kind = b.toString('ascii', 8, 12);
  if ((id === 'RIFF' || id === 'RF64') && kind === 'WAVE') {
    let i = 12, ch = 2, rate = 44100, bits = 16, float = false;
    while (i + 8 <= b.length) {
      const cid = b.toString('ascii', i, i + 4); const n = b.readUInt32LE(i + 4);
      if (cid === 'fmt ') {
        const tag = b.readUInt16LE(i + 8); ch = b.readUInt16LE(i + 10); rate = b.readUInt32LE(i + 12); bits = b.readUInt16LE(i + 22);
        float = tag === 3 || (tag === 0xfffe && b.length > i + 32 && b.readUInt16LE(i + 32) === 3);
      } else if (cid === 'data') {
        const bytes = n === 0xffffffff || n === 0 ? size - (i + 8) : Math.min(n, size - (i + 8));
        return { format: 'wav', channels: ch, rate, bits, float, dataOffset: i + 8, dataBytes: bytes, seconds: bytes / (ch * (bits / 8) * rate), bigEndian: false };
      }
      i += 8 + n + (n % 2);
    }
    return null;
  }
  if (id === 'FORM' && (kind === 'AIFF' || kind === 'AIFC')) {
    let i = 12, ch = 2, rate = 44100, bits = 16, float = false, frames = 0;
    let little = false;
    while (i + 8 <= b.length) {
      const cid = b.toString('ascii', i, i + 4); const n = b.readUInt32BE(i + 4);
      if (cid === 'COMM') {
        ch = b.readInt16BE(i + 8); frames = b.readUInt32BE(i + 10); bits = b.readInt16BE(i + 14); rate = ext80(b, i + 16);
        if (kind === 'AIFC') { const comp = b.toString('ascii', i + 26, i + 30); float = comp === 'fl32' || comp === 'FL32'; little = comp === 'sowt'; }
      } else if (cid === 'SSND') {
        const off = b.readUInt32BE(i + 8);
        const start = i + 16 + off;
        return { format: 'aiff', channels: ch, rate, bits, float, dataOffset: start, dataBytes: frames * ch * (bits / 8), seconds: frames / rate, bigEndian: !little };
      }
      i += 8 + n + (n % 2);
    }
  }
  return null;
}

const peakCache = new Map<string, { mtime: number; peaks: number[]; info: AudioInfo }>();

/** Min/max pairs for a waveform drawing, read in strides so long takes stay quick. */
export function peaks(path: string, buckets = 600): { peaks: number[]; seconds: number; rate: number; channels: number } | null {
  const st = statSync(path);
  const key = `${path}|${buckets}`;
  const hit = peakCache.get(key);
  if (hit && hit.mtime === st.mtimeMs) return { peaks: hit.peaks, seconds: hit.info.seconds, rate: hit.info.rate, channels: hit.info.channels };
  const info = audioInfo(path);
  if (!info || ![16, 24, 32].includes(info.bits)) return null;
  const bps = info.bits / 8, frame = bps * info.channels;
  const frames = Math.floor(info.dataBytes / frame);
  if (frames <= 0) return null;
  const per = Math.max(1, Math.floor(frames / buckets));
  // At most ~2048 sampled frames per bucket so a 20-minute take costs the same as a one-shot.
  const step = Math.max(1, Math.floor(per / 2048));
  const fd = openSync(path, 'r');
  const out: number[] = [];
  try {
    const chunk = Buffer.alloc(per * frame);
    for (let k = 0; k < buckets && k * per < frames; k++) {
      const got = readSync(fd, chunk, 0, chunk.length, info.dataOffset + k * per * frame);
      let lo = 0, hi = 0;
      for (let f = 0; f + frame <= got; f += frame * step) {
        let v: number;
        if (info.float && bps === 4) v = info.bigEndian ? chunk.readFloatBE(f) : chunk.readFloatLE(f);
        else if (bps === 2) v = (info.bigEndian ? chunk.readInt16BE(f) : chunk.readInt16LE(f)) / 32768;
        else if (bps === 3) v = (info.bigEndian ? chunk.readIntBE(f, 3) : chunk.readIntLE(f, 3)) / 8388608;
        else v = (info.bigEndian ? chunk.readInt32BE(f) : chunk.readInt32LE(f)) / 2147483648;
        if (v < lo) lo = v; if (v > hi) hi = v;
      }
      out.push(Math.round(lo * 1000) / 1000, Math.round(hi * 1000) / 1000);
    }
  } finally { closeSync(fd); }
  peakCache.set(key, { mtime: st.mtimeMs, peaks: out, info });
  if (peakCache.size > 800) peakCache.delete(peakCache.keys().next().value!);
  return { peaks: out, seconds: info.seconds, rate: info.rate, channels: info.channels };
}

export function mime(path: string): string {
  const e = extname(path).toLowerCase();
  return ({ '.wav': 'audio/wav', '.wave': 'audio/wav', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.ogg': 'audio/ogg' } as Record<string, string>)[e] ?? 'application/octet-stream';
}

/** Serve a file with Range support (audio scrubbing). */
export function serveFile(path: string, req: Request): Response {
  const size = statSync(path).size;
  const file = Bun.file(path);
  const range = req.headers.get('range');
  const type = mime(path);
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let s = m && m[1] ? Number(m[1]) : 0, e = m && m[2] ? Number(m[2]) : size - 1;
    if (m && !m[1] && m[2]) { s = Math.max(0, size - Number(m[2])); e = size - 1; }
    e = Math.min(e, size - 1);
    return new Response(file.slice(s, e + 1), { status: 206, headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${s}-${e}/${size}`, 'Content-Length': String(e - s + 1) } });
  }
  return new Response(file, { headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(size) } });
}

export function frontMatterDescription(md: string): string {
  const m = /^---\n([\s\S]*?)\n---/.exec(md);
  const d = m && /description:\s*(.*)/.exec(m[1]);
  return d ? d[1].trim() : '';
}

export function realOrSame(p: string): string { try { return realpathSync(p); } catch { return p; } }
export { basename, join, extname };
