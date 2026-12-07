// Health route (dev build only: the server adds it when it runs with --dev). GET only, this Mac or its owner over the tailnet (modules/tailnet), read only.
// The VS Code health view (~/singularity/viviv/personal/vscode-health) reads the same endpoint.
import { join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { SANDBOX } from '../library';
import { ownerHere } from '../tailnet';
import { DEFAULT_FILE, health } from './index';
import type { Health } from './types';

const file = () => process.env.OZO_HEALTH_FILE || join(SANDBOX, DEFAULT_FILE);
// A short cache so a page and the VS Code view polling together don't start the checks twice.
let last: { at: number; v: Promise<Health> } | null = null;
const CACHE_MS = 4000;

export async function routes({ req, p, m, url, q }: Ctx): Promise<Response | null> {
  if (p !== '/api/health/all') return null;
  if (m !== 'GET') return fail('read only', 405);
  if (!ownerHere(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
  const fresh = q.get('fresh') === '1';
  if (!last || fresh || Date.now() - last.at > CACHE_MS) last = { at: Date.now(), v: health(file()) };
  return json(await last.v);
}
