// Library routes: catalogs, audio with Range, waveform peaks, folder listing, song drops.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, basename, dirname } from 'node:path';
import { json, fail, body, type Ctx } from '../../server/http';
import { sounds, sources } from './sounds';
import { APP, BROWSE_ROOTS, CATALOGS, STAGING, inRoot, inSandbox, listDir, peaks, readCatalog, serveFile } from './index';
import { markListened } from './state';
import { capturesDir } from '../settings';



export async function routes(c: Ctx): Promise<Response | null> {
  const { req, url, p, q, m } = c; void req; void url; void q; void m;
  if (p.startsWith('/api/csv/')) { const n = p.slice(9); if (!CATALOGS[n]) return fail('no such catalog', 404); return json(readCatalog(n)); }
  // audio and waveforms (anything inside the project folder, or inside a picker root)
  if (p === '/api/audio' || p === '/api/peaks') {
    let abs: string;
    try {
      const pp = q.get('p') ?? '', rm = /^root:([\w-]+)\/(.*)$/.exec(pp);
      abs = q.get('root') ? inRoot(q.get('root')!, pp) : rm ? inRoot(rm[1], rm[2]) : inSandbox(pp);
    } catch (e) { return fail(e, 403); }
    if (!existsSync(abs)) return fail('not found', 404);
    if (p === '/api/audio') return serveFile(abs, req);
    const r = peaks(abs, Math.min(2000, Number(q.get('n') ?? 600)));
    return r ? json(r) : fail('not a WAV or AIFF this can draw', 415);
  }
  // Keep: a capture from a look-back buffer into the captures folder (modules/capture/keep.ts). Loopback only.
  if (p === '/api/library/keep') return (await import('../capture/keep')).keepRoute(c, () => capturesDir());
  if (p === '/api/listened' && m === 'POST') { const b = await body(req); markListened(String(b.path)); return json({ ok: true }); }

  if (p === '/api/files') {
    try {
      const abs = q.get('root') ? inRoot(q.get('root')!, q.get('dir') ?? '') : inSandbox(q.get('dir') ?? '');
      return json({ dir: q.get('dir') ?? '', abs, entries: listDir(abs) });
    } catch (e) { return fail(e, 403); }
  }
  if (p === '/api/sounds') return json({ sources: sources(), sounds: sounds((q.get('sources') ?? 'pool,staging,review').split(',').filter(Boolean)) });
  if (p === '/api/roots') return json(BROWSE_ROOTS().filter((r) => existsSync(r.path)));

  // drop: a song file dragged into the browser (no path available) is copied into Staging/Long Form/Drops
  if (p === '/api/drop' && m === 'POST') {
    const form = await req.formData();
    const f = form.get('file');
    if (!(f instanceof File)) return fail('no file');
    const name = basename(f.name).replace(/[/\\:]/g, '-');
    if (!/\.(wav|aif|aiff|mp3|m4a|flac)$/i.test(name)) return fail('songs only: wav, aif, mp3, m4a, flac');
    const dir = join(STAGING, 'Long Form', 'Drops'); mkdirSync(dir, { recursive: true });
    const out = join(dir, name);
    if (!existsSync(out)) await Bun.write(out, f);
    return json({ path: out });
  }

  return null;
}
