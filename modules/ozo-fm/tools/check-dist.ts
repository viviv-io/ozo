// `bun run check:fm`: checks dist/fm before anyone deploys it. Fails (exit 1) on any of:
//   - audio files (by name and by their first bytes), sourcemaps or sourceMappingURL comments;
//   - home paths ("/Users/", "/home/", "C:\Users"), the owner's handles and studio names, and the words "ava" and
//     "vavav" (the retired codename and the retired name) anywhere in the text;
//   - API keys and tokens; loopback or LAN addresses (127.0.0.1, localhost, 0.0.0.0, 192.168.x, 10.x); "/api/" paths;
//   - any web address except the W3C namespace names SVG and MathML need (never fetched);
//   - more than the expected files (the page, its assets, _headers, robots.txt, the favicon, the offline service worker
//     with its list, the manifest and its icons); a service worker that doesn't keep clear of the gate (/__gate, X-Gate);
//   - a missing PIN gate: functions/_middleware.ts must run gate/gate.ts (the splash site's copy, byte for byte, when
//     that repo is on this Mac), dist/fm must hold no _worker.js or _routes.json (either would replace or narrow the
//     Functions), and nothing may hold a PIN hash. The gate's own source gets the same text checks as the dist,
//     since Cloudflare runs it too.
// Then, when the Umbra gate is installed, `umbra.py scan` runs over the dist too: it knows the owner's private terms
// (his legal name among them) from his own terms file, which this repo never holds.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const dist = resolve(import.meta.dir, '../../../dist/fm');
if (!existsSync(join(dist, 'index.html'))) { console.error('No dist/fm/index.html: run `bun run build:fm` first.'); process.exit(1); }

