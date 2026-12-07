// `bun run check:studio`: checks dist/studio before anyone deploys it (the shared studio, behind the PIN gate).
// The same rules as ozo fm's check (modules/ozo-fm/tools/check-dist.ts), adjusted for a whole studio:
//   - no audio or project files, no sourcemaps, no home paths, no owner names, no "ava" / "vavav" (retired names), no keys or tokens,
//     no PIN hash, no outside web address (W3C namespace names only), no file outside the expected set;
//   - "/api/" may appear only as the few generic routes the shared modules name and guard.ts answers on the page
//     (a new one fails, so a newly shared page can't quietly start calling the owner's server);
//   - loopback text only inside the phone-link helper's own regex (it rewrites a loopback URL; it names no machine);
//   - the PIN gate in front: functions/_middleware.ts runs ozo fm's gate (identical to the splash site's);
//   - the offline cache: sw.js and sw-assets.json list exactly the build's files.
// Then Umbra scans the dist with the owner's private terms (his own terms file; this repo never holds them).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// `bun run check:island` (argument "island") checks dist/island, the deserted-island build that ships inside the app:
// the same content rules, no PIN gate (nothing is served to anyone), and island-assets.json in place of the offline cache.
const ISLAND = process.argv[2] === 'island';
const NAME = ISLAND ? 'island' : 'studio';
const dist = resolve(import.meta.dir, `../../../dist/${NAME}`);
if (!existsSync(join(dist, 'index.html'))) { console.error(`No dist/${NAME}/index.html: run \`bun run build:${NAME}\` first.`); process.exit(1); }
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });
const rel = (f: string) => f.slice(dist.length + 1);
const problems: string[] = [];
const AUDIO_EXT = /\.(wav|wave|mp3|ogg|oga|opus|flac|aif|aiff|aifc|m4a|aac|caf|webm|weba|mid|midi|als|adg|amxd|mod|xm|it|s3m)$/i;
const MAGIC: [string, number[]][] = [['RIFF', [0x52, 0x49, 0x46, 0x46]], ['ID3', [0x49, 0x44, 0x33]], ['OggS', [0x4f, 0x67, 0x67, 0x53]], ['fLaC', [0x66, 0x4c, 0x61, 0x43]], ['FORM', [0x46, 0x4f, 0x52, 0x4d]], ['MThd', [0x4d, 0x54, 0x68, 0x64]], ['MPEG frame', [0xff, 0xfb]]];
// The owner's private words come from OZO_PRIVATE_WORDS (comma separated, kept outside the repo); Umbra holds the full list.
const WORDS = [...['ava', 'vavav', ], ...(process.env.OZO_PRIVATE_WORDS ?? '').split(',').map((w) => w.trim()).filter(Boolean)];
// The generic routes shared modules still name; guard.ts answers every one of them on the page.
const API_OK = new Set(['/api/', '/api/jobs', '/api/jobs/', '/api/palette', '/api/palette/run', '/api/palette/choices', '/api/fetef/index', '/api/fetef/docs', '/api/fetef/servers', '/api/tailnet', '/api/settings', '/api/reveal', '/api/livelink/stream', '/api/holo', '/api/health', '/api/audio', '/api/sounds', '/api/sampler', '/api/pipip/songs', '/api/pipip/songs/', '/api/pipip/export', '/api/experimental', '/api/experimental/seen',
  // fetef's station job list (modules/fetef/Fetef.tsx) reads the baton board; guard.ts answers it on the page like any /api/ call, and fetef shows no jobs.
  '/api/baton',
  // capture's Keep in Library sink (modules/capture/sinks.ts): guard.ts refuses it on the page, so capture falls through to its download sink.
  '/api/library/keep',
  // The island build also carries senes (its Push 2 chip asks whether Live holds the Push) and the shell's baton
  // heartbeat check; guard.ts refuses both on the page like every other route.
  ...(ISLAND ? ['/api/push2/live', '/api/baton'] : [])]);
const LOOPBACK_OK = ['/^http:\\/\\/(127\\.0\\.0\\.1|localhost):\\d+/', '/^http:\\/\\/(127\\.0\\.0\\.1|localhost)/'];
const TEXT = [
  { re: /\/Users\/|\/home\/[a-z]|C:\\\\?Users|~\/(singularity|viviv|Music|Library|Workspace)/i, why: 'a home path' },
  { re: /\b(sk-(ant-)?[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})/, why: 'an API key or token' },
  { re: /sourceMappingURL/, why: 'a sourcemap reference' },
  { re: /\b(stg-\d{3,}|vt-[a-z]+-\d{3,})/i, why: 'a staged or Pool sound id' },
  { re: /\.ts\.net\b|tail[0-9a-f]{5,}/i, why: 'a tailnet name' },
];
const EXPECTED = /^(index\.html|_headers|robots\.txt|favicon\.svg|sw\.js|sw-assets\.json|island-assets\.json|holo-shards\.wasm|assets\/[A-Za-z0-9._-]+\.(js|css|svg|wasm|woff2?))$/;

