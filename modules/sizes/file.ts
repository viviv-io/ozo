// Where the build-size CSV lives (this machine only; never in the repo): $OZO_SIZES_CSV, else
// ~/.local/share/ozo/build-sizes.csv. Measuring a folder is here too, for the CLI (tools/build-sizes.ts).
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { HEADER, parse, toLine, type SizeRow } from './sizes';

export const sizesCsv = () => process.env.OZO_SIZES_CSV || join(homedir(), '.local/share/ozo/build-sizes.csv');

export function readRows(file = sizesCsv()): SizeRow[] {
  return existsSync(file) ? parse(readFileSync(file, 'utf8')) : [];
}

export function appendRow(r: SizeRow, file = sizesCsv()): void {
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) appendFileSync(file, HEADER + '\n');
  appendFileSync(file, toLine(r) + '\n');
}

/** Every file under a folder (links not followed), with its path relative to the folder. A file measures itself. */
export function walk(root: string): { path: string; bytes: number }[] {
  const st = lstatSync(root);
  if (!st.isDirectory()) return [{ path: root.split('/').pop() ?? root, bytes: st.size }];
  const out: { path: string; bytes: number }[] = [];
  const go = (d: string, rel: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f); const r = rel ? `${rel}/${f}` : f; const s = lstatSync(p);
      if (s.isDirectory()) go(p, r); else if (s.isFile()) out.push({ path: r, bytes: s.size });
    }
  };
  go(root, '');
  return out;
}
