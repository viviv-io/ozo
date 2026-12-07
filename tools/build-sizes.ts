// Records build sizes into the CSV on this machine (modules/sizes/file.ts), and reports them.
//   bun tools/build-sizes.ts web <flavour>             dist/<flavour> (the build:* scripts call this)
//   bun tools/build-sizes.ts app <target> <path.app>   a built Mac or iOS app (apps/ozo-app/tools/install*.sh call this)
//   bun tools/build-sizes.ts all                       every dist/* that exists
//   bun tools/build-sizes.ts [report] [--json]         the newest size per target, warnings at 75 MB, alerts at 95 MB
// Never fails a build: a measuring problem prints a line and exits 0.
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { appendRow, readRows, sizesCsv, walk } from '../modules/sizes/file';
import { ALERT_BYTES, WARN_BYTES, fmt, latest, topOf, type SizeKind } from '../modules/sizes/sizes';

const ROOT = resolve(import.meta.dir, '..');
const commit = () => Bun.spawnSync(['git', '-C', ROOT, 'rev-parse', '--short', 'HEAD'], { stdout: 'pipe' }).stdout.toString().trim();

function record(target: string, kind: SizeKind, path: string): void {
  if (!existsSync(path)) { console.log(`sizes: nothing at ${target}, not recorded`); return; }
  const entries = walk(path);
  const bytes = entries.reduce((a, e) => a + e.bytes, 0);
  appendRow({ at: new Date().toISOString(), target, kind, bytes, files: entries.length, commit: commit(), top: topOf(entries) });
  const flag = bytes >= ALERT_BYTES ? '  ALERT: near 100 MB, time to think about core mode' : bytes >= WARN_BYTES ? '  warning: over 75 MB' : '';
  console.log(`sizes: ${target} ${fmt(bytes)} (${entries.length} files)${flag}`);
}

function report(json: boolean): void {
  const l = latest(readRows());
  if (json) { console.log(JSON.stringify(l, null, 2)); return; }
  if (!l.length) { console.log(`No sizes yet (${sizesCsv()}). Build something, or run: bun tools/build-sizes.ts all`); return; }
  for (const r of l) {
    const d = r.delta == null ? '' : ` (${r.delta >= 0 ? '+' : '−'}${fmt(Math.abs(r.delta))})`;
    console.log(`${r.level === 'alert' ? '‼' : r.level === 'warn' ? '!' : ' '} ${r.target.padEnd(22)} ${fmt(r.bytes).padStart(9)}${d}  ${r.at.slice(0, 16)}  top: ${r.top.slice(0, 3).map((t) => `${t.name} ${fmt(t.bytes)}`).join(', ')}`);
  }
}

try {
  const [cmd = 'report', a, b] = process.argv.slice(2);
  if (cmd === 'web' && a) record(`web/${a}`, 'web', resolve(ROOT, 'dist', a));
  else if (cmd === 'app' && a && b) record(a, 'app', resolve(b));
  else if (cmd === 'all') { const d = resolve(ROOT, 'dist'); for (const f of existsSync(d) ? readdirSync(d) : []) if (existsSync(resolve(d, f, 'index.html'))) record(`web/${f}`, 'web', resolve(d, f)); }
  else report(process.argv.includes('--json'));
} catch (e) { console.log(`sizes: not recorded (${String(e)})`); }
