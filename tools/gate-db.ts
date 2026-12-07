// One-time setup for the instant guest code (a Cloudflare account change, so it only runs with the owner's yes).
//   bun tools/gate-db.ts plan            prints exactly what will change; changes nothing
//   CONFIRM_ACCOUNT_CHANGE=1 bun tools/gate-db.ts create
//                                        makes the D1 database "ozo-gate" and its guest table, and saves its name for this Mac
//                                        (~/.config/ozo/gate-db.json); prints the binding block
//   bun tools/gate-db.ts bind DIR...     adds that [[d1_databases]] block to DIR/wrangler.toml (the gated sites' folders)
// After create and bind, each gated site needs one deploy of the new gate (the owner's press, as always); after that a
// guest code, and End Now, take effect at once. Only hashes and times are ever stored there.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DB_NAME, SCHEMA, configPath } from '../modules/site-pin/instant';
import { exec, wranglerEnv } from '../modules/site-pin';

const env = wranglerEnv();   // Node 24 first on PATH: wrangler stops on older Node

const W = ['bunx', 'wrangler@4.170.0'];
const block = (id: string) => `\n# Guest code, read by the gate on each request that needs it (gate/gate.ts GATE_DB). One database shared by the gated sites.\n# Only a hash and an end time are stored in it.\n[[d1_databases]]\nbinding = "GATE_DB"\ndatabase_name = "${DB_NAME}"\ndatabase_id = "${id}"\n`;
const cmd = process.argv[2];

if (cmd === 'plan' || !cmd) {
  console.log(`Account changes this makes (nothing is changed by "plan"):
  1. ${W.join(' ')} d1 create ${DB_NAME}                  a new D1 database (free plan: 5 GB, 5 million reads a day)
  2. ${W.join(' ')} d1 execute ${DB_NAME} --remote --command "${SCHEMA}"
  3. Saves the database name in ${configPath()} (this Mac only)
  4. Adds a [[d1_databases]] binding GATE_DB to each gated site's wrangler.toml (in git; bound on that site's next deploy)
Then one deploy per gated site (ozo-site, ozo-fm, viviv-site, ozo-studio), the owner's press as always.`);
} else if (cmd === 'create') {
  if (process.env.CONFIRM_ACCOUNT_CHANGE !== '1') { console.error('This changes the Cloudflare account. Run "plan", then repeat with CONFIRM_ACCOUNT_CHANGE=1 after the owner says yes.'); process.exit(2); }
  console.log(`Creating the D1 database ${DB_NAME}…`);
  const c = await exec([...W, 'd1', 'create', DB_NAME], { env });
  const id = /database_id"?\s*[:=]\s*"?([0-9a-f-]{36})/i.exec(c.out + c.err)?.[1];
  if (c.code !== 0 || !id) { console.error((c.err || c.out).split('\n').slice(0, 6).join('\n')); process.exit(1); }
  console.log('Making its guest table…');
  const t = await exec([...W, 'd1', 'execute', DB_NAME, '--remote', '--command', SCHEMA], { env });
  if (t.code !== 0) { console.error((t.err || t.out).split('\n').slice(0, 6).join('\n')); process.exit(1); }
  mkdirSync(dirname(configPath()), { recursive: true });
  writeFileSync(configPath(), JSON.stringify({ name: DB_NAME, id }, null, 2) + '\n', { mode: 0o600 });
  console.log(`Done. Saved ${configPath()}. Add this to each gated site's wrangler.toml (or run "bind DIR…"):${block(id)}`);
} else if (cmd === 'bind') {
  const id = JSON.parse(readFileSync(configPath(), 'utf8')).id as string;
  for (const dir of process.argv.slice(3)) {
    const f = join(dir, 'wrangler.toml');
    if (!existsSync(f)) { console.log(`skip ${dir}: no wrangler.toml`); continue; }
    if (readFileSync(f, 'utf8').includes('GATE_DB')) { console.log(`ok ${dir}: already bound`); continue; }
    appendFileSync(f, block(id)); console.log(`bound ${dir}`);
  }
} else { console.error('usage: bun tools/gate-db.ts plan | create | bind DIR…'); process.exit(1); }
