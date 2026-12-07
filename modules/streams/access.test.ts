import { describe, expect, test } from 'bun:test';
import { hostAllowed, originAllowed, tailnetHost, tailnetName } from './access';

describe('Streams access', () => {
  test('this Mac always; the tailnet only when turned on', () => {
    expect(hostAllowed('127.0.0.1', false)).toBe(true);
    expect(hostAllowed('localhost', false)).toBe(true);
    expect(hostAllowed('box.example-net.ts.net', false)).toBe(false);
    expect(hostAllowed('box.example-net.ts.net', true)).toBe(true);
    expect(hostAllowed('100.101.102.103', true)).toBe(true);
    expect(hostAllowed('100.12.1.1', true)).toBe(false);
    expect(hostAllowed('192.168.1.5', true)).toBe(false);
    expect(hostAllowed('evil.com', true)).toBe(false);
    expect(tailnetHost('ts.net.evil.com')).toBe(false);
  });
  test('writes only from a page on the same host', () => {
    expect(originAllowed(null, '127.0.0.1', false)).toBe(true);
    expect(originAllowed('http://127.0.0.1:5847', '127.0.0.1', false)).toBe(true);
    expect(originAllowed('http://evil.com', '127.0.0.1', false)).toBe(false);
    expect(originAllowed('http://box.example-net.ts.net:5847', 'box.example-net.ts.net', false)).toBe(false);
    expect(originAllowed('http://box.example-net.ts.net:5847', 'box.example-net.ts.net', true)).toBe(true);
    expect(originAllowed('not a url', '127.0.0.1', true)).toBe(false);
  });
  test('the tailnet name comes from tailscale status at run time', () => {
    expect(tailnetName(JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'box.example-net.ts.net.' } }))).toBe('box.example-net.ts.net');
    expect(tailnetName(JSON.stringify({ BackendState: 'Stopped', Self: { DNSName: 'box.example-net.ts.net.' } }))).toBe(null);
    expect(tailnetName('nope')).toBe(null);
  });
});
