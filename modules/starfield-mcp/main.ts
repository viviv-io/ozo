// starfield's MCP server over stdio: `bun modules/starfield-mcp/main.ts`. Newline-delimited JSON-RPC in, answers out,
// one at a time and in order. Logs go to stderr only. Talks to 127.0.0.1 only. See README.md.
import { answer, realDeps, VERSION } from './core';

const deps = realDeps();
const send = (o: object) => process.stdout.write(JSON.stringify(o) + '\n');
let buf = '';
let queue = Promise.resolve();
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buf += chunk;
  let nl: number;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    queue = queue.then(async () => {
      let msg: unknown;
      try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
      const out = await answer(deps, msg).catch((e: Error) => ({ jsonrpc: '2.0', id: null, error: { code: -32603, message: e.message } }));
      if (out) send(out);
    });
  }
});
process.stdin.on('end', () => { queue.then(() => process.exit(0)); });
console.error(`starfield-mcp ${VERSION}: ready on stdio (127.0.0.1 only)`);
