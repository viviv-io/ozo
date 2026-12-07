// Docs counts: read from the docs app's bridge, numbers only, links only to this Mac, and the route GET-only and loopback-only.
import { expect, test } from 'bun:test';
import { docsPublic } from './index';
import { routes } from './routes';

const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test('counts and links from the docs app', async () => {
  const d = await docsPublic(answer({ summary: { private: 19, public: 2, published: 1, waiting: 3 }, siteUrl: 'http://127.0.0.1:1113/', privateUrl: 'http://127.0.0.1:1112/public' }), 'http://127.0.0.1:1112');
  expect(d).toMatchObject({ ok: true, private: 19, public: 2, published: 1, waiting: 3, publicUrl: 'http://127.0.0.1:1113/', privateUrl: 'http://127.0.0.1:1112/public' });
});

test('anything odd becomes zero, and links off this Mac are dropped', async () => {
  const d = await docsPublic(answer({ summary: { private: 'x', public: -1 }, siteUrl: 'https://example.com/' }), 'http://127.0.0.1:1112');
  expect(d).toMatchObject({ ok: true, private: 0, public: 0, publicUrl: '' });
});

test('a docs app that is down or elsewhere is reported, never thrown', async () => {
  const down = (async () => { throw new Error('refused'); }) as unknown as typeof fetch;
  expect(await docsPublic(down, 'http://127.0.0.1:1112')).toMatchObject({ ok: false, error: 'the docs app is not running' });
  expect(await docsPublic(answer({}), 'http://docs.example.com')).toMatchObject({ ok: false });
  expect(await docsPublic(answer({}, 500), 'http://127.0.0.1:1112')).toMatchObject({ ok: false, error: 'the docs app answered 500' });
});

test('the route is GET only and loopback only', async () => {
  const ctx = (m: string, host: string) => ({ req: new Request(`http://${host}/api/docs-public`), url: new URL(`http://${host}/api/docs-public`), p: '/api/docs-public', q: new URLSearchParams(), m });
  expect((await routes(ctx('POST', '127.0.0.1:5847')))!.status).toBe(405);
  expect((await routes(ctx('GET', '192.0.2.1:5847')))!.status).toBe(403);
  expect(await routes({ ...ctx('GET', '127.0.0.1:5847'), p: '/api/other' })).toBeNull();
});
