// folof's control channel, the page half. A player that follows the channel takes every line sent to
// POST /api/folof/command (from a chat session, the starfield dashboard, the shell on another tab) and runs it: through
// its director when the preset has one (the shell window shows it as remote@folof), and otherwise the lines a player
// can do without one (preset, strength, help). A preset change melds: the old picture dissolves into the new one over
// a few seconds, so a stream never cuts. See control.ts for the server half.
import { parseCommand } from './commands';
import { comfortState } from 'maia-ui';
import type { HostAsk } from './director';
import { DEFAULT_DRIFT, Drift, runDrift, type DriftPatch } from './drift';
import { onFolofEvent } from './events';
import type { Graph } from './graph';
import type { FolofPlayer } from './player';
import { directorFor, presetGraph } from './presets';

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

export interface SteerOptions {
  /** The preset the player starts on (the drift moves on from it). */
  preset: string;
  /** Follow the server's channel (default true). Off: only the director's own lines steer. */
  follow?: boolean;
  /** Where the server is (default this page's origin). */
  base?: string;
  /** A drift to start with (driftFromQuery); off without one, until a `drift` line turns it on. */
  drift?: DriftPatch | null;
  /** Called once a preset change has started melding (a line, the host, or the drift). */
  onPreset?: (id: string) => void;
  /** Called for every line the channel sends, after it ran. */
  onLine?: (line: string, from: string) => void;
}

export interface Steering {
  /** A host's own ask: strength at once, a preset by a meld, a drift patch. */
  ask: (a: HostAsk) => void;
  drift: Drift;
  /** The preset on screen now. */
  current: () => string;
  stop: () => void;
}

/** What a host does with a player's asks: strength at once; a preset by a meld into `graphFor(id)` (null: not a preset
 *  this host can show, ignored), keeping a running shell's director (and its history) when the new preset has one; a
 *  drift patch to the drift, which moves between looks on its own (melds of its own length) and wanders the field's
 *  params, held under Reduce Motion. Follows the channel unless told not to. Shared by the overlay page and the
 *  broadcast station. */
export function steerPlayer(p: FolofPlayer, graphFor: (id: string) => Graph | null, o: SteerOptions): Steering {
  let current = o.preset;
  const drift = new Drift(DEFAULT_DRIFT);
  if (o.drift) drift.update(o.drift);
  const go = (id: string, meld: number) => {
    const g = graphFor(id); if (!g) return;
    current = id;
    p.setGraph(g, meld);
    const keep = p.director, next = directorFor(id);
    p.setDirector(next && keep ? keep : next);
    if (p.director) p.director.onAsk = ask;
    o.onPreset?.(id);
  };
  const ask = (a: HostAsk) => {
    if (a.strength !== undefined) p.strength = Math.min(1, Math.max(0, a.strength));
    if (a.preset) go(a.preset, MELD_SECONDS);
    if (a.drift) drift.update(a.drift);
  };
  if (p.director) p.director.onAsk = ask;
  const stopFollow = o.follow === false ? () => {} : followControl((line, from) => { runLine(p, line, ask); o.onLine?.(line, from); }, o.base);
  const stopDrift = runDrift({
    drift,
    current: () => current,
    go,
    field: () => {
      const f = p.runner.getGraph()?.nodes.find((n) => n.kind === 'voxel');
      const base = presetGraph(current)?.nodes.find((n) => n.kind === 'voxel')?.params;
      return f && base ? { id: f.id, base } : null;
    },
    morph: (snap, sec) => p.runner.morphTo(snap, sec, p.time),
    reduce: () => comfortState().reduceMotion,
    now: () => performance.now() / 1000,
  }, (onSection) => onFolofEvent((e) => { if (e.type === 'section') onSection(); }));
  return { ask, drift, current: () => current, stop: () => { stopFollow(); stopDrift(); } };
}
