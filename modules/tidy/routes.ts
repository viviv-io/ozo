// Tidy routes: the clutter report.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, basename, dirname } from 'node:path';
import { json, fail, body, type Ctx } from '../../server/http';
import * as tidy from './index';



export async function routes(c: Ctx): Promise<Response | null> {
  const { req, url, p, q, m } = c; void req; void url; void q; void m;
  // tidy
  if (p === '/api/tidy') { try { return json(await tidy.report(Number(q.get('days') ?? 7), q.get('fresh') === '1')); } catch (e) { return fail(e, 500); } }

  return null;
}
