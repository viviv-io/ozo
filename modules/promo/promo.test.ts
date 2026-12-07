import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyChange, listPieces, parsePost, pickedPasses, pieceFile, readState, sizeOf, STATE_FILE } from './index';
import { makeRoutes, thisMac } from './routes';
import type { Ctx } from '../../server/http';

const POST = `# Engine icons
## x
### Draft 1
Every synth in ozo has a face now.
### Draft 2
Twelve engines, twelve holo cards.
## bluesky
One caption for Bluesky.
## Alt text
- square-1080x1080.png: Twelve synth icons on black, the middle one tilted.
- story-1080x1920.mp4: The icons flip one by one.
`;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'promo-'));
  const promo = join(root, 'promo'), dp = join(root, 'design-pass');
  const a = join(promo, '2026-12-06-engine-icons');
  mkdirSync(a, { recursive: true });
  writeFileSync(join(a, 'square-1080x1080.png'), 'png'); writeFileSync(join(a, 'story-1080x1920.mp4'), 'mp4'); writeFileSync(join(a, 'notes.txt'), 'x');
  writeFileSync(join(a, 'post.md'), POST);
  const b = join(promo, '2026-12-05-ozo-reel');
  mkdirSync(b, { recursive: true });
  writeFileSync(join(b, 'wide-1920x1080.png'), 'png'); writeFileSync(join(b, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(b, 'piece.json'), JSON.stringify({ title: 'ozo reel', pass: 'ozo-reel', status: 'picked', files: [{ file: 'wide-1920x1080.png', platforms: ['x', 'youtube'] }, { file: '../escape.png' }] }));
  mkdirSync(join(promo, 'not-a-piece'));
  mkdirSync(join(dp, 'passes/engine-icons'), { recursive: true });
  writeFileSync(join(dp, 'passes/engine-icons/picks.jsonl'), JSON.stringify({ at: '2026-12-06T15:51:00Z', variant: 'C' }) + '\n');
  mkdirSync(join(dp, 'passes/no-picks'), { recursive: true });
  return { promo, dp };
}
const ctx = (path: string, o: { m?: string; host?: string; ip?: string; headers?: Record<string, string>; body?: unknown } = {}): Ctx => {
  const url = new URL(`http://${o.host ?? '127.0.0.1:47137'}${path}`);
  const req = new Request(url, { method: o.m ?? 'GET', headers: o.headers, body: o.body ? JSON.stringify(o.body) : undefined });
  return { req, url, p: url.pathname, q: url.searchParams, m: o.m ?? 'GET', ip: o.ip ?? '127.0.0.1' };
};

test('sizes come from WxH in the name', () => {
  expect(sizeOf('story-1080x1920.mp4')).toEqual({ size: '1080x1920', w: 1080, h: 1920 });
  expect(sizeOf('cover.png').size).toBeNull();
});

test('post.md: captions per platform with drafts, and alt text per file', () => {
  const p = parsePost(POST);
  expect(p.captions.map((c) => c.platform)).toEqual(['x', 'bluesky']);
  expect(p.captions[0]!.drafts).toEqual(['Every synth in ozo has a face now.', 'Twelve engines, twelve holo cards.']);
  expect(p.captions[1]!.drafts).toEqual(['One caption for Bluesky.']);
  expect(p.alt['story-1080x1920.mp4']).toBe('The icons flip one by one.');
  expect(parsePost('## Alt text\nOne paragraph for all.\n').altAll).toBe('One paragraph for all.');
});

