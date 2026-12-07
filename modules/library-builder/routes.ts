// bilib's server half.
//   POST /api/library-builder/stage   dev server only, this Mac only: one item (multipart: a .wav,
//                                     optional .mid, a .json sidecar; info {batch, name, genre, tags, tempo, key}) into
//                                     Staging with stage.py add: kind sound, origin bilib, family = the batch, why
//                                     "starter library <genre>". The .mid and .json go beside it. Never the Pool.
//   GET  /api/library-builder/never   dev server only: the globs of Docs/never-distribute.txt (exports refuse matches).
//   POST /api/library-builder/names   flavours with AI: names from a local model (Ollama, qwen3:8b), checked. The host is
//                                     read at request time: $OZO_NAMER_OLLAMA, else namerOllama in settings. Nothing is hard-coded.
import { configFile } from '../legacy/names';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { fromThisMachine } from '../capture/routes';
import { checkNames, namePrompt, type NameItem } from './names';
import { genreById } from './plan';

const MAX_BYTES = 80 * 1024 * 1024;
const label = (s: string) => s.replace(/[^\p{L}\p{N} #._()-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

export interface StageOpts { staging: string; python?: string; project: string }

/** Stage one built item. Returns the stg id and the files written (relative to Staging). */
export function stageItem(files: { name: string; bytes: Uint8Array }[], info: Record<string, unknown>, o: StageOpts): { id: string; files: string[] } {
  const wav = files.find((f) => extname(f.name).toLowerCase() === '.wav');
  const mid = files.find((f) => extname(f.name).toLowerCase() === '.mid');
  const side = files.find((f) => extname(f.name).toLowerCase() === '.json');
  if (!wav) throw new Error('send a .wav');
  const genreId = String(info.genre ?? '');
  const genre = genreById(genreId)?.label ?? (label(genreId) || 'mixed');
  const tags = Array.isArray(info.tags) ? info.tags.map((t) => label(String(t)).replace(/,/g, ' ')).filter(Boolean).slice(0, 16) : [];
  const tmp = mkdtempSync(join(tmpdir(), 'ozo-bilib-'));
  try {
    const tmpFile = join(tmp, 'item.wav');
    writeFileSync(tmpFile, wav.bytes);
    const bpm = typeof info.tempo === 'number' && info.tempo > 0 ? String(Math.round(info.tempo)) : '';
    const args = ['add', tmpFile, '--type', 'new', '--name', label(String(info.name ?? 'bilib item')), '--origin', 'bilib',
      '--family', label(String(info.batch ?? 'bilib')), '--source', `ozo bilib (library builder): ${label(String(info.engine ?? ''))}`,
      '--tags', ['bilib', 'starter-library', ...tags].join(','), '--why', `starter library ${genre}`,
      ...(bpm ? ['--bpm', bpm] : []), ...(typeof info.key === 'string' && info.key ? ['--key', label(info.key)] : [])];
    const r = Bun.spawnSync([o.python ?? 'python3', join(o.staging, 'stage.py'), ...args], { cwd: o.project, stdout: 'pipe', stderr: 'pipe' });
    const out = r.stdout.toString();
    const m = /^(stg-\d{4,})\s+(.+)$/m.exec(out);
    if (r.exitCode !== 0 || !m) throw new Error(`stage.py add failed: ${r.stderr.toString().trim().slice(-300) || out.trim().slice(-300)}`);
    const id = m[1]!, rel = m[2]!.trim();
    const stem = join(o.staging, dirname(rel), basename(rel, extname(rel)));
    const written = [rel];
    const put = (ext: string, bytes: Uint8Array) => {
      let p = `${stem}${ext}`, n = 2;
      while (existsSync(p)) p = `${stem} (${n++})${ext}`;
      writeFileSync(p, bytes, { flag: 'wx' });
      written.push(p.slice(o.staging.length + 1));
    };
    if (mid) put('.mid', mid.bytes);
    const sc = side ? JSON.parse(new TextDecoder().decode(side.bytes)) : {};
    put('.json', new TextEncoder().encode(JSON.stringify({ ...sc, stg: id }, null, 2)));
    return { id, files: written };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** The Ollama host for names, read at every request (never stored in the repo): $OZO_NAMER_OLLAMA, else
 *  `namerOllama` in the settings file. No fallback to this machine: on a busy Mac the owner keeps models elsewhere. */
export function namerHost(): string | null {
  if (process.env.OZO_NAMER_OLLAMA) return process.env.OZO_NAMER_OLLAMA.replace(/\/+$/, '');
  const file = process.env.OZO_SETTINGS || configFile('settings.json');
  try { const h = (JSON.parse(readFileSync(file, 'utf8')) as { namerOllama?: string }).namerOllama; return h ? h.replace(/\/+$/, '') : null; } catch { return null; }
}

export function makeRoutes(o: () => StageOpts | null, dev: boolean, ai: boolean) {
  return async function routes({ req, url, p, m }: Ctx): Promise<Response | null> {
    if (!p.startsWith('/api/library-builder/')) return null;
    if (!fromThisMachine(req, url)) return fail('this Mac only', 403);
    if (p === '/api/library-builder/never' && m === 'GET') {
      const s = o();
      if (!dev || !s) return json({ globs: [] });
      const f = join(s.project, 'Docs', 'never-distribute.txt');
      const { parseNeverDistribute } = await import('./pack');
      return json({ globs: existsSync(f) ? parseNeverDistribute(readFileSync(f, 'utf8')) : [] });
    }
    if (p === '/api/library-builder/stage') {
      const s = o();
      if (!dev || !s) return fail('staging is on the dev server only', 404);
      if (m !== 'POST') return fail('POST only', 405);
      if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return fail('too big', 413);
      let form: FormData;
      try { form = await req.formData(); } catch { return fail('send multipart form data'); }
      const files: { name: string; bytes: Uint8Array }[] = [];
      for (const f of form.getAll('file')) if (f instanceof File) files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
      let info: Record<string, unknown> = {};
      try { info = JSON.parse(String(form.get('info') ?? '{}')); } catch { return fail('info: JSON'); }
      try { const r = stageItem(files, info, s); return json({ where: 'Staging/Sounds', ...r }); } catch (e) { return fail(e, 500); }
    }
    if (p === '/api/library-builder/names') {
      if (!ai) return fail('no AI in this build', 404);
      if (m !== 'POST') return fail('POST only', 405);
      const b = (await req.json().catch(() => ({}))) as { items?: NameItem[] };
      const items = (b.items ?? []).slice(0, 40);
      if (!items.length) return json({ names: {}, host: '' });
      const host = namerHost();
      if (!host) return json({ names: {}, host: '', error: 'no model host set (namerOllama in settings, or $OZO_NAMER_OLLAMA)' });
      try {
        const r = await fetch(`${host}/api/generate`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180_000),
          body: JSON.stringify({ model: 'qwen3:8b', prompt: namePrompt(items), stream: false, think: false, format: 'json', options: { temperature: 0.4 } }),
        });
        if (!r.ok) return json({ names: {}, host: new URL(host).hostname, error: `model said ${r.status}` });
        const j = (await r.json()) as { response?: string };
        return json({ names: checkNames(j.response ?? '', items.map((x) => x.id)), host: new URL(host).hostname, model: 'qwen3:8b' });
      } catch (e) { return json({ names: {}, host: new URL(host).hostname, error: e instanceof Error ? e.message : String(e) }); }
    }
    return null;
  };
}