const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });
const rel = (f: string) => f.slice(dist.length + 1);
const problems: string[] = [];
const AUDIO_EXT = /\.(wav|wave|mp3|ogg|oga|opus|flac|aif|aiff|aifc|m4a|aac|caf|webm|weba|mid|midi|als|adg|amxd|mod|xm|it|s3m)$/i;
const MAGIC: [string, number[]][] = [['RIFF', [0x52, 0x49, 0x46, 0x46]], ['ID3', [0x49, 0x44, 0x33]], ['OggS', [0x4f, 0x67, 0x67, 0x53]], ['fLaC', [0x66, 0x4c, 0x61, 0x43]], ['FORM', [0x46, 0x4f, 0x52, 0x4d]], ['MThd', [0x4d, 0x54, 0x68, 0x64]], ['MPEG frame', [0xff, 0xfb]]];
// Words, matched whole and case-insensitively. Short handles are words so "available" or "village" don't trip it.
// The owner's private words come from OZO_PRIVATE_WORDS (comma separated, kept outside the repo); Umbra holds the full list.
const WORDS = [...['ava', 'vavav', 'stg-'], ...(process.env.OZO_PRIVATE_WORDS ?? '').split(',').map((w) => w.trim()).filter(Boolean)];
const TEXT = [
  { re: /\/Users\/|\/home\/[a-z]|C:\\\\?Users|~\/(singularity|viviv|Music|Library|Workspace)/i, why: 'a home path' },
  { re: /\b(127\.0\.0\.1|0\.0\.0\.0|localhost|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|\[::1\])\b/i, why: 'a loopback or LAN address' },
  { re: /["'`]\/api\//, why: 'an /api/ path (the page must call no server)' },
  { re: /\b(sk-(ant-)?[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})/, why: 'an API key or token' },
  { re: /sourceMappingURL/, why: 'a sourcemap reference' },
];
// The broadcast stations' bucket (live.config.json), when it is another origin: the page reads its HLS.
const LIVE = (JSON.parse(readFileSync(resolve(import.meta.dir, '../live.config.json'), 'utf8')) as { base: string }).base;
const ALLOWED_HOSTS = ['www.w3.org', ...(/^https:\/\//.test(LIVE) ? [new URL(LIVE).hostname] : [])];
const EXPECTED = /^(index\.html|_headers|robots\.txt|favicon\.svg|assets\/(index|processor|tap-processor|engine|poly|chain|colourLayers|breaks\.worker|worklet|balab\.worklet|voxTimed\.processor|SpacePad|data\.gen|Kekek|hlsAudio)-[A-Za-z0-9_-]+\.(js|css)|assets\/(favicon|mark-[a-z-]+)-[A-Za-z0-9_-]+\.svg|sw\.js|boot\.js|sw-assets\.json|manifest\.webmanifest|icons\/icon-(180|192|512)\.png)$/;

const here = resolve(import.meta.dir, '..');
const GATE = [join(here, 'functions/_middleware.ts'), join(here, 'gate/gate.ts'), join(here, 'gate/owner.ts')];
const site = resolve(homedir(), 'singularity/viviv/open-source/site');
for (const f of GATE) if (!existsSync(f)) problems.push(`${f.slice(here.length + 1)}: missing (the PIN gate)`);
if (existsSync(GATE[0]!) && !/from '\.\.\/gate\/gate'/.test(readFileSync(GATE[0]!, 'utf8'))) problems.push('functions/_middleware.ts: not running the PIN gate');
for (const f of ['functions/_middleware.ts', 'gate/gate.ts', 'gate/gate.test.ts', 'gate/owner.ts', 'gate/owner.test.ts']) {
  const mine = join(here, f), theirs = join(site, f);
  if (existsSync(theirs) && existsSync(mine) && readFileSync(theirs, 'utf8') !== readFileSync(mine, 'utf8')) problems.push(`${f}: differs from the splash site's copy (keep the gate identical in both)`);
}

// The offline service worker must stay clear of the PIN gate: its routes pass through, its pages are never cached.
const swFile = join(dist, 'sw.js');
if (!existsSync(swFile)) problems.push('sw.js: missing (the offline service worker)');
else { const t = readFileSync(swFile, 'utf8'); for (const w of ['/__gate', 'X-Gate', 'Set-Cookie', 'ozo-fm-']) if (!t.includes(w)) problems.push(`sw.js: no "${w}" (the gate-safe checks)`); }

let bytes = 0;
for (const f of [...files(dist), ...GATE.filter(existsSync)]) {
  const name = f.startsWith(dist) ? rel(f) : f.slice(here.length + 1);
  const buf = readFileSync(f);
  if (f.startsWith(dist)) bytes += buf.length;
  if (f.startsWith(dist) && !EXPECTED.test(name)) problems.push(`${name}: unexpected file${/^_(worker\.js|routes\.json)$/.test(name) ? ' (would bypass the PIN gate)' : ''}`);
  if (/pbkdf2-sha256\$\d+\$[A-Za-z0-9_-]{16,}/.test(buf.toString('utf8'))) problems.push(`${name}: holds a PIN hash`);
  if (AUDIO_EXT.test(name)) problems.push(`${name}: an audio or project file`);
  if (name.endsWith('.map')) problems.push(`${name}: a sourcemap`);
  for (const [what, sig] of MAGIC) if (sig.every((b, i) => buf[i] === b)) problems.push(`${name}: starts like a ${what} file`);
  const text = buf.toString('utf8');
  for (const w of WORDS) if (new RegExp(`\\b${w}\\b`, 'i').test(text)) problems.push(`${name}: contains "${w}"`);
  for (const t of TEXT) { const m = t.re.exec(text); if (m) problems.push(`${name}: ${t.why} (${JSON.stringify(text.slice(Math.max(0, m.index - 20), m.index + 40))})`); }
  if (text.includes(homedir())) problems.push(`${name}: this machine's home folder`);
  for (const m of text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+)/gi)) if (!ALLOWED_HOSTS.includes(m[1]!.toLowerCase())) problems.push(`${name}: outside address ${m[0]}`);
}

// Umbra: the owner's private terms (legal name, emails, machine names) without this repo ever holding them.
const umbra = resolve(homedir(), 'singularity/quasar/umbra/umbra.py');
let umbraNote = 'Umbra not found: private-terms scan skipped';
if (existsSync(umbra)) {
  const r = Bun.spawnSync(['python3', umbra, 'scan', '--all', dist], { stdout: 'pipe', stderr: 'pipe' });
  if (r.exitCode === 0) umbraNote = 'Umbra scan clean';
  else { problems.push(`Umbra scan blocked (exit ${r.exitCode}):\n${r.stdout.toString()}${r.stderr.toString()}`.trim()); umbraNote = 'Umbra scan blocked'; }
}

if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`✓ dist/fm: ${files(dist).length} files, ${(bytes / 1024).toFixed(0)} KB; no audio, no sourcemaps, no home paths, no owner names, no "ava"/"vavav", no keys, no loopback or /api/, no outside addresses, PIN gate in front; ${umbraNote}`);
