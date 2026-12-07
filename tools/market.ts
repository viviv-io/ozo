// Writes modules/market/catalog.gen.json from the code's own descriptors (modules/market/catalog.ts) and checks every
// manifest. `bun run market` (write) or `bun run market --check` (fail if the file is stale or a manifest is invalid).
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCatalog, catalogText } from '../modules/market/catalog';
import { validateCatalog } from '../modules/market/manifest';

const file = join(import.meta.dir, '../modules/market/catalog.gen.json');
const cat = await buildCatalog();
const problems = validateCatalog(cat);
for (const p of problems) console.error(`✗ ${p}`);
const text = catalogText(cat);
const counts = ['engine', 'effect', 'pop', 'node'].map((k) => `${cat.items.filter((m) => m.kind === k).length} ${k}s`).join(', ');
if (process.argv.includes('--check')) {
  let old = ''; try { old = readFileSync(file, 'utf8'); } catch {}
  if (old !== text) { console.error('✗ catalog.gen.json is stale: run bun run market'); process.exit(1); }
  console.log(`✓ catalog up to date: ${counts}`);
} else {
  writeFileSync(file, text);
  console.log(`▸ wrote modules/market/catalog.gen.json: ${counts}, ${(text.length / 1024).toFixed(0)} KB`);
}
if (problems.length) process.exit(1);
