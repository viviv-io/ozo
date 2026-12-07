// Holo routes: the saved look (server side only stores it).

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, basename, dirname } from 'node:path';
import { json, fail, body, type Ctx } from '../../server/http';
import { saveState, state } from '../library/state';



export async function routes(c: Ctx): Promise<Response | null> {
  const { req, url, p, q, m } = c; void req; void url; void q; void m;
  // Holo settings (the playground's saved looks)
  if (p === '/api/holo' && m === 'POST') { const b = await body(req); const s = state(); s.holo = b; saveState(s); return json({ ok: true }); }
  if (p === '/api/holo') return json(state().holo ?? null);

  return null;
}
