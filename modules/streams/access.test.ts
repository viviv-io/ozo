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

import { refuse } from './access';
describe('the owner\'s own devices', () => {
  const ask = (o: Partial<Parameters<typeof refuse>[0]> = {}) => ({ hostname: 'box.example-net.ts.net', method: 'GET', origin: null, fetchSite: null, confirm: null, viaTailnet: true, ...o });
  const owner = { localOrOwner: true, originHere: true };
  test('this Mac as before', () => {
    expect(refuse(ask({ hostname: '127.0.0.1', viaTailnet: false }), false, { localOrOwner: false, originHere: false })).toBe(null);
    expect(refuse(ask({ hostname: '127.0.0.1', viaTailnet: false, method: 'POST', origin: 'http://127.0.0.1:5847' }), false, owner)).toBe(null);
    expect(refuse(ask({ hostname: '127.0.0.1', viaTailnet: false, method: 'POST', origin: 'https://evil.example' }), false, owner)).toBe('not from this page');
  });
  test('off by default: the tailnet is refused even for the owner', () => {
    expect(refuse(ask(), false, owner)).toMatch(/this Mac only/);
  });
  test('on: the owner\'s login on this Mac\'s own name only', () => {
    expect(refuse(ask(), true, owner)).toBe(null);
    expect(refuse(ask(), true, { localOrOwner: false, originHere: true })).toMatch(/owner/);
    expect(refuse(ask({ hostname: '100.101.102.103' }), true, { localOrOwner: false, originHere: false })).toMatch(/owner/);
  });
  test('on: a write also needs this page and the confirm header', () => {
    const w = (o: Partial<Parameters<typeof refuse>[0]>, own = owner) => refuse(ask({ method: 'POST', origin: 'https://box.example-net.ts.net:5847', confirm: '1', fetchSite: 'same-origin', ...o }), true, own);
    expect(w({})).toBe(null);
    expect(w({ confirm: null })).toMatch(/X-Starfield-Confirm/);
    expect(w({ origin: null })).toBe('not from this page');
    expect(w({ fetchSite: 'cross-site' })).toBe('not from this page');
    expect(w({}, { localOrOwner: true, originHere: false })).toBe('not from this page');
  });
});
