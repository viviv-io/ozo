// Start voice queue (dev build only): the Command center's way into a voice session. It opens a Claude Code session in
// the project with the voice-queue skill's first prompt, and counts what's left in the voice queue's log.
//
// How it launches, in order (checked on this Mac, 7 Dec 2026):
//   1. The Claude desktop app's own link, claude://code/new?folder=<project>&q=/voice-queue. The app opens a new Claude
//      Code session draft in that folder with the prompt typed in; the owner presses Send, then the mic for the call.
//      (The app asks "Trust this workspace?" the first time a link opens a folder.)
//   2. If no app answers that link: a new Terminal window running Tools/voice-queue.command (claude "/voice-queue").
// The owner pressed the button, so the window it opens may take focus.
//
// The log is the voice-queue Parcel's queue.csv (when,session,idea,words,status,where). Only counts leave here: no idea
// text, nothing personal.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseCsv } from '../timeline/index';

import { PARCEL_SLUG, PROMPT, type Counts, type Launched } from './model';
export * from './model';

export const queuePath = (home = homedir()) => join(home, 'singularity', 'viviv', 'personal', 'parcels', PARCEL_SLUG, 'queue.csv');
/** The project the session opens in: OZO_VOICE_QUEUE_FOLDER (required: there is no default). */
export const projectFolder = (env: Record<string, string | undefined> = process.env) =>
  env.OZO_VOICE_QUEUE_FOLDER || '';

/** Counts the rows by status. A header row is skipped; the status column is found by name. */
export function countRows(text: string): Counts {
  const rows = parseCsv(text);
  const head = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
  const at = head.indexOf('status');
  if (at < 0) return { data: 'missing', total: 0, heard: 0, triage: 0, left: 0 };
  let heard = 0, triage = 0;
  const body = rows.slice(1);
  for (const r of body) {
    const s = (r[at] ?? '').trim().toLowerCase();
    if (s === 'heard') heard++;
    else if (s === 'triage') triage++;
  }
  return { data: 'ok', total: body.length, heard, triage, left: heard + triage };
}

export function readCounts(path = queuePath()): Counts {
  if (!existsSync(path)) return { data: 'missing', total: 0, heard: 0, triage: 0, left: 0 };
  try { return countRows(readFileSync(path, 'utf8')); } catch { return { data: 'missing', total: 0, heard: 0, triage: 0, left: 0 }; }
}

/** The Claude desktop app's link for a new Claude Code session in `folder` with the prompt typed in. */
export function desktopLink(folder: string, prompt = PROMPT) {
  const q = new URLSearchParams({ folder, q: prompt, source: 'starfield' });
  return `claude://code/new?${q.toString().replace(/\+/g, '%20')}`;
}

/** The two ways to launch, as argv lists for /usr/bin/open. */
export function plans(folder: string) {
  return {
    desktop: ['/usr/bin/open', desktopLink(folder)],
    terminal: ['/usr/bin/open', '-a', 'Terminal', join(folder, 'Tools', 'voice-queue.command')],
  } as const;
}

export type Run = (argv: readonly string[]) => Promise<number>;
const spawnRun: Run = async (argv) => {
  const p = Bun.spawn([...argv], { stdout: 'ignore', stderr: 'ignore' });
  return await p.exited;
};

/** Opens the session: the desktop app's link first, then Terminal. `run` is replaced in tests (nothing real starts). */
export async function launch(d: { run?: Run; folder?: string; via?: 'auto' | 'terminal' } = {}): Promise<Launched> {
  const run = d.run ?? spawnRun, folder = d.folder ?? projectFolder();
  const p = plans(folder);
  if (d.via !== 'terminal' && (await run(p.desktop)) === 0) {
    return { started: true, via: 'desktop', message: 'Opened a Claude Code session in the Claude app with /voice-queue typed in. Press Send, then the mic.' };
  }
  if (!existsSync(p.terminal[3]!)) return { started: false, via: null, message: 'Tools/voice-queue.command is missing, and the Claude app did not open the link.' };
  if ((await run(p.terminal)) === 0) return { started: true, via: 'terminal', message: 'Opened Terminal running claude "/voice-queue".' };
  return { started: false, via: null, message: 'Neither the Claude app nor Terminal opened.' };
}
