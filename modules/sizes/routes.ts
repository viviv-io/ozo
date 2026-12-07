// Build sizes route (dev build only: the server adds it when it runs with --dev). GET only, this Mac or its owner over
// the tailnet (modules/tailnet), read only: the newest size per target from the CSV tools/build-sizes.ts writes.
import { fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import { readRows } from './file';
import { ALERT_BYTES, WARN_BYTES, latest } from './sizes';

export async function routes({ req, p, m, url }: Ctx): Promise<Response | null> {
  if (p !== '/api/sizes') return null;
  if (m !== 'GET') return fail('read only', 405);
  if (!ownerHere(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
  return json({ warn: WARN_BYTES, alert: ALERT_BYTES, targets: latest(readRows()) });
}
