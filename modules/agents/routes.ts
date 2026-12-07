// Local model routes: Ollama status and the ask box (think off for qwen3).

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, basename, dirname } from 'node:path';
import { json, fail, body, type Ctx } from '../../server/http';

import { settings } from '../settings';
import { AI } from '../mode';

const OLLAMA = settings().ollama;

export async function routes(c: Ctx): Promise<Response | null> {
  const { req, url, p, q, m } = c; void req; void url; void q; void m;
  // Ollama
  if (!AI && p.startsWith('/api/ollama')) return p === '/api/ollama' ? json({ up: false, off: 'no AI in this build', models: [], loaded: [] }) : fail('no AI in this build', 403);
  if (p === '/api/ollama') {
    try {
      const [tags, ps, ver] = await Promise.all([
        fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()),
        fetch(`${OLLAMA}/api/ps`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => ({ models: [] })),
        fetch(`${OLLAMA}/api/version`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => ({})),
      ]) as [{ models: { name: string; size: number; details?: { parameter_size?: string; family?: string }; remote_host?: string }[] }, { models: { name: string; size_vram?: number; expires_at?: string }[] }, { version?: string }];
      const models = tags.models.map((x) => ({ name: x.name, size: x.size, params: x.details?.parameter_size, family: x.details?.family, cloud: /[-:]cloud$/.test(x.name) || Boolean(x.remote_host), loaded: ps.models.some((l) => l.name === x.name) }));
      return json({ up: true, version: ver.version, models, loaded: ps.models });
    } catch { return json({ up: false, models: [], loaded: [] }); }
  }
  if (p === '/api/ollama/ask' && m === 'POST') {
    const b = await body(req);
    const model = String(b.model || 'qwen3:8b');
    const prompt = String(b.prompt ?? '').slice(0, 8000);
    const t0 = Date.now();
    try {
      const r = await fetch(`${OLLAMA}/api/generate`, {
        method: 'POST', signal: AbortSignal.timeout(180_000),
        body: JSON.stringify({ model, prompt, system: b.system ? String(b.system) : undefined, stream: false, think: false, keep_alive: '30m', options: { temperature: 0.4 } }),
      }).then((x) => x.json()) as { response?: string; error?: string; eval_count?: number };
      if (r.error) return fail(r.error);
      return json({ text: (r.response ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(), ms: Date.now() - t0, tokens: r.eval_count });
    } catch (e) { return fail(e, 502); }
  }

  return null;
}
