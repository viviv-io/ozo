// Stream mode: one explicit flag, this machine only, so a visitor can never land in it; and the page it renders has no
// controls and no cursor.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLoopback, streamMode } from './streamMode';

describe('streamMode', () => {
  test('?stream=1 on this machine turns it on, with the defaults', () => {
    expect(streamMode('?stream=1', '127.0.0.1')).toEqual({ theme: null, lockup: null, look: null, hide: [], volume: 0.8 });
    expect(streamMode('?stream=1', 'localhost')).not.toBeNull();
    expect(streamMode('?stream=1', '[::1]')).not.toBeNull();
  });
  test('never on a public host, whatever the link says', () => {
    for (const h of ['ozo-fm.pages.dev', 'ozo.viviv.io', 'fm.ozo.viviv.io', 'mac.tail0.ts.net', '192.168.1.20', '127.0.0.1.example.com']) {
      expect(streamMode('?stream=1&theme=D', h)).toBeNull();
    }
  });
  test('only the exact flag: no flag, stream=0, stream=true or a typo is the normal page', () => {
    for (const q of ['', '?stream=0', '?stream=true', '?stream=', '?streams=1', '?mode=stream']) expect(streamMode(q, '127.0.0.1')).toBeNull();
  });
  test('theme, lockup, look, hidden overlays and volume ride along, checked', () => {
    const o = streamMode('?stream=1&theme=f&lockup=l4&look=scope-ring&hide=poll,bogus,nowPlaying&vol=0', '127.0.0.1')!;
    expect(o).toEqual({ theme: 'F', lockup: 'L4', look: 'scope-ring', hide: ['nowPlaying', 'poll'], volume: 0 });
    const bad = streamMode('?stream=1&theme=Z&lockup=L9&look=../x&vol=7', 'localhost')!;
    expect(bad).toEqual({ theme: null, lockup: null, look: null, hide: [], volume: 1 });
    expect(streamMode('?stream=1&vol=nope', 'localhost')!.volume).toBe(0.8);
  });
  test('isLoopback', () => {
    expect(isLoopback('LOCALHOST')).toBe(true);
    expect(isLoopback('127.0.0.2')).toBe(false);
  });
});

describe('the stream page', () => {
  const main = readFileSync(join(import.meta.dir, 'main.tsx'), 'utf8');
  const css = readFileSync(join(import.meta.dir, 'fm.css'), 'utf8');
  const body = main.slice(main.indexOf('function StreamApp'), main.indexOf('// A device that can'));
  test('renders the two canvases and no control', () => {
    expect(body).toContain('fm-holo');
    expect(body).toContain('fm-overlay');
    for (const c of ['PlayerBar', 'Drawer', 'Kekek', 'MiniTransport', 'ComfortControls', 'Button', 'useCapture', 'AudioStatsReadout', 'addEventListener', 'onPointer', 'onClick']) expect(body).not.toContain(c);
  });
  test('the public build has no stream mode (dev server only)', () => {
    expect(main).toContain('const STREAM = __OZO_DEV__ ? streamMode(location.search, location.hostname) : null;');
  });
  test('the stage runs steady for the encoder and hides the picked pieces', () => {
    expect(body).toContain('stream: true');
    expect(body).toContain('hide: o.hide');
  });
  test('no cursor, no transitions, no pointer events', () => {
    expect(css).toMatch(/fm-streaming[^{]*\{ cursor: none !important; \}/);
    expect(css).toContain('.fm-stream { pointer-events: none;');
    expect(css).toMatch(/html\.fm-streaming \*[^{]*\{ transition: none !important; animation: none !important; \}/);
  });
  test('the clean view keeps a pause and a volume', () => {
    expect(main).toContain('<MiniTransport corner="bottom-right"');
    expect(main).toMatch(/clean && \(\s*<MiniTransport/);
    expect(css).toContain('.fm-clean .fm-dock');
  });
});
