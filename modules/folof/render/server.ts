// The render server: serves the render page itself (page.ts bundled by Bun at start, so a source edit elsewhere
// can't make Vite reload the page mid-render), hands it its job, takes each frame PNG it posts and pipes it into ffmpeg
// (nice'd, libx264, yuv420p, crf 18), and answers only once the frame is written, so the page never runs ahead.
// CORS stays open so render.html also works from the Vite dev server (?server=...). Bun only.
import type { Subprocess } from 'bun';

export interface ServeOptions {
  job: unknown;
  fps: number;
  /** The silent video ffmpeg writes. */
  out: string;
  log?: (m: string) => void;
}

export interface RenderServer { port: number; done: Promise<{ frames: number; error?: string }>; stop(): Promise<void> }

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': '*' };

/** Bundle page.ts for the browser; Vite-only imports (?worker&url, ?raw) become empty stubs, as nothing here uses them. */
async function bundlePage(): Promise<string> {
  const r = await Bun.build({ entrypoints: [`${import.meta.dir}/page.ts`], target: 'browser', plugins: [{ name: 'stub-vite-queries', setup(b) {
    b.onResolve({ filter: /\?(worker|url|raw)/ }, (a) => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default "";', loader: 'js' }));
  } }] });
  if (!r.success) throw new Error(`bundling the render page failed: ${r.logs.map(String).join('; ')}`);
  return r.outputs[0]!.text();
}

export async function startServer(o: ServeOptions): Promise<RenderServer> {
  const page = await bundlePage();
  const html = (await Bun.file(`${import.meta.dir}/render.html`).text()).replace('./page.ts', '/page.js');
  const log = o.log ?? ((m: string) => console.log(m));
  const ff: Subprocess<'pipe', 'inherit', 'inherit'> = Bun.spawn(
    ['nice', '-n', '15', 'ffmpeg', '-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(o.fps), '-c:v', 'png', '-i', '-',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', o.out],
    { stdin: 'pipe', stdout: 'inherit', stderr: 'inherit' });
  let frames = 0;
  let finish!: (v: { frames: number; error?: string }) => void;
  const done = new Promise<{ frames: number; error?: string }>((r) => { finish = r; });
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
      if (url.pathname === '/' || url.pathname === '/render.html') return new Response(html, { headers: { 'content-type': 'text/html' } });
      if (url.pathname === '/page.js') return new Response(page, { headers: { 'content-type': 'text/javascript' } });
      if (url.pathname === '/job') return Response.json(o.job, { headers: CORS });
      if (url.pathname === '/log') { log(`  page: ${await req.text()}`); return new Response('ok', { headers: CORS }); }
      if (url.pathname === '/frame') {
        const n = Number(url.searchParams.get('n'));
        if (n !== frames) return new Response(`expected frame ${frames}`, { status: 409, headers: CORS });
        ff.stdin.write(new Uint8Array(await req.arrayBuffer()));
        await ff.stdin.flush();
        frames++;
        return new Response('ok', { headers: CORS });
      }
      if (url.pathname === '/done') {
        const error = url.searchParams.get('error') ?? undefined;
        await ff.stdin.end();
        await ff.exited;
        finish({ frames, error });
        return new Response('ok', { headers: CORS });
      }
      return new Response('not found', { status: 404, headers: CORS });
    },
  });
  return {
    port: server.port!,
    done,
    async stop() { server.stop(true); try { ff.kill(); } catch { /* already gone */ } },
  };
}
