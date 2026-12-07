import { describe, expect, test } from 'bun:test';
(globalThis as { __OZO_DEV__?: boolean }).__OZO_DEV__ = false;
const { phoneUrl } = await import('./tailnet');

describe('phoneUrl', () => {
  test('loopback http links become tailnet https links; others stay null', () => {
    const h = 'box.tail0000.ts.net';
    expect(phoneUrl('http://127.0.0.1:5847/#/command/health', h)).toBe('https://box.tail0000.ts.net:5847/#/command/health');
    expect(phoneUrl('http://localhost:1112/docs/x?y=1', h)).toBe('https://box.tail0000.ts.net:1112/docs/x?y=1');
    expect(phoneUrl('http://127.0.0.1:5847/', null)).toBeNull();
    expect(phoneUrl('https://example.com/', h)).toBeNull();
    expect(phoneUrl('http://127.0.0.1/', h)).toBeNull();
    expect(phoneUrl(undefined, h)).toBeNull();
  });
});
