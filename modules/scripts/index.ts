// Scripts (dev build only, #/command/scripts): the project's registry of every script and tool (Tools/scripts.json, or
// settings `scriptsRegistry`; the project's own checker is Tools/scripts_registry.py), served read-only, plus the one way
// to run something from the page: an exact read-only command from the registry.
// Running, in order of the guards:
//   1. Only a script id and a run id come in; any other field (args, argv, cmd, cwd, env) is refused.
//   2. The command is the registry's own argv, re-checked here: access read, effects none, an allowed interpreter, no
//      blanks to fill, no word that changes things, no shell characters. It is started without a shell, with a clean
//      environment (PATH, HOME, LANG only: no tokens or keys inherited), in the script's repo, with a time limit.
//   3. Every output line goes through redact(): home paths become ~, and anything that looks like a key is withheld.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { looksSecret } from '../records';
import type { Access, RunEvent, ScriptView, Scripts } from './types';

export interface RunDef { id: string; label: string; argv: string[]; access: string; effects: string }
interface Entry {
  id: string; name: string; group: string; what: string; usage: { cmd: string; note: string; access: Access }[];
  args: { name: string; what: string }[]; outputs: string; access: Access; needs_you: string[]; repo: string; path: string;
  runs_on: string; model?: string; tools: string[]; run: RunDef[];
}
export interface Registry { python: string; repos: Record<string, { root: string; title: string }>; groups: { id: string; title: string; line: string }[]; scripts: Entry[] }

const HOME = homedir();
export const expand = (p: string) => (p === '~' || p.startsWith('~/') ? join(HOME, p.slice(1)) : p);

export function load(file: string): Registry | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as Registry; } catch { return null; }
}

/* Redaction ------------------------------------------------------------------------------------------------------ */

