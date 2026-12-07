import { describe, expect, test } from 'bun:test';
import { attentionOf } from './attention';
import type { Overview } from './index';

const site = (o: Record<string, unknown>) => ({ id: 'ozo-fm', live: null, health: { state: 'up', code: 200 }, gate: { pin: 'on', owner: 'on' }, pipeline: null, ...o });
const ov = (sites: unknown[], history: Record<string, unknown[]> = {}) => ({ sites, history } as unknown as Pick<Overview, 'sites' | 'history'>);

describe('attentionOf', () => {
  test('nothing failing, nothing listed', () => { expect(attentionOf(ov([site({})]))).toEqual([]); });
  test('a live smoke fail, a failed preview smoke, a pipeline error, a site down', () => {
    const items = attentionOf(ov([site({
      live: { at: '2026-12-07T01:00:00Z', smoke: { result: 'fail', note: 'Guest code flow answered 404/401.' } },
      health: { state: 'down', code: 502 },
      pipeline: { error: 'build exited 1', awaiting: [{ commit: 'abc1234', smoke: 'fail', superseded: false }, { commit: 'old1111', smoke: 'fail', superseded: true }] },
    })]));
    expect(items.map((i) => i.kind).sort()).toEqual(['Down', 'Pipeline', 'Smoke Test', 'Smoke Test']);
    expect(items.find((i) => i.id === 'ozo-fm:smoke')!.detail).toContain('404/401');
    expect(items.some((i) => i.id.includes('old1111'))).toBe(false);
  });
  test('a failed step only counts when it is newer than what is live', () => {
    const fail = { kind: 'fail', at: '2026-12-07T05:00:00Z', commit: 'bfb8692', target: 'production', step: 'check', note: '3 tests failed' };
    const newer = attentionOf(ov([site({ live: { at: '2026-12-07T01:00:00Z', smoke: null } })], { 'ozo-fm': [fail] }));
    expect(newer.map((i) => i.kind)).toEqual(['Tests']);
    const older = attentionOf(ov([site({ live: { at: '2026-12-07T09:00:00Z', smoke: null } })], { 'ozo-fm': [fail] }));
    expect(older).toEqual([]);
  });
  test('failures come before warnings', () => {
    const items = attentionOf(ov([site({ gate: { pin: 'failed', owner: 'on' } }), site({ id: 'b', health: { state: 'down', code: null } })]));
    expect(items.map((i) => i.sev)).toEqual(['bad', 'warn']);
  });
});
