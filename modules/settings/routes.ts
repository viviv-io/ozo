import { body, json, type Ctx } from '../../server/http';
import { check, firstRun, save, settings } from './index';

export async function routes({ req, p, m }: Ctx): Promise<Response | null> {
  if (p === '/api/settings' && m === 'GET') return json({ settings: settings(), firstRun: firstRun(), check: await check() });
  if (p === '/api/settings' && m === 'POST') {
    const before = settings().project;
    const s = save(await body(req));
    // The project is read once at start; a change needs a restart of the server.
    return json({ settings: s, restart: s.project !== before, check: await check() });
  }
  return null;
}
