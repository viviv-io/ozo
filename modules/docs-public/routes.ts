// Docs counts route (dev build only: the server adds it when it runs with --dev). GET only, this Mac or its owner over the tailnet (modules/tailnet), read only.
import { fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import { docsPublic } from './index';

export async function routes({ req, p, m, url }: Ctx): Promise<Response | null> {
  if (p !== '/api/docs-public') return null;
  if (m !== 'GET') return fail('read only', 405);
  if (!ownerHere(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
  return json(await docsPublic());
}
