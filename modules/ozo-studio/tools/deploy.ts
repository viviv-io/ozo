// `bun run deploy:studio`: checks and uploads the existing dist/studio (the shared studio) to the Cloudflare Pages
// project in ../wrangler.toml ("ozo-studio"), the same way ozo fm's deploy.ts does (this file mirrors it; the deploy
// record is fm's, shared). It refuses to run unless CONFIRM_DEPLOY=1 is set, so nothing goes out by accident: the owner says yes
// to the exact build first, and while the PIN gate is not armed (no PIN_HASH secret on the project's production and
// preview environments). See ../DEPLOY.md.
//   DEPLOY_PREVIEW=<alias>   upload as a preview (https://<alias>.ozo-studio.pages.dev) instead of production
//   DEPLOY_APPROVAL="<text>" production only: who said yes and how (recorded; required for production)
//   EXPECT_DIST_SHA256=<hex>  refuse unless the dist is exactly this build (the deploy pipeline's approve sets it)
// Every step goes to the deploy record (deploy-record.ts): status.json while it runs, one line in deploys.jsonl when
// it is up. The browser smoke check is recorded after it with `bun modules/ozo-fm/tools/deploy-record.ts add`.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { addEvent, finish, step as record } from '../../ozo-fm/tools/deploy-record';

if (process.env.CONFIRM_DEPLOY !== '1') {
  console.error('Refusing to deploy: set CONFIRM_DEPLOY=1 once the owner has approved this exact build (see modules/ozo-studio/DEPLOY.md).');
  process.exit(1);
}
const ozo = resolve(import.meta.dir, '../../..');
const here = resolve(import.meta.dir, '..');
const PROJECT = 'ozo-studio';
const preview = (process.env.DEPLOY_PREVIEW ?? '').trim();
if (preview && !/^[a-z0-9-]{1,28}$/.test(preview)) { console.error('DEPLOY_PREVIEW: lowercase letters, digits and dashes'); process.exit(1); }
const target = preview ? 'preview' : 'production';
const approval = (process.env.DEPLOY_APPROVAL ?? '').trim();
if (!preview && !approval) { console.error('Refusing a production deploy without DEPLOY_APPROVAL (who said yes, and how).'); process.exit(1); }
// Wrangler needs Node ≥22.12; prefer node@22 (node@24 can fail to load simdjson on some Macs).
const node22 = '/opt/homebrew/opt/node@22/bin';
const node24 = '/opt/homebrew/opt/node@24/bin';
const nodeBin = existsSync(node22) ? node22 : existsSync(node24) ? node24 : '';
const env = { ...process.env, PATH: nodeBin ? `${nodeBin}:${process.env.PATH}` : process.env.PATH };
const commit = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD'], { cwd: ozo, stdout: 'pipe' }).stdout.toString().trim();
const fail = (name: string, note: string): never => { record(PROJECT, target, commit, name, 'fail', note); finish(false, note); console.error(note); process.exit(1); };
const run = (name: string, cmd: string[], cwd = ozo): string => {
  record(PROJECT, target, commit, name, 'running');
  console.log(`$ ${cmd.join(' ')}`);
  const r = Bun.spawnSync(cmd, { cwd, env, stdout: 'pipe', stderr: 'inherit' });
  const out = r.stdout.toString();
  process.stdout.write(out);
  if (r.exitCode !== 0) fail(name, `${name} failed (exit ${r.exitCode})`);
  record(PROJECT, target, commit, name, 'pass');
  return out;
};

