// Live check of starfield's MCP server: starts it on stdio as Claude Code does, then initialize, tools/list and every
// read tool, printing each step and whether its data is live, partial or missing. Never calls starfield_open.
//   bun modules/starfield-mcp/check.ts
const main = new URL('./main.ts', import.meta.url).pathname;
const p = Bun.spawn([process.execPath, main], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' });
const reader = p.stdout.getReader();
let buf = '';
async function next(): Promise<Record<string, unknown>> {
  for (;;) {
    const nl = buf.indexOf('\n');
    if (nl >= 0) { const line = buf.slice(0, nl); buf = buf.slice(nl + 1); return JSON.parse(line); }
    const { value, done } = await reader.read();
    if (done) throw new Error('server closed');
    buf += new TextDecoder().decode(value);
  }
}
let id = 0;
async function rpc(method: string, params: object = {}) { p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n'); return next(); }

const fails: string[] = [];
const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } }) as { result?: { serverInfo?: { name?: string } } };
console.log(`initialize: ${init.result?.serverInfo?.name ?? 'no answer'}`);
if (init.result?.serverInfo?.name !== 'starfield') fails.push('initialize');
p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
const list = await rpc('tools/list') as { result?: { tools?: { name: string }[] } };
const names = (list.result?.tools ?? []).map((t) => t.name);
console.log(`tools/list: ${names.join(', ')}`);
if (names.length !== 7) fails.push('tools/list');
for (const [name, args] of [['starfield_status', {}], ['starfield_attention', { limit: 3 }], ['starfield_waiting', { limit: 3 }], ['starfield_designs', {}], ['starfield_sites', {}], ['starfield_cloudflare', {}], ['starfield_baton', {}], ['starfield_search', { query: 'ozo' }]] as const) {
  const r = await rpc('tools/call', { name, arguments: args }) as { result?: { content?: { text: string }[]; isError?: boolean } };
  const text = r.result?.content?.[0]?.text ?? '';
  let out: { data?: string; why?: string; summary?: string; count?: number } = {};
  try { out = JSON.parse(text); } catch { fails.push(name); }
  console.log(`${name}: ${out.data ?? '?'}${out.summary ? `, ${out.summary}` : ''}${typeof out.count === 'number' ? `, ${out.count} items` : ''}${out.why ? ` (${out.why})` : ''}`);
  if (!out.data || r.result?.isError) fails.push(name);
}
p.stdin.end();
await p.exited;
console.log(fails.length ? `Failed: ${fails.join(', ')}` : 'All checks passed');
process.exit(fails.length ? 1 : 0);