test('pieces: newest first, piece.json wins, files stay inside their folder', () => {
  const { promo } = fixture();
  const ps = listPieces(promo);
  expect(ps.map((p) => p.id)).toEqual(['2026-12-06-engine-icons', '2026-12-05-ozo-reel']);
  const [icons, reel] = ps as [typeof ps[0], typeof ps[0]];
  expect(icons.status).toBe('draft');
  expect(icons.files.map((f) => [f.file, f.kind, f.size])).toEqual([['square-1080x1080.png', 'image', '1080x1080'], ['story-1080x1920.mp4', 'loop', '1080x1920']]);
  expect(icons.files[0]!.alt).toContain('Twelve synth icons');
  expect(reel.title).toBe('ozo reel'); expect(reel.status).toBe('picked'); expect(reel.pass).toBe('ozo-reel');
  expect(reel.files.map((f) => f.file)).toEqual(['wide-1920x1080.png']);
  expect(reel.files[0]!.platforms).toEqual(['x', 'youtube']);
  expect(pieceFile('2026-12-06-engine-icons', 'square-1080x1080.png', promo)).toContain('square-1080x1080.png');
  for (const bad of ['../2026-12-05-ozo-reel/wide-1920x1080.png', 'notes.txt', '.command-state.json', '']) expect(pieceFile('2026-12-06-engine-icons', bad, promo)).toBeNull();
  expect(pieceFile('../etc', 'passwd', promo)).toBeNull();
});

test('hand ticks: status, posted, calendar add, tick and drop; never deletes', () => {
  const { promo } = fixture();
  const ids = listPieces(promo).map((p) => p.id);
  let s = readState(promo);
  s = applyChange(s, { op: 'status', piece: ids[0], status: 'picked' }, ids);
  s = applyChange(s, { op: 'posted', piece: ids[1], where: 'bluesky', date: '2026-12-07', url: 'javascript:alert(1)' }, ids);
  s = applyChange(s, { op: 'cal-add', date: '2026-12-08', where: 'x', piece: ids[0] }, ids);
  s = applyChange(s, { op: 'cal-tick', id: s.calendar[0]!.id, done: true }, ids);
  s = applyChange(s, { op: 'cal-drop', id: s.calendar[0]!.id }, ids);
  expect(s.pieces[ids[0]!]!.status).toBe('picked');
  expect(s.pieces[ids[1]!]).toEqual({ status: 'posted', posted: [{ where: 'bluesky', date: '2026-12-07' }] });
  expect(s.calendar).toHaveLength(1);
  expect(s.calendar[0]).toMatchObject({ done: true, dropped: true });
  expect(() => applyChange(s, { op: 'status', piece: ids[0], status: 'live' }, ids)).toThrow();
  expect(() => applyChange(s, { op: 'status', piece: 'nope', status: 'draft' }, ids)).toThrow();
  expect(() => applyChange(s, { op: 'cal-add', date: 'soon' }, ids)).toThrow();
  expect(() => applyChange(s, { op: 'delete' }, ids)).toThrow();
});

test('picked passes: only passes with picks', () => {
  const { dp } = fixture();
  expect(pickedPasses(dp)).toEqual([{ name: 'engine-icons', picks: 1, last: '2026-12-06T15:51:00Z' }]);
});