// build:studio starts with maia-guard.ts, which refuses a dirty maia-ui and stamps the commit it used in dist/studio.maia-ui
// (Vite bundles maia-ui from disk without typechecking it; a half-finished edit there once shipped a blank page).
const stamp = resolve(ozo, 'dist/studio.maia-ui');
const index = resolve(ozo, 'dist/studio/index.html');
record(PROJECT, target, commit, 'build', 'running');
if (!existsSync(stamp) || !existsSync(index) || statSync(index).mtimeMs < statSync(stamp).mtimeMs) {
  fail('build', 'Refusing to deploy: dist/studio was not built by `bun run build:studio` against a clean maia-ui (no dist/studio.maia-ui stamp before it).');
}
const maiaUi = readFileSync(stamp, 'utf8').trim();
record(PROJECT, target, commit, 'build', 'pass', `maia-ui ${maiaUi}`);
console.log(`✓ dist/studio was built against maia-ui ${maiaUi}`);
// The build the owner approved is the one in dist/studio: check it as it is (rebuilding would make a different build).
run('check', ['bun', 'test', 'modules/ozo-studio', 'modules/ozo-fm/gate', 'modules/site-pin']);
run('scan', ['bun', 'modules/ozo-studio/tools/check-dist.ts']);    // private words and addresses, the gate, Umbra
record(PROJECT, target, commit, 'gate', 'running');
for (const e of ['production', 'preview']) {
  const r = Bun.spawnSync(['bunx', 'wrangler@4.170.0', 'pages', 'secret', 'list', '--project-name', PROJECT, '--env', e], { cwd: here, env, stdout: 'pipe', stderr: 'pipe' });
  if (r.exitCode !== 0 || !/\bPIN_HASH\b/.test(r.stdout.toString())) fail('gate', `Refusing to deploy: the PIN gate is not armed on ozo-studio (${e}). Set the PIN first (see ../DEPLOY.md).`);
}
record(PROJECT, target, commit, 'gate', 'pass', 'PIN_HASH set on production and preview');

// The dist's fingerprint: SHA-256 over "<sha256>  ./<path>" lines, sorted (the same as find | sort | shasum).
const dist = resolve(ozo, 'dist/studio');
const files: string[] = [];
const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
walk(dist);
const rel = files.map((f) => `./${f.slice(dist.length + 1)}`).sort();
const lines = rel.map((r) => `${new Bun.CryptoHasher('sha256').update(readFileSync(join(dist, r))).digest('hex')}  ${r}\n`).join('');
const distSha256 = new Bun.CryptoHasher('sha256').update(lines).digest('hex');
const bytes = files.reduce((n, f) => n + statSync(f).size, 0);
// The deploy pipeline's approve passes the approved build's fingerprint: any other dist is refused before the upload.
const expectDist = (process.env.EXPECT_DIST_SHA256 ?? '').trim();
if (expectDist && expectDist !== distSha256) fail('verify', `Refusing: this dist (${distSha256.slice(0, 12)}) is not the approved build (${expectDist.slice(0, 12)}).`);

// The project name comes from wrangler.toml (run from this folder); --branch main makes it the production deployment.
// Wrangler builds functions/ (the PIN gate) from this folder.
const out = run('upload', ['bunx', 'wrangler@4.170.0', 'pages', 'deploy', dist, '--branch', preview || 'main', '--commit-dirty=true'], here);
const id = /https:\/\/([0-9a-f]{8})\.[a-z0-9-]+\.pages\.dev/.exec(out)?.[1] ?? '';
addEvent({
  event: 'deploy', site: PROJECT, project: PROJECT, repo: 'ozo', commit, target,
  deploymentId: id, url: id ? `https://${id}.${PROJECT}.pages.dev` : '', alias: `https://${preview ? `${preview}.` : ''}${PROJECT}.pages.dev`,
  distSha256, files: files.length, bytes, maiaUi,
  checks: { build: 'pass', tests: 'pass', checkDist: 'pass', umbra: 'pass', privateGrep: 'pass' },
  approvedBy: preview ? null : 'owner', approval: preview ? '' : approval, by: 'deploy script',
});
finish(true);
console.log(`✓ ${target} ${id} · ${commit} · dist ${distSha256} · maia-ui ${maiaUi}\nNext: the browser smoke check, then record it: bun modules/ozo-fm/tools/deploy-record.ts add '{"event":"smoke","site":"${PROJECT}","deploymentId":"${id}",...}'`);
