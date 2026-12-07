// `bun run preview:studio`: serves dist/studio on 127.0.0.1 the way Cloudflare Pages will, with the headers in _headers
// (so the Content-Security-Policy is tested locally too). Port: STUDIO_PORT, else 4332, else any free one.
import { existsSync, readFileSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';

const dist = resolve(import.meta.dir, '../../../dist/studio');
if (!existsSync(join(dist, 'index.html'))) { console.error('No dist/studio: run `bun run build:studio` first.'); process.exit(1); }

// _headers: blocks of a path pattern followed by indented "Name: value" lines.
const rules: { pattern: RegExp; headers: [string, string][] }[] = [];
for (const line of readFileSync(join(dist, '_headers'), 'utf8').split('\n')) {
  if (!line.trim() || line.trim().startsWith('#')) continue;
  if (!/^\s/.test(line)) rules.push({ pattern: new RegExp(`^${line.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`), headers: [] });
  else { const i = line.indexOf(':'); rules.at(-1)?.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]); }
}

const serve = (port: number) => Bun.serve({
  hostname: '127.0.0.1', port,
  fetch(req) {
    const path = new URL(req.url).pathname;
    const file = normalize(join(dist, path === '/' ? 'index.html' : decodeURIComponent(path)));
    if (!file.startsWith(dist) || path.startsWith('/_headers') || !existsSync(file)) return new Response('Not found', { status: 404 });
    const res = new Response(Bun.file(file));
    for (const r of rules) if (r.pattern.test(path)) for (const [k, v] of r.headers) res.headers.set(k, v);
    return res;
  },
});
let server;
try { server = serve(Number(process.env.STUDIO_PORT ?? 4332)); } catch { server = serve(0); }
console.log(`ozo studio preview: http://127.0.0.1:${server.port}/`);
