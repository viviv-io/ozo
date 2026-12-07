import { body, json, type Ctx } from '../../server/http';
import { palette, refresh } from './index';

export async function routes({ req, p, q, m }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/palette')) return null;
  refresh();
  if (p === '/api/palette') return json(q.get('q') ? palette.search(q.get('q')!) : palette.all());
  if (p === '/api/palette/choices') return json(await palette.choices(q.get('id') ?? '') ?? []);
  if (p === '/api/palette/run' && m === 'POST') { const b = await body(req); return json(await palette.runCommand(String(b.id), b.choice ? String(b.choice) : undefined)); }
  return null;
}
