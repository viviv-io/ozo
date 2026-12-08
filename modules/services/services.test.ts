// The health list's reader and pinger (shared by fetef and starfield's Health page).
import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCfg, ping } from './index';

test('loadCfg reads the list, and a missing or broken file is null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'services-'));
  writeFileSync(join(dir, 'ok.json'), JSON.stringify({ services: [{ id: 'a', name: 'A', port: 1 }] }));
  writeFileSync(join(dir, 'bad.json'), '{');
  expect(loadCfg(join(dir, 'ok.json'))!.services![0]!.id).toBe('a');
  expect(loadCfg(join(dir, 'bad.json'))).toBeNull();
  expect(loadCfg(join(dir, 'none.json'))).toBeNull();
});

test('a service that answers is up; one that never answers is down within the timeout', async () => {
  const up = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('ok') });
  const hang = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Promise<Response>(() => {}) });
  try {
    expect((await ping({ id: 'u', name: 'U', port: up.port! })).up).toBe(true);
    const t0 = performance.now();
    const down = await ping({ id: 'h', name: 'H', port: hang.port! }, fetch, 150);
    expect(down.up).toBe(false);
    expect(down.note).toContain('no answer');
    expect(performance.now() - t0).toBeLessThan(1000);
  } finally { up.stop(true); hang.stop(true); }
});
