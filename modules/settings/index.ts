// Settings: where everything outside the app lives on this machine. Nothing machine-specific is written in code;
// it comes from a settings file outside the app folder (~/.config/ozo/settings.json, or OZO_SETTINGS), filled by first-run setup.

import { configFile } from '../legacy/names';
import { AI } from '../mode';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';

export interface Root { id: string; label: string; path: string }
export interface Settings {
  /** The project ozo opens: a folder with the Staging/ layout (stage.py, catalog.csv). Null until set up. */
  project: string | null;
  /** Python 3.10+ with numpy, for the project's own tools. */
  python: string;
  /** Ollama, for local models. Optional: without it the agent panel says so. */
  ollama: string;
  /** Folders you point ozo at: browsed and listened to, read-only. */
  roots: Root[];
  /** Mount points whose free space Tidy reports. */
  disks: string[];
  /** Folders holding Live projects, for Tidy's unused-projects report. */
  liveProjects: string[];
  /** Optional: a project plugin file (default <project>/Staging/ozo/plugin.ts). */
  plugin?: string | null;
  /** Folders of agent skills whose descriptions the Tools page shows (SKILL.md inside each). */
  skillDirs: string[];
  /** Where Keep puts captures from the look-back buffers (the app's built flavours). Listed as the Captures folder. */
  captures?: string;
}

/** The captures folder: settings, else ~/Music/ozo Captures. */
export const capturesDir = (s: Settings = settings()): string => s.captures ?? join(homedir(), 'Music', 'ozo Captures');

export const APP = resolve(import.meta.dir, '../..');
const FILE = () => process.env.OZO_SETTINGS ?? configFile('settings.json');

function guessProject(): string | null {
  if (process.env.OZO_PROJECT) return resolve(process.env.OZO_PROJECT);
  // ozo inside a project's Tools/ folder opens that project; otherwise no project until OZO_PROJECT or settings name one.
  const up = resolve(APP, '../..');
  return existsSync(join(up, 'Staging', 'stage.py')) ? up : null;
}
const which = (n: string) => Bun.which(n) ?? null;

export function defaults(): Settings {
  const project = guessProject();
  return {
    project,
    python: which('python3.11') ?? which('python3') ?? 'python3',
    ollama: process.env.OLLAMA_HOST ? `http://${process.env.OLLAMA_HOST.replace(/^https?:\/\//, '')}` : 'http://localhost:11434',
    roots: project ? [{ id: 'project', label: 'Project', path: project }] : [],
    disks: ['/'],
    liveProjects: [],
    skillDirs: project ? [join(project, 'Skills')] : [],
  };
}

let cache: Settings | null = null;
export function settings(): Settings {
  if (cache) return cache;
  const d = defaults();
  let saved: Partial<Settings> = {};
  try { saved = JSON.parse(readFileSync(FILE(), 'utf8')); } catch { /* first run */ }
  cache = { ...d, ...saved };
  // Captures kept from the look-back buffers show in the Library as their own folder.
  if (!cache.roots.some((r) => r.id === 'captures')) cache.roots = [...cache.roots, { id: 'captures', label: 'Captures', path: capturesDir(cache) }];
  return cache;
}
export const firstRun = () => !existsSync(FILE()) || !settings().project;

/** Saves what the setup page sends. Paths are kept as given; checks say which exist. */
export function save(next: Partial<Settings>): Settings {
  const s = { ...settings(), ...next };
  mkdirSync(dirname(FILE()), { recursive: true });
  writeFileSync(FILE(), JSON.stringify(s, null, 2) + '\n');
  cache = s;
  return s;
}

/** What setup shows: each location and whether it answers. */
export async function check() {
  const s = settings();
  const py = Bun.spawnSync([s.python, '-c', 'import sys, numpy; print(sys.version.split()[0], numpy.__version__)']);
  let ollama = false;
  if (AI) try { ollama = (await fetch(`${s.ollama}/api/version`, { signal: AbortSignal.timeout(1500) })).ok; } catch { /* off */ }
  return {
    project: s.project && existsSync(join(s.project, 'Staging')) ? 'ok' : 'missing',
    python: py.exitCode === 0 ? `ok ${py.stdout.toString().trim()}` : 'missing (needs Python 3 with numpy)',
    ollama: !AI ? 'off in this build' : ollama ? 'ok' : 'not running (optional)',
    roots: s.roots.map((r) => ({ ...r, ok: existsSync(r.path) })),
    disks: s.disks.map((d) => ({ path: d, ok: existsSync(d) })),
    plugin: existsSync(s.plugin ?? join(s.project ?? '', 'Staging', 'ozo', 'plugin.ts')) ? 'ok' : 'none (optional)',
  };
}
