// The offline service worker's rules (sw.ts) and the performance overlay's voice count (engine.ts voiceCount).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cacheName, cacheable, keyFor, passThrough, stale } from './sw';
import { voiceCount } from './engine';

const res = (o: Partial<{ ok: boolean; status: number; type: string; redirected: boolean; headers: Record<string, string> }> = {}) => {
  const h = new Headers(o.headers ?? {});
  return { ok: o.ok ?? true, status: o.status ?? 200, type: o.type ?? 'basic', redirected: o.redirected ?? false, headers: { get: (n: string) => h.get(n) } };
};

describe('service worker', () => {
  test('never caches the PIN gate, redirects, errors, opaque or no-store responses', () => {
    expect(cacheable(res())).toBe(true);
    expect(cacheable(res({ headers: { 'X-Gate': 'pin' } }))).toBe(false);
    expect(cacheable(res({ status: 303, ok: false }))).toBe(false);
    expect(cacheable(res({ status: 401, ok: false }))).toBe(false);
    expect(cacheable(res({ status: 204 }))).toBe(false);
    expect(cacheable(res({ redirected: true }))).toBe(false);
    expect(cacheable(res({ type: 'opaque' }))).toBe(false);
    expect(cacheable(res({ headers: { 'Cache-Control': 'no-store' } }))).toBe(false);
    expect(cacheable(res({ headers: { 'Cache-Control': 'private, no-cache' } }))).toBe(true);
  });
  test('the gate routes pass through', () => {
    expect(passThrough('/__gate')).toBe(true);
    expect(passThrough('/__gate/owner')).toBe(true);
    expect(passThrough('/__gateway')).toBe(false);
    expect(passThrough('/assets/index-x.js')).toBe(false);
  });
  test('only listed assets and the page are answered from the cache', () => {
    const a = new Set(['/', '/assets/index-x.js']);
    expect(keyFor('/anything', true, a)).toBe('/');
    expect(keyFor('/assets/index-x.js', false, a)).toBe('/assets/index-x.js');
    expect(keyFor('/robots.txt', false, a)).toBeNull();
  });
  test('caches are versioned and old ones go', () => {
    expect(cacheName('abc')).toBe('ozo-fm-abc');
    expect(stale(['ozo-fm-abc', 'ozo-fm-old', 'other'], 'abc')).toEqual(['ozo-fm-old']);
  });
  test('the built worker, when there is one, carries its version, list and gate checks', () => {
    const dist = resolve(import.meta.dir, '../../dist/fm');
    if (!existsSync(resolve(dist, 'sw.js'))) return;
    const sw = readFileSync(resolve(dist, 'sw.js'), 'utf8');
    const list = JSON.parse(readFileSync(resolve(dist, 'sw-assets.json'), 'utf8')) as { version: string; assets: string[] };
    expect(sw).toContain(list.version);
    expect(sw).toContain('/__gate');
    expect(sw).not.toMatch(/\bexport\b/);
    expect(list.assets).toContain('/');
    expect(list.assets).toContain('/manifest.webmanifest');
    expect(list.assets.some((a) => a.includes('worklet'))).toBe(true);
    expect(list.assets).not.toContain('/sw.js');
    expect(list.assets).not.toContain('/_headers');
  });
});

describe('the page behind the PIN gate', () => {
  test('the manifest is fetched with the gate cookie (a credential-less fetch gets the gate\'s 401)', () => {
    const html = readFileSync(resolve(import.meta.dir, 'index.html'), 'utf8');
    expect(html).toMatch(/<link rel="manifest" href="\/manifest\.webmanifest" crossorigin="use-credentials">/);
  });
});

describe('voice count', () => {
  test('counts channels with notes, meld voices, drum voices, pad notes and beds', () => {
    const p = {
      rows: ['C-4 1 40 ...|--- . .. ...|E-4 2 30 ...|--- . .. ...', '=== . .. ...|--- . .. ...|--- . .. ...|C-2 3 56 ...'],
      acid: [{}] as never[], drums: [[{ v: 'kick' as const, vel: 1 }], [{ v: 'kick' as const, vel: 1 }, { v: 'chh' as const, vel: 1 }]],
      pad: [[60, 64, 67], [60, 64]], texture: 'rain', vox: true,
    };
    expect(voiceCount(p, true)).toBe(3 + 2 + 2 + 3 + 1 + 1 + 1);
    expect(voiceCount({ rows: [], acid: [], drums: [], pad: [], texture: null }, false)).toBe(0);
  });
});
