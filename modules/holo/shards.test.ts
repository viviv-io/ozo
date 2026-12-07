// The WASM and TypeScript shard engines must agree (same maths, float32 rounding aside).
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { JsShards, wasmShards, OUT } from './shards';

test('wasm and js shards agree', async () => {
  const wasm = join(import.meta.dir, '../../public/holo-shards.wasm');
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(Bun.file(wasm))) as unknown as typeof fetch;
  try {
    const n = 400, a = new JsShards(n, 7, 1.6), b = await wasmShards(n, 7, 1.6, 'holo-shards.wasm');
    for (let i = 0; i < 240; i++) for (const s of [a, b]) s.step(1 / 60, i / 60, 0.5, 0.6, i % 20 === 0 ? 1 : 0, 0, 0, 0.1, 0, 0, 0, 0.5, 0.3, 0.5);
    const x = a.out(), y = b.out();
    let worst = 0;
    for (let i = 0; i < n * OUT; i++) worst = Math.max(worst, Math.abs(x[i] - y[i]));
    expect(worst).toBeLessThan(1e-3);
  } finally { globalThis.fetch = real; }
});
