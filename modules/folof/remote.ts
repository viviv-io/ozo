// folof's control channel, the page half. A player that follows the channel takes every line sent to
// POST /api/folof/command (from a chat session, the starfield dashboard, the shell on another tab) and runs it: through
// its director when the preset has one (the shell window shows it as remote@folof), and otherwise the lines a player
// can do without one (preset, strength, help). A preset change melds: the old picture dissolves into the new one over
// a few seconds, so a stream never cuts. See control.ts for the server half.
import { parseCommand } from './commands';
import type { HostAsk } from './director';
import type { FolofPlayer } from './player';

export interface ControlLine { id: number; at: number; line: string; from: string }

/** How long a preset change takes to dissolve, in seconds. */
export const MELD_SECONDS = 2.5;

/** Run one line on a player: through its director if it has one, otherwise only what needs no director. */
export function runLine(player: FolofPlayer, line: string, ask: (a: HostAsk) => void, from: 'you' | 'remote' = 'remote'): void {
  const d = player.director;
  if (d) { d.run(line, from); return; }
  const p = parseCommand(line, new Set());
  if (p.preset || p.strength !== undefined || p.drift) ask({ preset: p.preset, strength: p.strength, drift: p.drift });
}

/** Follow the server's channel: every line it sends goes to `run`. Returns a stop function. Reconnects on its own
 *  (EventSource does), and skips a line it has already run. */
export function followControl(run: (line: string, from: string) => void, base = ''): () => void {
  if (typeof EventSource === 'undefined') return () => {};
  const es = new EventSource(`${base}/api/folof/stream`);
  let lastId = 0;
  es.onmessage = (e) => {
    try { const l = JSON.parse(e.data) as ControlLine; if (l.id > lastId) { lastId = l.id; run(l.line, l.from); } } catch { /* not a line */ }
  };
  return () => es.close();
}

/** Send a line to every following player (what the starfield dashboard and the page's shell do). */
export async function sendControl(line: string, from = 'shell', base = ''): Promise<{ ok: boolean; listening?: number; error?: string }> {
  try {
    const r = await fetch(`${base}/api/folof/command`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ line, from }) });
    const j = (await r.json()) as { ok?: boolean; listening?: number; error?: string };
    return { ok: !!j.ok, listening: j.listening, error: j.error };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}
