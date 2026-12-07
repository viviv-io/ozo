// The experimental list on the server: GET /api/experimental reads experimental.json (next to brand.json) (what's new behind the
// Experimental switch, for the HUD and the starfield's attention events); POST /api/experimental/seen { id } marks one
// opened, so other surfaces stop pointing at it. Only from this Mac (the server is local).
import { resolve } from 'node:path';
import { body, fail, json, type Ctx } from '../../server/http';
import { controlRoutes } from './control';

const FILE = resolve(import.meta.dir, '../../experimental.json');

export async function routes(c: Ctx): Promise<Response | null> {
  const ctl = await controlRoutes(c); if (ctl) return ctl;
  const { req, p, m } = c;
  if (p === '/api/experimental' && m === 'GET') return json(await Bun.file(FILE).json());
  if (p === '/api/experimental/seen' && m === 'POST') {
    const { id } = await body(req);
    if (typeof id !== 'string') return fail('id needed');
    const doc = await Bun.file(FILE).json() as { items: { id: string; seen?: boolean }[] };
    const it = doc.items.find((i) => i.id === id);
    if (!it) return fail('no such item', 404);
    if (!it.seen) { it.seen = true; await Bun.write(FILE, `${JSON.stringify(doc, null, 2)}\n`); }
    return json({ ok: true });
  }
  return null;
}
