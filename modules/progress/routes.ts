// Progress routes (dev build only: the server adds them when it runs with --dev).
import { json, type Ctx } from '../../server/http';
import { SANDBOX } from '../library';
import { progress } from './index';

export async function routes({ p }: Ctx): Promise<Response | null> {
  if (p === '/api/progress') return json(progress(SANDBOX));
  return null;
}
