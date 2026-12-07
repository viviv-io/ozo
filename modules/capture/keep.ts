// Keep: a capture into the user's own library (the app's built flavours; the owner's dev install stages instead).
// Files land in the captures folder (settings().captures, default ~/Music/ozo Captures), which the Library lists as
// the "Captures" folder. One stem per capture, named so the Library reads its key and tempo:
//   "<tool> <engine> <preset> <key> <bpm>bpm <YYYY-MM-DD HHMMSS>.wav" (or .webm; .mid for a MIDI-only take)
// with "<stem>.mid" and "<stem>.json" (the sidecar: tool, engine, preset, key, tempo, genre, tags, time) beside it.
// Loopback only. Never overwrites: a name that exists gets " (2)", " (3)"…
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { fromThisMachine } from './routes';

const MAX_BYTES = 200 * 1024 * 1024;
const clean = (s: unknown) => String(s ?? '').replace(/[^\p{L}\p{N} #._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

export interface KeepFile { name: string; bytes: Uint8Array }

/** The stem a capture is kept under. */
export function keepStem(info: Record<string, unknown>): string {
  const src = (info.source ?? {}) as { id?: string; name?: string };
  const when = typeof info.capturedAt === 'string' ? new Date(info.capturedAt) : new Date();
  const d = Number.isNaN(when.getTime()) ? new Date() : when;
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const tool = clean(String(info.tool ?? '').replace(/^(demo|inst):/, ''));
  const engine = clean(src.name ?? src.id);
  const parts = [tool && tool !== clean(src.id) ? tool : '', engine, clean(info.preset), clean(info.key),
    typeof info.tempo === 'number' && info.tempo > 0 ? `${Math.round(info.tempo)}bpm` : '', stamp];
  return parts.filter(Boolean).join(' ').slice(0, 150);
}

/** Write one capture into `dir`. Returns the files written (names inside dir). */
export function keepCapture(files: KeepFile[], info: Record<string, unknown>, dir: string): string[] {
  const by = (ext: string) => files.find((f) => extname(f.name).toLowerCase() === ext);
  const main = by('.wav') ?? by('.webm') ?? by('.mid');
  if (!main) throw new Error('nothing to keep: send a .wav, a .webm or a .mid');
  mkdirSync(dir, { recursive: true });
  const stem = keepStem(info);
  let base = stem, n = 2;
  const taken = (b: string) => ['.wav', '.webm', '.mid', '.json'].some((e) => existsSync(join(dir, b + e)));
  while (taken(base)) base = `${stem} (${n++})`;
  const out: string[] = [];
  const put = (ext: string, bytes: Uint8Array) => { writeFileSync(join(dir, base + ext), bytes, { flag: 'wx' }); out.push(base + ext); };
  put(extname(main.name).toLowerCase(), main.bytes);
  const mid = by('.mid');
  if (mid && mid !== main) put('.mid', mid.bytes);
  let side: Record<string, unknown> = info;
  const sj = by('.json');
  if (sj) { try { side = { ...JSON.parse(new TextDecoder().decode(sj.bytes)) }; } catch { /* use info */ } }
  put('.json', new TextEncoder().encode(JSON.stringify({ ...side, file: base + extname(main.name).toLowerCase() }, null, 2)));
  return out;
}

/** POST /api/library/keep (multipart: file…, info). `dir()` is the captures folder. */
export async function keepRoute({ req, url, m }: Ctx, dir: () => string): Promise<Response> {
  if (!fromThisMachine(req, url)) return fail('this device only', 403);
  if (m !== 'POST') return fail('POST only', 405);
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return fail('too big', 413);
  let form: FormData;
  try { form = await req.formData(); } catch { return fail('send multipart form data'); }
  const files: KeepFile[] = [];
  for (const f of form.getAll('file')) if (f instanceof File) files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  let info: Record<string, unknown> = {};
  try { info = JSON.parse(String(form.get('info') ?? '{}')); } catch { return fail('info: JSON'); }
  try { return json({ where: 'your Library (Captures)', files: keepCapture(files, info, dir()) }); } catch (e) { return fail(e, 500); }
}
