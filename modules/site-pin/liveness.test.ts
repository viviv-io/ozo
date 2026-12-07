import { describe, expect, test } from 'bun:test';
import { liveAll, liveOf, type Dep } from './liveness';
import type { Push } from './index';

const push = (secret: string, at: string, ok = true, project = 'ozo-site', env = 'production'): Push => ({ project, env, ok, at, secret, ...(ok ? {} : { note: 'boom' }) });
const both = (at: string, ok = true) => [push('GUEST_PIN_HASH', at, ok), push('GUEST_EXPIRES', at, ok)];
const dep = (created: string, o: Partial<Dep> = {}): Dep => ({ environment: 'production', created, stage: 'deploy', status: 'success', ...o });

describe('liveOf', () => {
  test('nothing pushed: unknown', () => { expect(liveOf('ozo-site', 'production', [], []).state).toBe('unknown'); });
  test('a failed push: failed, with its note', () => {
    const s = liveOf('ozo-site', 'production', both('2026-12-07T10:00:00Z', false), []);
    expect(s.state).toBe('failed'); expect(s.note).toBe('boom');
  });
  test('pushed, no deployment since: waiting for the next deployment', () => {
    const s = liveOf('ozo-site', 'production', both('2026-12-07T10:00:00Z'), [dep('2026-12-07T09:00:00Z')]);
    expect(s.state).toBe('waiting'); expect(s.pushedAt).toBe('2026-12-07T10:00:00.000Z'); expect(s.note).toContain('next deployment');
  });
  test('a finished deployment since the push: live, with its time', () => {
    const s = liveOf('ozo-site', 'production', both('2026-12-07T10:00:00Z'), [dep('2026-12-07T09:00:00Z'), dep('2026-12-07T10:05:00Z')]);
    expect(s.state).toBe('live'); expect(s.deployedAt).toBe('2026-12-07T10:05:00Z');
  });
  test('a deployment still running: deploying; one that failed: waiting, deploy again', () => {
    expect(liveOf('ozo-site', 'production', both('2026-12-07T10:00:00Z'), [dep('2026-12-07T10:02:00Z', { stage: 'build', status: 'active' })]).state).toBe('deploying');
    const f = liveOf('ozo-site', 'production', both('2026-12-07T10:00:00Z'), [dep('2026-12-07T10:02:00Z', { status: 'failure' })]);
    expect(f.state).toBe('waiting'); expect(f.note).toContain('deploy again');
  });
  test('only the same environment counts', () => {
    expect(liveOf('ozo-site', 'production', both('2026-12-07T10:00:00Z'), [dep('2026-12-07T10:05:00Z', { environment: 'preview' })]).state).toBe('waiting');
  });
  test('Cloudflare not connected: unknown, and it says why', () => {
    const s = liveOf('ozo-site', 'production', both('2026-12-07T10:00:00Z'), null);
    expect(s.state).toBe('unknown'); expect(s.note).toContain('Cloudflare');
  });
  test('one of the two secrets failing fails the site; the PIN hash alone does not count', () => {
    expect(liveOf('ozo-site', 'production', [push('GUEST_PIN_HASH', '2026-12-07T10:00:00Z'), push('GUEST_EXPIRES', '2026-12-07T10:00:00Z', false)], []).state).toBe('failed');
    expect(liveOf('ozo-site', 'production', [{ project: 'ozo-site', env: 'production', ok: true, at: '2026-12-07T10:00:00Z' }], []).state).toBe('unknown');
  });
});
describe('liveAll', () => {
  test('one row per project and environment', () => { expect(liveAll(['a', 'b'], ['production', 'preview'], [], {})).toHaveLength(4); });
});
