// Tag routes: the census, looks, edits (through tags.py), undo, and the taste profile.
import { body, fail, json, type Ctx } from '../../server/http';
import { FAMILIES, GLYPH_IDS, load, lookOf, py, setLook, undo } from './index';
import { taste } from './taste';

const OPS: Record<string, (b: Record<string, unknown>) => string[]> = {
  ban: (b) => ['ban', String(b.tag)], unban: (b) => ['unban', String(b.tag)],
  merge: (b) => ['merge', String(b.tag), String(b.to)], unmerge: (b) => ['unmerge', String(b.tag)],
  add: (b) => ['add', String(b.key), String(b.tag)], remove: (b) => ['remove', String(b.key), String(b.tag)],
};
let census: { at: number; data: unknown } | null = null;

export async function routes({ req, p, q, m }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/tags') && p !== '/api/taste') return null;
  try {
    if (p === '/api/tags') {
      if (!census || Date.now() - census.at > 30_000 || q.get('fresh')) census = { at: Date.now(), data: py(['list']) };
      const d = load();
      return json({ census: census.data, overlay: { bans: d.bans, merges: d.merges, log: d.log.slice(-60) }, families: FAMILIES, glyphs: GLYPH_IDS, looks: Object.fromEntries([...new Set([...((census.data as { tags?: { tag: string }[] }).tags ?? []).map((t) => t.tag), ...Object.keys(d.look ?? {})])].map((t) => [t, lookOf(t, d)])) });
    }
    if (p === '/api/tags/look' && m === 'GET') { const d = load(); return json(Object.fromEntries((q.get('tags') ?? '').split(',').filter(Boolean).map((t) => [t, lookOf(t, d)]))); }
    if (p === '/api/tags/vocab') return json(py(['vocab']));
    if (p === '/api/tags/look' && m === 'POST') { const b = await body(req); return json(setLook(String(b.tag), b.look as object)); }
    if (p === '/api/tags/undo' && m === 'POST') { census = null; return json(undo()); }
    const op = /^\/api\/tags\/(\w+)$/.exec(p)?.[1];
    if (op && OPS[op] && m === 'POST') {
      const b = await body(req); census = null;
      // Bans and merges reshape every item: the page confirms them first.
      if ((op === 'ban' || op === 'merge') && b.confirmed !== true) return fail('needs a confirm');
      return json(py(OPS[op](b)));
    }
    if (p === '/api/taste') return json(taste());
  } catch (e) { return fail(e); }
  return fail('no such endpoint', 404);
}
