// Refuses a build or deploy against a maia-ui that isn't a clean commit. maia-ui is linked from its working tree, and
// Vite bundles whatever is on disk without typechecking it, so a half-finished edit there once shipped a blank page.
// A git checkout must have no changes (untracked files included). A plain export (git archive of a commit) has no
// .git, so it must be named with MAIA_UI_HASH=<commit>. Prints and returns the commit the build uses.
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export function maiaUiCommit(root: string, env = process.env): string {
  const link = resolve(root, 'node_modules/maia-ui');
  if (!existsSync(link)) throw new Error('maia-ui is not linked (node_modules/maia-ui)');
  const dir = realpathSync(link);
  const git = (...a: string[]) => Bun.spawnSync(['git', '-C', dir, ...a], { stdout: 'pipe', stderr: 'pipe' });
  const top = git('rev-parse', '--show-toplevel');
  if (top.exitCode !== 0 || realpathSync(top.stdout.toString().trim()) !== dir) {
    const named = env.MAIA_UI_HASH?.trim();
    if (!named || !/^[0-9a-f]{7,40}$/.test(named)) throw new Error('maia-ui is not a git checkout: name the exported commit with MAIA_UI_HASH=<commit>');
    return named;
  }
  const dirty = git('status', '--porcelain').stdout.toString().trim();
  if (dirty) {
    throw new Error(`maia-ui has uncommitted changes, so a build would bundle half-finished code:\n${dirty}\n` +
      'Wait for it to be committed, or build against an export: git -C <maia-ui> archive <commit> | tar -x -C <dir>, ' +
      'point node_modules/maia-ui at <dir> and set MAIA_UI_HASH=<commit>.');
  }
  return git('rev-parse', '--short', 'HEAD').stdout.toString().trim();
}

// `bun maia-guard.ts <root> [stamp]`: checks, prints the commit, and writes it to <stamp> when given (a build that
// a later deploy step reads back).
if (import.meta.main) {
  try {
    const c = maiaUiCommit(process.argv[2] ?? process.cwd());
    if (process.argv[3]) await Bun.write(process.argv[3], `${c}\n`);
    console.log(`✓ maia-ui ${c} (clean)`);
  }
  catch (e) { console.error(`Refusing: ${(e as Error).message}`); process.exit(1); }
}
