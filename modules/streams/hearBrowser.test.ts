import { expect, test } from 'bun:test';
import { findStreamBrowser, hearUrl, MUTE_FLAGS, pidsForProfile } from './hearBrowser';

const PS = `
 11111 /Applications/Brave Browser.app/Contents/MacOS/Brave Browser --headless=new --user-data-dir=/tmp/ozo-virtual-X --mute-audio http://127.0.0.1:5847/#/broadcast?virtual=ozo-d&ingest=9&monitor=0&t=abc
 11112 /Applications/Brave Browser.app/Contents/Frameworks/Brave Browser Framework.framework/Versions/1/Helpers/Brave Browser Helper --type=utility --user-data-dir=/tmp/ozo-virtual-X
 22222 /Applications/Brave Browser.app/Contents/MacOS/Brave Browser --headless=new --user-data-dir=/tmp/ozo-virtual-Y http://127.0.0.1:5847/#/broadcast?virtual=other&ingest=8&monitor=1&t=z
`;

test('findStreamBrowser matches the main virtual page, not helpers', () => {
  const b = findStreamBrowser('ozo-d', PS);
  expect(b).toMatchObject({ pid: 11111, profile: '/tmp/ozo-virtual-X', bin: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' });
  expect(b!.url).toContain('virtual=ozo-d');
  expect(findStreamBrowser('missing', PS)).toBeNull();
});

test('pidsForProfile includes helpers so Hear off can silence the whole tree', () => {
  expect(pidsForProfile('/tmp/ozo-virtual-X', PS).sort()).toEqual([11111, 11112]);
  expect(pidsForProfile('/tmp/ozo-virtual-Y', PS)).toEqual([22222]);
});

test('hearUrl forces monitor=1 on / 0 off on the Vite origin', () => {
  const raw = 'http://127.0.0.1:47137/#/broadcast?virtual=ozo-d&ingest=9&monitor=0&t=abc';
  expect(hearUrl(raw, true, 5847)).toBe('http://127.0.0.1:5847/#/broadcast?virtual=ozo-d&ingest=9&monitor=1&t=abc');
  expect(hearUrl(raw, false, 5847)).toContain('monitor=0');
  expect(MUTE_FLAGS).toEqual(['--mute-audio', '--disable-audio-output']);
});
