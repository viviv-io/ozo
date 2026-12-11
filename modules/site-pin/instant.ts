// Instant guest code: the hash and end time live in one D1 row ("ozo-gate", table guest) that every gated site reads on each
// request that needs it (gate.ts GATE_DB), so Set and End Now take effect at once with no deploy. Only a hash and a time are
// ever written; the code is never in the SQL. The row is written by wrangler from a private temporary file (not argv), then
// removed. Until the database exists and is bound (an account change that waits for the owner's yes: tools/gate-db.ts),
// nothing here runs and the Pages secrets path is used.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { guestProbe } from '../ozo-fm/gate/gate';
import type { Exec } from './index';

export const DB_NAME = 'ozo-gate';
export const SCHEMA = 'CREATE TABLE IF NOT EXISTS guest (id INTEGER PRIMARY KEY CHECK (id = 1), hash TEXT, expires TEXT, updated TEXT)';
/** Instant PIN / ping gate open flag: open=1 serves public sites without a PIN (read by gate.ts on every request). */
export const PING_SCHEMA = 'CREATE TABLE IF NOT EXISTS ping_gate (id INTEGER PRIMARY KEY CHECK (id = 1), open INTEGER NOT NULL DEFAULT 0, updated TEXT)';
export const configPath = (home = homedir()) => join(home, '.config', 'ozo', 'gate-db.json');

/** The database's name once the owner has set it up (gate-db.json, written by tools/gate-db.ts), else null. */
export function gateDb(path = configPath(), env = process.env): string | null {
  if (env.OZO_GATE_DB !== undefined) return /^[\w-]+$/.test(env.OZO_GATE_DB) ? env.OZO_GATE_DB : null;   // '' forces the secrets path (tests)
  try { const j = JSON.parse(readFileSync(path, 'utf8')) as { name?: string }; return j.name && /^[\w-]+$/.test(j.name) ? j.name : null; } catch { return null; }
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** The one row, as SQL. Hashes and ISO times only; anything else is refused. */
export function rowSql(hash: string, expires: string, at: string): string {
  if (hash !== '' && !/^pbkdf2-sha256\$\d+\$[\w-]+\$[\w-]+$/.test(hash)) throw new Error('not a PIN hash');
  if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(expires) || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at)) throw new Error('not a time');
  return `INSERT OR REPLACE INTO guest (id, hash, expires, updated) VALUES (1, ${q(hash)}, ${q(expires)}, ${q(at)});\n`;
}

/** Writes the row (remote) through a private temp file. Returns ok and a short note on failure. */
export async function writeRow(db: string, hash: string, expires: string, at: string, run: Exec, wranglerEnv: Record<string, string | undefined>): Promise<{ ok: boolean; note?: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'gate-db-'));
  const file = join(dir, 'row.sql');
  try {
    writeFileSync(file, rowSql(hash, expires, at), { mode: 0o600 }); chmodSync(file, 0o600);
    const r = await run(['bunx', 'wrangler@4.170.0', 'd1', 'execute', db, '--remote', '--file', file], { env: wranglerEnv, cwd: dir });
    const ok = r.code === 0 && !/\[ERROR\]|✘/.test(r.err + r.out);
    const note = ok ? undefined : ((r.err || r.out).split('\n').map((l) => l.trim()).filter((l) => /error|no such|not found|✘/i.test(l))[0] ?? `exit ${r.code}`).split(hash || '\u0000').join('…').slice(0, 160);
    return { ok, ...(note ? { note } : {}) };
  } finally { if (existsSync(dir)) rmSync(dir, { recursive: true, force: true }); }
}

/** SQL for the ping_gate open flag (1 = ungated / public, 0 = PIN required). */
export function pingSql(open: boolean, at: string): string {
  if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at)) throw new Error('not a time');
  return `${PING_SCHEMA};\nINSERT OR REPLACE INTO ping_gate (id, open, updated) VALUES (1, ${open ? 1 : 0}, ${q(at)});\n`;
}

/** Writes the ping_gate open flag remotely (instant for every site that already runs the new gate). */
export async function writePingGate(db: string, open: boolean, at: string, run: Exec, wranglerEnv: Record<string, string | undefined>): Promise<{ ok: boolean; note?: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'ping-gate-'));
  const file = join(dir, 'ping.sql');
  try {
    writeFileSync(file, pingSql(open, at), { mode: 0o600 }); chmodSync(file, 0o600);
    const r = await run(['bunx', 'wrangler@4.170.0', 'd1', 'execute', db, '--remote', '--file', file], { env: wranglerEnv, cwd: dir });
    const ok = r.code === 0 && !/\[ERROR\]|✘/.test(r.err + r.out);
    const note = ok ? undefined : ((r.err || r.out).split('\n').map((l) => l.trim()).filter((l) => /error|no such|not found|✘/i.test(l))[0] ?? `exit ${r.code}`).slice(0, 160);
    return { ok, ...(note ? { note } : {}) };
  } finally { if (existsSync(dir)) rmSync(dir, { recursive: true, force: true }); }
}

export const fingerprint = (hash: string, expires: string) => guestProbe({ hash, expires });
