// ozo fm's dev-server routes (the server adds them only with --dev; no build of the fm page carries any of this):
//   GET  /api/fm/playlists   the station's playlists (playlists.json, plus the dev-only test ones), for the command
//                            centre and remote control: open the fm page at ?playlist=<id>. This Mac or its owner on
//                            the tailnet (ownerHere).
//   POST /api/fm/taste       append one row to the taste catalogue (~/singularity/viviv/personal/parcels/taste/
//                            taste.csv) when the owner keeps a moment or loves a look. This Mac, or the owner's
//                            device on the tailnet with a write token (ownerWrite). Small JSON only.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { ownerHere, ownerWrite } from '../tailnet';
import { fromThisMachine } from '../capture/routes';

const HERE = import.meta.dirname;
export const TASTE = join(homedir(), 'singularity/viviv/personal/parcels/taste/taste.csv');
const KINDS = new Set(['station', 'look', 'moment', 'playlist']);

/** One CSV field: quoted when it has a comma, quote or line break; line breaks flattened. */
export const field = (s: string): string => { const v = s.replace(/[\r\n]+/g, ' ').trim().slice(0, 400); return /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

/** The row as written: at,kind,what,his words,where,how to get back. */
export function tasteRow(r: { kind: string; what: string; words?: string; where?: string; back?: string }, at = new Date()): string {
  return [at.toISOString().slice(0, 10), r.kind, r.what, r.words ?? '', r.where ?? 'ozo fm', r.back ?? ''].map(field).join(',');
}

function playlists(): unknown[] {
  const read = (f: string) => { try { return (JSON.parse(readFileSync(join(HERE, f), 'utf8')) as { playlists: unknown[] }).playlists; } catch { return []; } };
  return [...read('playlists.json'), ...read('playlists.dev.json')];
}

export async function routes({ req, p, m, url }: Ctx): Promise<Response | null> {
  if (p === '/api/fm/playlists') {
    if (m !== 'GET') return fail('read only', 405);
    if (!ownerHere(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
    return json({ playlists: playlists(), open: '/?playlist=<id>' });
  }
  if (p === '/api/fm/taste') {
    if (!fromThisMachine(req, url) && !ownerWrite(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
    if (m !== 'POST') return fail('POST only', 405);
    if (Number(req.headers.get('content-length') ?? 0) > 4096) return fail('too big', 413);
    let b: { kind?: unknown; what?: unknown; words?: unknown; where?: unknown; back?: unknown };
    try { b = (await req.json()) as typeof b; } catch { return fail('JSON body', 400); }
    if (typeof b.kind !== 'string' || !KINDS.has(b.kind) || typeof b.what !== 'string' || !b.what.trim()) return fail('kind and what', 400);
    if (!existsSync(TASTE)) return fail('taste catalogue not found', 404);
    const row = tasteRow({ kind: b.kind, what: b.what, words: typeof b.words === 'string' ? b.words : '', where: typeof b.where === 'string' ? b.where : 'ozo fm', back: typeof b.back === 'string' ? b.back : '' });
    const text = readFileSync(TASTE, 'utf8');
    appendFileSync(TASTE, (text.endsWith('\n') ? '' : '\n') + row + '\n');
    return json({ ok: true, row });
  }
  return null;
}
