import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { endGuest, guest, markLive, readState, type Exec } from './index';
import { fingerprint, gateDb, pingSql, rowSql } from './instant';
import { hostsOf, probeAll, probeOne } from './probe';
import { makePinHash } from '../ozo-fm/gate/gate';

const T = new Date('2026-12-07T12:00:00.000Z');
const tmp = () => join(mkdtempSync(join(tmpdir(), 'inst-')), 'state.json');

describe('rowSql', () => {
  test('hashes and times only', async () => {
    const h = await makePinHash('1234');
    expect(rowSql(h, '2026-12-08T00:00:00.000Z', '2026-12-07T00:00:00.000Z')).toContain('INSERT OR REPLACE INTO guest');
    expect(rowSql('', '2026-12-08T00:00:00.000Z', '2026-12-07T00:00:00.000Z')).toContain("''");
    expect(() => rowSql('1234', '2026-12-08T00:00:00.000Z', '2026-12-07T00:00:00.000Z')).toThrow();
    expect(() => rowSql(h, "x'); DROP TABLE guest; --", '2026-12-07T00:00:00.000Z')).toThrow();
  });
});
describe('pingSql', () => {
  test('open 0 or 1 and a time only', () => {
    expect(pingSql(true, '2026-12-11T00:00:00.000Z')).toContain('open INTEGER');
    expect(pingSql(true, '2026-12-11T00:00:00.000Z')).toContain(', 1,');
    expect(pingSql(false, '2026-12-11T00:00:00.000Z')).toContain(', 0,');
    expect(() => pingSql(true, "x'); DROP TABLE ping_gate; --")).toThrow();
  });
});
describe('gateDb', () => {
  test('env wins; empty forces off; the saved file is the default; junk names are refused', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'cfg-')), 'g.json'); writeFileSync(f, JSON.stringify({ name: 'ozo-gate' }));
    expect(gateDb(f, {})).toBe('ozo-gate');
    expect(gateDb(f, { OZO_GATE_DB: '' })).toBeNull();
    expect(gateDb(f, { OZO_GATE_DB: 'x y;rm' })).toBeNull();
    expect(gateDb(join(tmpdir(), 'nope.json'), {})).toBeNull();
  });
});
describe('instant guest()', () => {
  const rec = () => {
    const calls: { cmd: string[]; sql: string }[] = [];
    const run: Exec = async (cmd, o) => {
      if (cmd[0] === 'security') return { code: 0, out: cmd.includes('find-generic-password') ? '5150\n' : '', err: '' };
      const f = cmd.includes('--file') ? cmd[cmd.indexOf('--file') + 1] : undefined;
      if (!f) return { code: 0, out: 'Success', err: '' };   // a Pages secret push (the hash on stdin)
      calls.push({ cmd, sql: readFileSync(f, 'utf8') });
      void o; return { code: 0, out: 'Success', err: '' };
    };
    return { run, calls };
  };
  test('one D1 write plus the secrets as fallback; the code in neither argv nor the SQL nor the state file; the file is gone after', async () => {
    const { run, calls } = rec(); const path = tmp();
    const s = await guest('5150', 4, run, path, ['ozo-site'], () => T, 'ozo-gate');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.cmd.join(' ')).toContain('d1 execute ozo-gate --remote --file');
    expect(calls[0]!.cmd.join(' ')).not.toContain('5150');
    expect(calls[0]!.sql).not.toContain('5150');
    expect(calls[0]!.sql).toContain('pbkdf2-sha256$');
    expect(existsSync(calls[0]!.cmd[calls[0]!.cmd.indexOf('--file') + 1]!)).toBe(false);
    expect(readFileSync(path, 'utf8')).not.toContain('5150');
    expect(s.instant!.fp).toMatch(/^[0-9a-f]{16}$/);
    expect(s.guestExpires).toBe('2026-12-07T16:00:00.000Z');
    expect(s.pushes[0]).toMatchObject({ secret: 'GATE_DB', ok: true });
  });
  test('a failed write is recorded as failed and sets no fingerprint', async () => {
    const run: Exec = async (cmd) => (cmd[0] === 'security' ? { code: 0, out: '5150\n', err: '' } : { code: 1, out: '', err: '[ERROR] no such database ozo-gate' });
    const s = await guest('5150', 4, run, tmp(), ['ozo-site'], () => T, 'ozo-gate');
    expect(s.instant).toBeUndefined(); expect(s.pushes[0]!.ok).toBe(false); expect(s.pushes[0]!.note).toContain('no such database');
  });
  test('End Now writes an empty hash with a past end, and the fingerprint becomes none', async () => {
    const { run, calls } = rec(); const path = tmp();
    const s = await endGuest(run, path, ['ozo-site'], () => T, 'ozo-gate');
    expect(calls[0]!.sql).toContain("VALUES (1, '', '2026-12-07T11:59:00.000Z'");
    expect(s.instant!.fp).toBe(await fingerprint('', '2026-12-07T11:59:00.000Z'));
    expect(s.instant!.fp).toBe('none');
  });
  test('markLive records the first sighting only, and only for the current fingerprint', async () => {
    const { run } = rec(); const path = tmp();
    const s = await guest('5150', 4, run, path, [], () => T, 'ozo-gate');
    markLive(['ozo-site/production'], 'wrong', path, () => new Date('2026-12-07T12:00:03Z'));
    expect(readState(path).instant!.liveAt).toEqual({});
    markLive(['ozo-site/production'], s.instant!.fp, path, () => new Date('2026-12-07T12:00:03Z'));
    markLive(['ozo-site/production'], s.instant!.fp, path, () => new Date('2026-12-07T12:09:00Z'));
    expect(readState(path).instant!.liveAt['ozo-site/production']).toBe('2026-12-07T12:00:03.000Z');
  });
});
describe('probe', () => {
  const projs = [{ name: 'ozo-site', domains: [{ name: 'ozo.viviv.io', status: 'active' }, { name: 'x.pages.dev', status: 'active' }], deployments: [{ environment: 'preview', url: 'https://abc.ozo-site.pages.dev', created: '2026-12-07T10:00:00Z' }, { environment: 'preview', url: 'https://old.ozo-site.pages.dev', created: '2026-12-01T10:00:00Z' }] }];
  test('hosts: active custom domain for production, newest preview deployment for preview, none when unknown', () => {
    expect(hostsOf(projs, ['ozo-site', 'ghost'], ['production', 'preview'])).toEqual([
      { project: 'ozo-site', env: 'production', host: 'ozo.viviv.io' }, { project: 'ozo-site', env: 'preview', host: 'abc.ozo-site.pages.dev' },
      { project: 'ghost', env: 'production', host: null }, { project: 'ghost', env: 'preview', host: null }]);
  });
  test('a match is live; a different fingerprint, an old build and a timeout are not; only the probe path is asked, with no body', async () => {
    const urls: string[] = [];
    const f = (v: string | null, ok = true) => async (u: string, i?: { signal?: AbortSignal }) => { urls.push(u); void i; if (v === 'hang') throw new Error('abort'); return { ok, json: async () => ({ v }) }; };
    expect((await probeOne({ project: 'p', env: 'production', host: 'h.example' }, 'abc', f('abc'))).ok).toBe(true);
    expect((await probeOne({ project: 'p', env: 'production', host: 'h.example' }, 'abc', f('zzz'))).ok).toBe(false);
    expect((await probeOne({ project: 'p', env: 'production', host: 'h.example' }, 'abc', f(null, false))).note).toContain('old build');
    expect((await probeOne({ project: 'p', env: 'production', host: 'h.example' }, 'abc', f('hang'))).note).toBe('no answer');
    expect((await probeAll([{ project: 'p', env: 'preview', host: null }], 'abc', f('abc')))[0]!.note).toBe('no address to ask');
    expect(urls.every((u) => u === 'https://h.example/__gate/guest-probe')).toBe(true);
  });
});

import { wranglerEnv } from './index';
describe('wranglerEnv (also used by tools/gate-db.ts)', () => {
  test('Node 22 goes first when present; else Node 24; PATH untouched when neither', () => {
    expect(wranglerEnv({ PATH: '/usr/bin' }, (p) => p.includes('node@22')).PATH).toBe('/opt/homebrew/opt/node@22/bin:/usr/bin');
    expect(wranglerEnv({ PATH: '/usr/bin' }, (p) => p.includes('node@24')).PATH).toBe('/opt/homebrew/opt/node@24/bin:/usr/bin');
    expect(wranglerEnv({ PATH: '/usr/bin' }, () => false).PATH).toBe('/usr/bin');
  });
  test('gate-db.ts hands that environment to every wrangler call', () => {
    const src = readFileSync(join(import.meta.dir, '../../tools/gate-db.ts'), 'utf8');
    expect(src).toContain('wranglerEnv()');
    expect((src.match(/await exec\(/g) ?? []).length).toBe((src.match(/\{ env \}\)/g) ?? []).length);
  });
});