// The gate.
const here = resolve(import.meta.dir, '..');
const mw = join(here, 'functions/_middleware.ts');
if (!ISLAND && !existsSync(mw) || !/from '\.\.\/\.\.\/ozo-fm\/gate\/gate'/.test(readFileSync(mw, 'utf8'))) problems.push('functions/_middleware.ts: not running the PIN gate');
if (!ISLAND && readdirSync(join(here, 'functions')).join() !== '_middleware.ts') problems.push('functions/: holds more than the PIN gate');
const fmGate = resolve(here, '../ozo-fm/gate');
const site = resolve(homedir(), 'singularity/viviv/open-source/site');
for (const f of ['gate.ts', 'owner.ts']) {
  const theirs = join(site, 'gate', f);
  if (existsSync(theirs) && readFileSync(theirs, 'utf8') !== readFileSync(join(fmGate, f), 'utf8')) problems.push(`ozo-fm/gate/${f}: differs from the splash site's copy`);
}

let bytes = 0;
const all = files(dist);
for (const f of [...all, ...(ISLAND ? [] : [mw, join(fmGate, 'gate.ts'), join(fmGate, 'owner.ts')])]) {
  const inDist = f.startsWith(dist);
  const name = inDist ? rel(f) : f.slice(resolve(here, '..').length + 1);
  const buf = readFileSync(f);
  if (inDist) bytes += buf.length;
  if (inDist && !EXPECTED.test(name)) problems.push(`${name}: unexpected file${/^_(worker\.js|routes\.json)$/.test(name) ? ' (would bypass the PIN gate)' : ''}`);
  if (AUDIO_EXT.test(name)) problems.push(`${name}: an audio or project file`);
  if (name.endsWith('.map')) problems.push(`${name}: a sourcemap`);
  if (!name.endsWith('.wasm')) for (const [what, sig] of MAGIC) if (sig.every((b, i) => buf[i] === b)) problems.push(`${name}: starts like a ${what} file`);
  const text = buf.toString('utf8');
  if (/pbkdf2-sha256\$\d+\$[A-Za-z0-9_-]{16,}/.test(text)) problems.push(`${name}: holds a PIN hash`);
  for (const w of WORDS) if (new RegExp(`\\b${w}\\b`, 'i').test(text)) problems.push(`${name}: contains "${w}"`);
  for (const t of TEXT) { const m = t.re.exec(text); if (m) problems.push(`${name}: ${t.why} (${JSON.stringify(text.slice(Math.max(0, m.index - 20), m.index + 40))})`); }
  if (text.includes(homedir())) problems.push(`${name}: this machine's home folder`);
  if (!inDist) continue;
  for (const m of text.matchAll(/["'`](\/api\/[A-Za-z0-9/_-]*)/g)) if (!API_OK.has(m[1]!)) problems.push(`${name}: a server route not answered by guard.ts's list (${m[1]})`);
  let t2 = text; for (const ok of LOOPBACK_OK) t2 = t2.split(ok).join('');
  const lb = /\b(127\.0\.0\.1|0\.0\.0\.0|localhost|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|\[::1\])\b/i.exec(t2);
  if (lb) problems.push(`${name}: a loopback or LAN address (${JSON.stringify(t2.slice(Math.max(0, lb.index - 30), lb.index + 40))})`);
  for (const m of text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+)/gi)) if (m[1]!.toLowerCase() !== 'www.w3.org') problems.push(`${name}: outside address ${m[0]}`);
}

// The offline cache lists exactly the build (plus "/" for the page).
if (ISLAND) try {
  const listed = (JSON.parse(readFileSync(join(dist, 'island-assets.json'), 'utf8')) as string[]).filter((f) => f !== '/').map((f) => f.slice(1)).sort();
  const shipped = all.map(rel).filter((n) => n !== 'index.html').sort();
  if (JSON.stringify(listed) !== JSON.stringify(shipped)) problems.push(`island-assets.json: does not match the build (${listed.length} listed, ${shipped.length} shipped)`);
  if (all.some((f) => /(^|\/)sw\.js$/.test(rel(f)))) problems.push('sw.js: the island build has no service worker');
} catch (e) { problems.push(`island list: ${String(e)}`); }
else try {
  const listed = (JSON.parse(readFileSync(join(dist, 'sw-assets.json'), 'utf8')) as string[]).filter((f) => f !== '/').map((f) => f.slice(1)).sort();
  const shipped = all.map(rel).filter((n) => !['index.html', '_headers', 'robots.txt', 'sw.js'].includes(n)).sort();
  if (JSON.stringify(listed) !== JSON.stringify(shipped)) problems.push(`sw-assets.json: does not match the build (${listed.length} listed, ${shipped.length} shipped)`);
  if (!readFileSync(join(dist, 'sw.js'), 'utf8').includes('X-Gate')) problems.push('sw.js: does not refuse the gate page');
} catch (e) { problems.push(`offline cache: ${String(e)}`); }

const umbra = resolve(homedir(), 'singularity/quasar/umbra/umbra.py');
let umbraNote = 'Umbra not found: private-terms scan skipped';
if (existsSync(umbra)) {
  const r = Bun.spawnSync(['python3', umbra, 'scan', '--all', dist], { stdout: 'pipe', stderr: 'pipe' });
  if (r.exitCode === 0) umbraNote = 'Umbra scan clean';
  else { problems.push(`Umbra scan blocked (exit ${r.exitCode}):\n${r.stdout.toString()}${r.stderr.toString()}`.trim()); umbraNote = 'Umbra scan blocked'; }
}

if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`✓ dist/${NAME}: ${all.length} files, ${(bytes / 1024).toFixed(0)} KB; no audio, no sourcemaps, no home paths, no owner names, no codename, no keys, only guarded /api/ names, no outside addresses, ${ISLAND ? 'no service worker, island list matches' : 'PIN gate in front, offline list matches'}; ${umbraNote}`);
