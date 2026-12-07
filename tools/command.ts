// The command center's two chores, for the open project:
//   bun run command-md       writes the markdown twin (Docs/command-center.md) from the JSON
//   bun run command-verify   runs every item's read-only check from the root folder (/), so each command is proven to
//                            work from anywhere; marks each item verified (date and how) or not, then rewrites the twin.
import { writeFileSync } from 'node:fs';
import { SANDBOX } from '../modules/library';
import { settings } from '../modules/settings';
import { LEVEL_LABEL, load, mdPath, render, shellPath, sheetPath, withRoot } from '../modules/command';

const file = sheetPath(SANDBOX, (settings() as { commandCenter?: string | null }).commandCenter);
const sheet = load(file);
if (!SANDBOX || !sheet) { console.error(`✗ no command center file at ${file}`); process.exit(1); }
const root = shellPath(SANDBOX);
const what = process.argv[2];

if (what === 'verify') {
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  let ok = 0, bad = 0;
  for (const g of sheet.groups) for (const i of g.items) {
    if (!i.check) { delete i.verified; console.log(`· ${i.id}: no check`); continue; }
    const cmd = withRoot(i.check.cmd, root);
    const t0 = Date.now();
    const r = Bun.spawnSync(['/bin/zsh', '-c', cmd], { cwd: '/', stdout: 'pipe', stderr: 'pipe', timeout: 180_000 });
    const s = ((Date.now() - t0) / 1000).toFixed(1);
    if (r.exitCode === 0) { i.verified = `${today}: ${LEVEL_LABEL[i.check.level]}, from any folder`; ok++; console.log(`✓ ${i.id} (${s} s)`); }
    else { delete i.verified; bad++; console.log(`✗ ${i.id} (exit ${r.exitCode}, ${s} s): ${(r.stderr.toString() || r.stdout.toString()).trim().split('\n').slice(-2).join(' | ')}`); }
  }
  writeFileSync(file, JSON.stringify(sheet, null, 2) + '\n');
  console.log(`${bad ? '!' : '✓'} ${ok} checked, ${bad} failed; ${file.replace(SANDBOX + '/', '')} updated`);
}
if (what === 'md' || what === 'verify') {
  writeFileSync(mdPath(file), render(sheet, root));
  console.log(`✓ wrote ${mdPath(file).replace(SANDBOX + '/', '')}`);
} else if (what !== 'verify') { console.error('use: bun tools/command.ts md | verify'); process.exit(2); }
