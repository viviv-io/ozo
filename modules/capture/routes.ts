// Capture's server half (dev server only: server/index.ts loads it under --dev, so no built flavour has it).
// Loopback only (a loopback host from a loopback origin), or the owner on the tailnet from a same-origin page (modules/tailnet).
//
//   POST /api/capture   multipart: file (one .wav and/or one .mid, or one .webm; one .json sidecar), base, info
//                       Stages the WAV (or the .webm of a video capture, or for a MIDI-only take the .mid) with stage.py add: a new stg id in
//                       Staging/Sounds and a Staging/catalog.csv row, kind sound, why "captured from <engine> by
//                       hand". The .mid and .json go next to it with the same stem. Never overwrites; nothing goes
//                       into the Pool without the owner's yes.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { ownerWrite } from '../tailnet';

const LOOP = /^(127\.\d+\.\d+\.\d+|localhost|\[?::1\]?)$/i;
const MAX_BYTES = 200 * 1024 * 1024;

/** True only when both the host asked for and the page's origin (if any) are this machine. */
export function fromThisMachine(req: Request, url: URL): boolean {
  if (!LOOP.test(url.hostname)) return false;
  const host = req.headers.get('host');
  if (host) { try { if (!LOOP.test(new URL(`http://${host}`).hostname)) return false; } catch { return false; } }
  const o = req.headers.get('origin');
  if (!o) return true;
  try { return LOOP.test(new URL(o).hostname); } catch { return false; }
}

export interface StageOpts {
  /** The project's Staging folder (holds stage.py). */
  staging: string;
  python?: string;
}

interface Incoming { name: string; bytes: Uint8Array }

const label = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/** Stage one capture. Returns the stg id and the files written (relative to Staging). */
export function stageCapture(files: Incoming[], info: Record<string, unknown>, o: StageOpts): { id: string; files: string[] } {
  const wav = files.find((f) => extname(f.name).toLowerCase() === '.wav');
  const mid = files.find((f) => extname(f.name).toLowerCase() === '.mid');
  const webm = files.find((f) => extname(f.name).toLowerCase() === '.webm');
  const side = files.find((f) => extname(f.name).toLowerCase() === '.json');
  const main = wav ?? webm ?? mid;
  if (!main) throw new Error('nothing to stage: send a .wav, a .webm or a .mid');
  const type = wav ? 'new' : webm ? 'video' : 'midi';
  const src = (info.source ?? {}) as { id?: string; name?: string };
  const engine = label(String(src.name ?? src.id ?? 'an engine')) || 'an engine';
  const preset = typeof info.preset === 'string' ? label(info.preset) : '';
  const tmp = mkdtempSync(join(tmpdir(), 'ozo-capture-'));
  try {
    const tmpFile = join(tmp, `capture${extname(main.name).toLowerCase()}`);
    writeFileSync(tmpFile, main.bytes);
    const name = `capture ${engine}${preset ? ` ${preset}` : ''}`.slice(0, 90);
    const bpm = typeof info.tempo === 'number' && info.tempo > 0 ? String(Math.round(info.tempo)) : '';
    const args = ['add', tmpFile, '--type', type, '--name', name, '--origin', 'capture',
      '--source', `ozo capture: ${engine}${preset ? ` (${preset})` : ''}, ${String(info.capturedAt ?? '')}`,
      '--tags', `capture,${label(String(src.id ?? '')) || 'engine'}${wav ? '' : `,${type}`}`,
      '--why', `captured from ${engine} by hand`, ...(bpm ? ['--bpm', bpm] : [])];
    const r = Bun.spawnSync([o.python ?? 'python3', join(o.staging, 'stage.py'), ...args], { cwd: dirname(o.staging), stdout: 'pipe', stderr: 'pipe' });
    const out = r.stdout.toString();
    const m = /^(stg-\d{4,})\s+(.+)$/m.exec(out);
    if (r.exitCode !== 0 || !m) throw new Error(`stage.py add failed: ${r.stderr.toString().trim().slice(-300) || out.trim().slice(-300)}`);
    const id = m[1]!, rel = m[2]!.trim();
    const stem = join(o.staging, dirname(rel), basename(rel, extname(rel)));
    const written = [rel];
    const put = (ext: string, bytes: Uint8Array) => {
      let p = `${stem}${ext}`, n = 2;
      while (existsSync(p)) p = `${stem} (${n++})${ext}`; // never overwrite
      writeFileSync(p, bytes, { flag: 'wx' });
      written.push(p.slice(o.staging.length + 1));
    };
    if (wav && mid) put('.mid', mid.bytes);
    put('.json', side ? new TextEncoder().encode(JSON.stringify({ ...JSON.parse(new TextDecoder().decode(side.bytes)), stg: id }, null, 2)) : new TextEncoder().encode(JSON.stringify({ ...info, stg: id }, null, 2)));
    return { id, files: written };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

export function makeRoutes(o: () => StageOpts) {
  return async function routes({ req, url, p, m }: Ctx): Promise<Response | null> {
    if (p !== '/api/capture') return null;
    if (!fromThisMachine(req, url) && !ownerWrite(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
    if (m !== 'POST') return fail('POST only', 405);
    const len = Number(req.headers.get('content-length') ?? 0);
    if (len > MAX_BYTES) return fail('too big', 413);
    let form: FormData;
    try { form = await req.formData(); } catch { return fail('send multipart form data'); }
    const files: Incoming[] = [];
    for (const f of form.getAll('file')) if (f instanceof File) files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    let info: Record<string, unknown> = {};
    try { info = JSON.parse(String(form.get('info') ?? '{}')); } catch { return fail('info: JSON'); }
    try {
      const r = stageCapture(files, info, o());
      return json({ where: 'Staging/Sounds', id: r.id, files: r.files });
    } catch (e) { return fail(e, 500); }
  };
}