test('routes: reads for this Mac, state writes need the header, make and open are this Mac only', async () => {
  const { promo, dp } = fixture();
  const ran: { argv: string[]; cwd: string }[] = [], opened: string[] = [];
  const r = makeRoutes({ dir: promo, designPass: dp, run: (argv, cwd) => { ran.push({ argv, cwd }); return { id: 7 }; }, open: (p) => opened.push(p) });
  const list = await (await r(ctx('/api/promo')))!.json();
  expect(list.pieces).toHaveLength(2); expect(list.here).toBe(true); expect(list.passes[0].name).toBe('engine-icons');
  expect(list.platforms.every((p: { compose: string }) => p.compose === '' || p.compose.startsWith('https://'))).toBe(true);
  const f = (await r(ctx('/api/promo/file?piece=2026-12-06-engine-icons&file=square-1080x1080.png&download=1')))!;
  expect(f.status).toBe(200); expect(f.headers.get('Content-Type')).toBe('image/png'); expect(f.headers.get('Content-Disposition')).toContain('attachment');
  expect((await r(ctx('/api/promo/file?piece=2026-12-06-engine-icons&file=..%2F..%2Fx.png')))!.status).toBe(404);
  // SVG thumbnails load as images, but never run as a page on this origin
  const svg = (await r(ctx(`/api/promo/file?piece=${encodeURIComponent(list.pieces.find((x: { title: string }) => x.title === 'ozo reel').id)}&file=card.svg`)))!;
  expect(svg.status).toBe(200); expect(svg.headers.get('Content-Type')).toBe('image/svg+xml'); expect(svg.headers.get('Content-Security-Policy')).toContain('sandbox');
  // writes
  expect((await r(ctx('/api/promo/state', { m: 'POST', body: { op: 'status', piece: '2026-12-06-engine-icons', status: 'posted' } })))!.status).toBe(403);
  const ok = await r(ctx('/api/promo/state', { m: 'POST', headers: { 'X-Promo': '1', 'Content-Type': 'application/json' }, body: { op: 'status', piece: '2026-12-06-engine-icons', status: 'posted' } }));
  expect(ok!.status).toBe(200);
  expect(JSON.parse(readFileSync(join(promo, STATE_FILE), 'utf8')).pieces['2026-12-06-engine-icons'].status).toBe('posted');
  expect((await r(ctx('/api/promo/state', { m: 'POST', headers: { 'X-Promo': '1', Origin: 'https://evil.example' }, body: { op: 'status' } })))!.status).toBe(403);
  // make: a picked pass only, argv fixed, cwd design-pass
  expect((await r(ctx('/api/promo/make', { m: 'POST', headers: { 'X-Promo': '1' }, body: { pass: 'no-picks' } })))!.status).toBe(400);
  expect((await r(ctx('/api/promo/make', { m: 'POST', headers: { 'X-Promo': '1' }, body: { pass: 'engine-icons; rm -rf ~' } })))!.status).toBe(400);
  const made = await r(ctx('/api/promo/make', { m: 'POST', headers: { 'X-Promo': '1' }, body: { pass: 'engine-icons' } }));
  expect(made!.status).toBe(200);
  expect(ran).toEqual([{ argv: ['bun', 'run', 'promo', 'engine-icons'], cwd: dp }]);
  expect((await r(ctx('/api/promo/open', { m: 'POST', headers: { 'X-Promo': '1' }, body: { piece: '2026-12-05-ozo-reel' } })))!.status).toBe(200);
  expect(opened).toEqual([join(promo, '2026-12-05-ozo-reel')]);
  // through the tailnet (owner allowed by the test's owner rule): reads and ticks yes, make and open no
  const owner = makeRoutes({ dir: promo, designPass: dp, run: () => { throw new Error('must not run'); }, open: () => { throw new Error('must not open'); }, owner: () => true });
  const tail = { host: 'box.tail0000.ts.net', ip: '127.0.0.1', headers: { 'X-Promo': '1', 'Tailscale-User-Login': 'owner@example.com', 'X-Forwarded-For': '100.64.0.2' } };
  expect((await owner(ctx('/api/promo', tail)))!.status).toBe(200);
  expect((await (await owner(ctx('/api/promo', tail)))!.json()).here).toBe(false);
  expect((await owner(ctx('/api/promo/make', { ...tail, m: 'POST', body: { pass: 'engine-icons' } })))!.status).toBe(403);
  expect((await owner(ctx('/api/promo/open', { ...tail, m: 'POST', body: {} })))!.status).toBe(403);
  // nobody else
  const nobody = makeRoutes({ dir: promo, designPass: dp, owner: () => false });
  expect((await nobody(ctx('/api/promo')))!.status).toBe(403);
  expect(await r(ctx('/api/other'))).toBeNull();
});

test('thisMac: loopback address, Host and Origin, and no tailnet headers', () => {
  expect(thisMac(ctx('/api/promo'))).toBe(true);
  expect(thisMac(ctx('/api/promo', { ip: '100.64.0.2' }))).toBe(false);
  expect(thisMac(ctx('/api/promo', { host: 'box.tail0000.ts.net' }))).toBe(false);
  expect(thisMac(ctx('/api/promo', { headers: { 'Tailscale-User-Login': 'owner@example.com' } }))).toBe(false);
  expect(thisMac(ctx('/api/promo', { headers: { Origin: 'https://box.tail0000.ts.net' } }))).toBe(false);
});