const homeRe = new RegExp(HOME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
/** One output line made safe to show: home paths shortened, key-like runs withheld. Counts what it withheld. */
export function redact(line: string, count?: { n: number }): string {
  let out = line.replace(homeRe, '~');
  out = out.replace(/\S{8,}/g, (tok) => {
    // Strip quotes and brackets so a key inside JSON ("token": "...") is still seen.
    const core = tok.replace(/^[("'[{<]+|[)"'\]},:;>.]+$/g, '');
    if (core.length >= 8 && looksSecret('', core)) { if (count) count.n++; return tok.replace(core, '[withheld]'); }
    return tok;
  });
  // Shapes that span words (an auth header, a URL with a password) are caught on the whole line.
  if (/\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{16,}|:\/\/[^\s/:@]+:[^\s/@]+@|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(out)) {
    if (count) count.n++;
    return '[a line was withheld: it looked like a key or a password]';
  }
  return out;
}

/* The allow-list ------------------------------------------------------------------------------------------------- */

export const INTERPRETERS = ['{python}', '{bun}', '{path}', '/bin/sh', '/bin/zsh', '/bin/bash'];
const TOKENS = ['{python}', '{bun}', '{path}'];
/** The same list as Tools/scripts_registry.py: a run command may not hold one of these words. */
const CHANGING = /^(add|approve|reject|take|stage|sweep|build|make|render|write|install|uninstall|remove|delete|restore|push|commit|merge|deploy|publish|start|stop|live|stream|twitch|youtube|key|ban|tag|cut|capture|import|collect|snapshot|refresh|watch|serve|new|pass|shot|export|split|mesh|mix|remix|refine|fix|strip|init|golden|demo|pack|-w|-g|-c|--stage|--force|--apply|--redo)$/i;

/** Why a registry run command may not run from the page, or null when it may. */
export function unsafe(r: RunDef): string | null {
  if (r.access !== 'read' || r.effects !== 'none') return 'only read-only commands with no side effects run from the page';
  if (!Array.isArray(r.argv) || !r.argv.length || !r.argv.every((a) => typeof a === 'string' && a)) return 'the command is not a list of words';
  if (!INTERPRETERS.includes(r.argv[0])) return `it starts with ${r.argv[0]}, which is not an allowed interpreter`;
  let words = r.argv.slice(1);
  if (r.argv[0] === '{bun}' && words[0] === 'run') words = words.slice(1);
  for (const a of words) {
    if (a.includes('{') && !TOKENS.includes(a)) return 'it has a blank to fill; runs take no arguments';
    if (CHANGING.test(a)) return `"${a}" changes things`;
    if (/[;&|`$<>]/.test(a)) return 'it has shell characters';
  }
  return null;
}

/** The exact argv and folder for a run, with the tokens filled in from the registry (never from the request). */
export function resolve(reg: Registry, s: Entry, r: RunDef, bun = process.execPath): { argv: string[]; cwd: string } {
  const cwd = expand(reg.repos[s.repo].root);
  const path = join(cwd, s.path);
  const fill: Record<string, string> = { '{python}': reg.python, '{bun}': bun, '{path}': path };
  return { argv: r.argv.map((a) => fill[a] ?? a), cwd };
}

/** The environment a run gets: nothing inherited but where programs are, the home folder and the language. */
export const cleanEnv = (): Record<string, string> => ({
  PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  HOME, LANG: process.env.LANG || 'en_US.UTF-8', TERM: 'dumb', NO_COLOR: '1', PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1',
});

/** Finds a run the page asked for. The request may name only `script` and `run`. */
export function pick(reg: Registry, body: unknown): { s: Entry; r: RunDef } | { error: string; status: number } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'send {"script": "<id>", "run": "<id>"}', status: 400 };
  const keys = Object.keys(body);
  const extra = keys.filter((k) => k !== 'script' && k !== 'run');
  if (extra.length) return { error: `runs take no arguments: ${extra.map((k) => k.slice(0, 20)).join(', ')} refused`, status: 400 };
  const { script, run } = body as Record<string, unknown>;
  if (typeof script !== 'string' || typeof run !== 'string') return { error: 'script and run must be ids', status: 400 };
  const s = reg.scripts.find((x) => x.id === script);
  const r = s?.run.find((x) => x.id === run);
  if (!s || !r) return { error: 'not in the registry', status: 404 };
  const why = unsafe(r);
  if (why) return { error: `refused: ${why}`, status: 403 };
  if (!reg.repos[s.repo]) return { error: 'the script names an unknown repo', status: 404 };
  return { s, r };
}

/* The view ------------------------------------------------------------------------------------------------------- */

const short = (p: string) => p.replace(homeRe, '~');
const quote = (a: string) => (/^[\w@%+=:,./~-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
const NOT_A_COMMAND = /^(called by|started by|import |from )/i;

export function view(reg: Registry, file: string): Scripts {
  const problems: string[] = [];
  const scripts: ScriptView[] = reg.scripts.map((s) => {
    const repo = reg.repos[s.repo];
    const root = repo ? repo.root : '?';
    const exists = repo ? existsSync(join(expand(root), s.path)) : false;
    if (!exists) problems.push(`${s.id}: ${s.path} is not on disk`);
    const usage = s.usage.map((u) => ({ ...u, copy: NOT_A_COMMAND.test(u.cmd) || u.cmd.startsWith('~') ? u.cmd : `cd ${root} && ${u.cmd}` }));
    const run = s.run.filter((r) => !unsafe(r)).map((r) => {
      const { argv } = resolve(reg, s, r, 'bun');
      return { id: r.id, label: r.label, cmd: short(argv.map(quote).join(' ')) };
    });
    for (const r of s.run) { const why = unsafe(r); if (why) problems.push(`${s.id}: run ${r.id} left out (${why})`); }
    return {
      id: s.id, name: s.name, group: s.group, what: s.what, usage, args: s.args ?? [], outputs: s.outputs ?? '', access: s.access,
      needs_you: s.needs_you ?? [], repo: s.repo, repoTitle: repo?.title ?? s.repo, path: s.path, runs_on: s.runs_on, model: s.model,
      tools: s.tools ?? [], run, exists,
    };
  });
  // The registry is ours, but it is served to a page: one more pass so nothing key-like or a home path gets through.
  const safe = JSON.parse(JSON.stringify({ file: short(file), groups: reg.groups, scripts, problems }), (_k, v) => (typeof v === 'string' ? redact(v) : v));
  return safe as Scripts;
}

export type { RunEvent };
