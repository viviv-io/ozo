import { body, fail, json, type Ctx } from '../../server/http';
import { PYTHON, SANDBOX, resolvePath } from '../library';
import * as jobs from '../runner/jobs';
import { SONGFLOW, hasSongflow, songs } from './index';

let flagCache: string | null | undefined;
/** The flag songflow new uses for seed files: --seed-file(s), --seeds or --from; --seed alone is the random seed unless its help says files. */
function seedFlag(): string | null {
  if (flagCache !== undefined) return flagCache;
  const h = Bun.spawnSync([PYTHON, SONGFLOW(), 'new', '--help']).stdout.toString();
  flagCache = ['--seed-files', '--seed-file', '--seeds', '--from'].find((f) => new RegExp(`${f}\\b`).test(h))
    ?? (/--seed\s+(FILE|PATH|SEED \[SEED|FILES)/i.test(h) || /--seed[^\n]*\n?[^\n]*(file|sound|sample)/i.test(h) ? '--seed' : null);
  return flagCache;
}

/** The verbs songflow offers right now (read from its --help, so new ones like critique and refine appear on their own). */
let verbCache: Set<string> | null = null;
function verbs(): Set<string> {
  if (verbCache) return verbCache;
  const h = Bun.spawnSync([PYTHON, SONGFLOW(), '--help']).stdout.toString();
  const m = /\{([a-z,]+)\}/.exec(h);
  verbCache = new Set(m ? m[1].split(',') : ['new', 'pick', 'build', 'mix', 'remix', 'recompile', 'mesh', 'split', 'export']);
  return verbCache;
}

export async function routes({ req, p, m }: Ctx): Promise<Response | null> {
  if (p === '/api/songs') return json({ songflow: hasSongflow(), verbs: hasSongflow() ? [...verbs()] : [], songs: songs() });
  if (p === '/api/songflow' && m === 'POST') {
    // A songflow run with live steps. Args are passed as given (no shell); songflow refuses what it doesn't know.
    const b = await body(req); const verb = String(b.verb);
    if (!hasSongflow()) return fail('songflow is not installed in this project');
    if (!verbs().has(verb)) return fail(`songflow has no ${verb} yet (it offers ${[...verbs()].join(', ')})`);
    const args = Array.isArray(b.args) ? b.args.map(String) : [];
    // Seed files (sounds you picked as starting points): passed with whatever flag songflow new offers for them.
    const seeds = Array.isArray(b.seeds) ? b.seeds.map(String) : [];
    if (seeds.length) {
      const flag = seedFlag();
      if (!flag) return fail('songflow new does not take seed files yet; the song engine is adding them');
      for (const s of seeds) args.push(flag, resolvePath(s));
    }
    const job = jobs.start(`songflow-${verb}`, `Song flow: ${verb} ${args[0] ?? ''}`.trim(), [PYTHON, SONGFLOW(), '--json', '--project', SANDBOX, verb, ...args], SANDBOX);
    return json(job);
  }
  return null;
}
