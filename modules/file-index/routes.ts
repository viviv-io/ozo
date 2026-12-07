// File index routes: read-only calls freely, actions only with a confirm.

import { json, fail, body, type Ctx } from '../../server/http';
import * as fileIndex from './index';

export async function routes(c: Ctx): Promise<Response | null> {
  const { req, p, m } = c;
  if (p === '/api/file-index') return json({ available: fileIndex.available(), readOnly: [...fileIndex.READ_ONLY], actions: [...fileIndex.ACTIONS], quick: fileIndex.QUICK });
  if (p === '/api/file-index/call' && m === 'POST') {
    const b = await body(req);
    const name = String(b.tool);
    if (fileIndex.ACTIONS.has(name) && b.confirmed !== true) return fail('needs a confirm');
    try { return json(await fileIndex.call(name, (b.args ?? {}) as object)); } catch (e) { return fail(e, 502); }
  }
  return null;
}
