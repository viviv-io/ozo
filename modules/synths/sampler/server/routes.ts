// The sampler's server half: the only file of the sampler that depends on ozo. Loopback only (the server binds
// 127.0.0.1, and writes refuse any other origin).
//
//   GET  /api/sampler/sounds[?staged=1]   approved Pool items (vt ids); waiting staged items too only with staged=1
//   GET  /api/sampler/audio?id=<vt id>    the sound's file, found by id in the catalog (Range supported). Ids not in
//                                         the list are refused, so only listed sounds can be played; an stg id
//                                         also needs staged=1.
//   GET  /api/sampler/kits                saved kits;  GET /api/sampler/kits/<name>  one kit
//   POST /api/sampler/kits                save a kit (ids and settings only; validateKit refuses anything else)
//   POST /api/sampler/plays               { plays: [{ id, count }], kit } appended to the plays log for credits
//
// Kits and the plays log live in the project's sampler folder: $OZO_SAMPLER_DIR, else <project>/Staging/ozo/sampler
// (kits/*.json, plays.csv). The sampler never copies audio anywhere.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { body, fail, json, type Ctx } from '../../../../server/http';
import { STAGING, resolvePath, serveFile } from '../../../library';
import { sounds } from '../../../library/sounds';
import { loopback } from '../../../mode';
import { FAMILIES } from '../../../tags';
import { SOUND_ID, kitSlug, listable, validateKit } from '../kit';

const DIR = () => process.env.OZO_SAMPLER_DIR ?? join(STAGING, 'ozo', 'sampler');
const MOODS = new Set(FAMILIES.find((f) => f.id === 'mood')?.words ?? []);

/** The sounds the sampler may list, with the catalog path kept on the server side only. */
function catalog(staged: boolean) {
  const rows = sounds(staged ? ['pool', 'staging'] : ['pool']);
  const paths = new Map(rows.map((r) => [r.id, r.path]));
  return { items: listable(rows, staged, MOODS), paths };
}

/** A write from a page on this machine only: no Origin (curl, tests) or a loopback one. */
function sameMachine(req: Request): boolean {
  const o = req.headers.get('origin');
  if (!o) return true;
  try { return loopback(new URL(o).hostname); } catch { return false; }
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export async function routes({ req, p, q, m }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/sampler/')) return null;
  if (p === '/api/sampler/sounds' && m === 'GET') {
    const staged = q.get('staged') === '1';
    return json({ staged, items: catalog(staged).items });
  }
  if (p === '/api/sampler/audio' && m === 'GET') {
    const id = q.get('id') ?? '';
    if (!SOUND_ID.test(id)) return fail('not a sound id', 400);
    const staged = id.startsWith('stg-');
    // A staged item plays only when the page asked for staged items (the "include staged" switch).
    if (staged && q.get('staged') !== '1') return fail('staged items need staged=1 (include staged)', 403);
    const { items, paths } = catalog(staged);
    if (!items.some((it) => it.id === id)) return fail(staged ? 'not a waiting staged item' : 'not an approved Pool item', 404);
    let abs: string;
    try { abs = resolvePath(paths.get(id)!); } catch (e) { return fail(e, 403); }
    if (!existsSync(abs)) return fail('file missing', 404);
    return serveFile(abs, req);
  }
  if (p === '/api/sampler/kits' && m === 'GET') {
    const dir = join(DIR(), 'kits');
    const kits = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort() : [];
    return json({ kits });
  }
  const one = /^\/api\/sampler\/kits\/(.+)$/.exec(p);
  if (one && m === 'GET') {
    const name = kitSlug(decodeURIComponent(one[1]!));
    const f = join(DIR(), 'kits', `${name}.json`);
    if (!name || !existsSync(f)) return fail('no such kit', 404);
    try { return json(validateKit(JSON.parse(readFileSync(f, 'utf8')))); } catch (e) { return fail(e, 422); }
  }
  if (m !== 'POST') return null;
  if (!sameMachine(req)) return fail('this machine only', 403);
  if (p === '/api/sampler/kits') {
    try {
      const kit = validateKit(await body(req));
      const dir = join(DIR(), 'kits'); mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${kit.name}.json`), JSON.stringify(kit, null, 2) + '\n');
      return json({ ok: true, name: kit.name, path: `kits/${kit.name}.json` });
    } catch (e) { return fail(e); }
  }
  if (p === '/api/sampler/plays') {
    const b = await body(req);
    const plays = Array.isArray(b.plays) ? (b.plays as { id?: unknown; count?: unknown }[]).slice(0, 200) : [];
    const kit = kitSlug(String(b.kit ?? ''));
    const { paths } = catalog(true);
    const at = new Date().toISOString();
    const lines = plays.filter((x) => typeof x.id === 'string' && SOUND_ID.test(x.id) && paths.has(x.id))
      .map((x) => [at, String(x.id), paths.get(String(x.id))!, String(Math.max(1, Math.min(100000, Math.floor(Number(x.count) || 1)))), kit].map(csvCell).join(','));
    if (lines.length) {
      mkdirSync(DIR(), { recursive: true });
      const f = join(DIR(), 'plays.csv');
      if (!existsSync(f)) writeFileSync(f, 'at,id,path,count,kit\n');
      appendFileSync(f, lines.join('\n') + '\n');
    }
    return json({ ok: true, logged: lines.length });
  }
  return null;
}
