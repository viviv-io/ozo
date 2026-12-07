// The "Web stuff" rail (dev build only): the docked tabs the starfield Mac app's floating browser keeps, in one JSON
// file both sides read and write, ~/.config/ozo/web-rail.json (OZO_WEB_RAIL overrides it). Docking in one shows in the
// other. The same rules as starfield's RailLogic.swift: fold groups (Sites, Cloudflare, Docs, Other, then any other a
// link names), docking a page twice updates it, moves stay inside a group unless a drag says otherwise. Only http and
// https links are kept. Nothing here talks to the network.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { dock, empty, move, parse, reorderGroup, rename, step, toggleFold, undock, type Change, type RailStore } from './model';

export * from './model';
export const railPath = (home = homedir()) => process.env.OZO_WEB_RAIL || join(home, '.config', 'ozo', 'web-rail.json');

// ---- the file ----

export function read(path = railPath()): RailStore {
  try { return parse(readFileSync(path, 'utf8')) ?? empty(); } catch { return empty(); }
}
/** Written whole, through a temp file and a rename, so the Mac app never reads half a file. */
export function write(s: RailStore, path = railPath()) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ folded: s.folded, items: s.items, version: 1 }, null, 2) + '\n');
  renameSync(tmp, path);
}

/** One change, read from the file as it is now (the Mac app may have docked something a moment ago), then saved. */
export function apply(c: Change, path = railPath()): RailStore {
  const s = read(path);
  let next: RailStore;
  switch (c.op) {
    case 'dock': next = dock(s, String(c.url), c.title ?? '', c.group); break;
    case 'undock': next = undock(s, c.id); break;
    case 'rename': next = rename(s, c.id, c.title); break;
    case 'step': next = step(s, c.id, Math.sign(Number(c.by)) || 0); break;
    case 'move': next = move(s, c.id, c.before ?? null, c.group); break;
    case 'reorder': next = reorderGroup(s, c.group, Array.isArray(c.ids) ? c.ids.map(String) : []); break;
    case 'fold': next = toggleFold(s, String(c.group)); break;
    default: throw new Error('unknown change');
  }
  write(next, path);
  return next;
}
