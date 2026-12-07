// The HUD's machine readings (dev server only, loopback only, GET only, read only): CPU, load, memory, GPU and the
// virtual station's running streams. The server adds these routes only with --dev (bun run dev).
import { cpus, freemem, loadavg, platform, totalmem } from 'node:os';
import { fail, json, type Ctx } from '../../server/http';
import { gpuBusy, sh } from '../../station-virtual/core/types';
import { cpuPercent, vmStatUsed, type CpuTimes } from './stats';

const LOOP = /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1|localhost)$/;
const STREAMS = `http://127.0.0.1:${Number(process.env.OZO_STREAMS_PORT ?? 5849)}`;
let last: CpuTimes[] = cpus().map((c) => c.times);
let lastAt = 0, cached: unknown = null;

async function streams(): Promise<{ name: string; state: string; cpu: number }[]> {
  try {
    const r = await fetch(`${STREAMS}/streams`, { signal: AbortSignal.timeout(400) });
    if (!r.ok) return [];
    const j = await r.json() as { rows?: { spec: { id: string; name?: string }; status: { state: string; cpu: number } | null }[] };
    return (j.rows ?? []).filter((x) => x.status).map((x) => ({ name: x.spec.name ?? x.spec.id, state: x.status!.state, cpu: x.status!.cpu }));
  } catch { return []; }
}

export async function machine() {
  const now = Date.now();
  if (cached && now - lastAt < 900) return cached;
  const next = cpus().map((c) => c.times);
  const cpu = cpuPercent(last, next);
  last = next;
  const mac = platform() === 'darwin';
  const memUsed = mac ? vmStatUsed(sh(['vm_stat'])) : totalmem() - freemem();
  cached = { cpu, cores: next.length, load: loadavg().map((x) => Math.round(x * 100) / 100), memUsed, memTotal: totalmem(), gpu: mac ? gpuBusy(sh(['ioreg', '-r', '-d', '1', '-c', 'IOAccelerator'])) : null, streams: await streams(), at: now };
  lastAt = now;
  return cached;
}

export async function routes({ p, m, ip }: Ctx): Promise<Response | null> {
  if (p !== '/api/hud/machine') return null;
  if (m !== 'GET') return fail('read only', 405);
  if (ip && !LOOP.test(ip)) return fail('this Mac only', 403);
  return json(await machine());
}
