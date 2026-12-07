// Writes every engine icon as an SVG file into ./svg (for docs, the site, favicons and anything outside the app):
// <name>-<A|B|C|D>.svg (full), <name>-<A|B|C|D>-sm.svg (16 px cut) and <name>-mono.svg. The app itself draws the
// same strings at runtime (EngineIcon), so these files are a convenience, kept in step by a test.
//   bun src/brand/engine-icons/build.ts
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENGINES, TREATMENTS, engineSvg } from './render';

export const OUT = join(import.meta.dir, 'svg');

/** Every file the build writes, by name. */
export function allFiles(): Map<string, string> {
  const files = new Map<string, string>();
  for (const e of ENGINES) {
    for (const t of TREATMENTS) {
      files.set(`${e.name}-${t.id}.svg`, engineSvg(e, t.id, 'full'));
      files.set(`${e.name}-${t.id}-sm.svg`, engineSvg(e, t.id, 'sm'));
    }
    files.set(`${e.name}-mono.svg`, engineSvg(e, 'C', 'mono'));
  }
  return files;
}

if (import.meta.main) {
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (f.endsWith('.svg')) rmSync(join(OUT, f));
  const files = allFiles();
  for (const [name, svg] of files) writeFileSync(join(OUT, name), svg);
  console.log(`engine-icons: wrote ${files.size} SVGs for ${ENGINES.length} engines × ${TREATMENTS.length} treatments to src/brand/engine-icons/svg`);
}
