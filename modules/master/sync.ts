// Copies balab to every site that plays a demo, after rewriting balab.sums. `--check` only compares (exit 1 on a
// difference). The sites are viviv-io repos; commit there with the Umbra gate.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const HERE = import.meta.dir;
const FILES = ['balab.ts', 'balab.worklet.js', 'balab.worklet.d.ts', 'balab.test.ts', 'README.md'];
const TARGETS = ['singularity/viviv/open-source/site/src/audio/balab', 'singularity/viviv/open-source/viviv-site/src/audio/balab'].map((p) => join(homedir(), p));
const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
const version = /BALAB_VERSION = '([^']+)'/.exec(readFileSync(join(HERE, 'balab.worklet.js'), 'utf8'))![1];
const sums = `# ${version}: edit the original in ozo (modules/master) and run its sync; never edit a copy\n` + FILES.map((f) => `${sha(join(HERE, f))}  ${f}`).join('\n') + '\n';
const check = process.argv.includes('--check');
let bad = 0;
if (!check) writeFileSync(join(HERE, 'balab.sums'), sums);
else if (readFileSync(join(HERE, 'balab.sums'), 'utf8') !== sums) { console.error('✗ balab.sums is stale here: run sync'); bad++; }
for (const t of TARGETS) {
  if (!check) { mkdirSync(t, { recursive: true }); for (const f of [...FILES, 'balab.sums']) copyFileSync(join(HERE, f), join(t, f)); console.log(`→ ${t}`); continue; }
  for (const f of [...FILES, 'balab.sums']) {
    const p = join(t, f);
    if (!existsSync(p) || sha(p) !== sha(join(HERE, f))) { console.error(`✗ ${p} differs`); bad++; }
  }
}
console.log(bad ? `✗ ${bad} difference(s)` : `✓ balab ${version}: ${check ? 'every copy matches' : 'synced'}`);
process.exit(bad ? 1 : 0);
