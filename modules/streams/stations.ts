// Stream from: which station Mac the Streams page drives. Each station runs ozo's server in station mode and the stream
// manager (tools/station-standby.sh); the page talks to one of them at a time. The list comes from
// ~/.config/ozo/stream-stations.json, never from code (no host names here):
//   { "default": "home",
//     "stations": [
//       { "id": "home",  "name": "Home",  "ssh": "<ssh host>", "server": 47137, "manager": 5849, "tunnel": { "server": 47169, "manager": 5869 } },
//       { "id": "spare", "name": "Spare", "server": 47157, "manager": 5859 } ] }
// A station with "ssh" is another Mac: its server and manager answer on its own loopback only, so this server keeps one
// ssh tunnel to it (ports in "tunnel", loopback here too). A station without "ssh" is this Mac.
// Without the file nothing changes: the page drives this Mac's manager on 5849 and this server's own Broadcast routes.
// Which one is picked is kept in ~/.config/ozo/stream-from.json. One machine is live per stream key at a time: Go live
// refuses while another station has a stream live, and switching away from a live station stops its streams first
// (only when the request says the owner saw that). Pure parts are tested.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { configFile } from '../legacy/names';

export interface Station { id: string; name: string; ssh: string | null; server: number; manager: number; tunnel: { server: number; manager: number } | null }
export interface Stations { stations: Station[]; default: string }

const ID = /^[a-z0-9-]{1,24}$/;
const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const port = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1024 && v <= 65535 ? v : null);

/** The file's text as a station list, or why not. Pure (tested). */
export function parseStations(raw: unknown): { list: Stations | null; why: string | null } {
  const r = raw as { default?: unknown; stations?: unknown } | null;
  if (!r || !Array.isArray(r.stations) || !r.stations.length) return { list: null, why: 'no stations listed' };
  const out: Station[] = [], used = new Set<number>();
  for (const s of r.stations as Record<string, unknown>[]) {
    const id = typeof s?.id === 'string' && ID.test(s.id) ? s.id : null;
    if (!id) return { list: null, why: 'each station needs an id (a-z, 0-9, -)' };
    if (out.some((x) => x.id === id)) return { list: null, why: `${id} is listed twice` };
    const ssh = s.ssh == null ? null : typeof s.ssh === 'string' && HOST.test(s.ssh) ? s.ssh : undefined;
    if (ssh === undefined) return { list: null, why: `${id}: ssh must be an ssh host name` };
    const server = port(s.server), manager = port(s.manager);
    if (!server || !manager) return { list: null, why: `${id}: server and manager must be ports` };
    const t = s.tunnel as Record<string, unknown> | undefined;
    const tunnel = t ? { server: port(t.server), manager: port(t.manager) } : null;
    if (ssh && (!tunnel?.server || !tunnel.manager)) return { list: null, why: `${id}: a station on another Mac needs tunnel ports (server, manager)` };
    const here = ssh ? [tunnel!.server!, tunnel!.manager!] : [server, manager];
    if (here.some((p) => used.has(p))) return { list: null, why: `${id}: a port is used twice on this Mac` };
    here.forEach((p) => used.add(p));
    out.push({ id, name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 32) : id, ssh, server, manager, tunnel: ssh ? { server: tunnel!.server!, manager: tunnel!.manager! } : null });
  }
  const def = typeof r.default === 'string' && out.some((s) => s.id === r.default) ? r.default : out[0].id;
  return { list: { stations: out, default: def }, why: null };
}

/** Where this server reaches a station's server and manager (both loopback). */
export const reach = (s: Station) => ({ server: `http://127.0.0.1:${s.tunnel?.server ?? s.server}`, manager: `http://127.0.0.1:${s.tunnel?.manager ?? s.manager}` });

/** The picked station: the saved pick when it is still listed, else the default. Pure (tested). */
export const picked = (list: Stations, saved: string | null): Station => list.stations.find((s) => s.id === saved) ?? list.stations.find((s) => s.id === list.default)!;

/** The streams a manager answer says are live (sending to a platform). Pure (tested). */
export function liveIds(rows: unknown): string[] {
  const r = (rows as { rows?: { spec?: { id?: unknown }; status?: { mode?: unknown; state?: unknown } | null }[] } | null)?.rows ?? [];
  return r.filter((x) => x.status?.mode === 'live' && typeof x.status.state === 'string' && !/^(idle|stopped|failed|error|off)/.test(x.status.state)).map((x) => String(x.spec?.id ?? '?'));
}

/** Whether Go live may go ahead on `to`, given what every other station reports. Unknown counts as possibly live. Pure (tested). */
export function liveElsewhere(to: string, others: { id: string; name: string; live: string[] | null }[]): string | null {
  for (const o of others) {
    if (o.id === to) continue;
    if (o.live === null) return `can't reach ${o.name} to check it isn't live: one station is live per stream key, so not going live`;
    if (o.live.length) return `${o.name} is live (${o.live.join(', ')}): switch Stream from to ${o.name}, or stop it there first`;
  }
  return null;
}

/** What a switch must do first. Pure (tested): refuse, stop these streams on the old station, or go straight ahead. */
export function switchPlan(from: Station, to: Station, fromLive: string[] | null, stopLive: boolean): { why: string | null; stop: string[] } {
  if (from.id === to.id) return { why: `already streaming from ${to.name}`, stop: [] };
  if (fromLive === null) return { why: `can't reach ${from.name} to check its streams: try again, or stop them there first`, stop: [] };
  if (fromLive.length && !stopLive) return { why: `${from.name} is live (${fromLive.join(', ')}). Confirm that switching stops it.`, stop: [] };
  return { why: null, stop: fromLive };
}

// ---------- the files ----------
export const stationsFile = () => process.env.OZO_STREAM_STATIONS ?? configFile('stream-stations.json');
const fromFile = () => configFile('stream-from.json');

export function readStations(file = stationsFile()): { list: Stations | null; why: string | null } {
  if (!existsSync(file)) return { list: null, why: null };
  try { return parseStations(JSON.parse(readFileSync(file, 'utf8'))); } catch { return { list: null, why: 'stream-stations.json is not JSON' }; }
}
export function readFrom(file = fromFile()): string | null {
  try { const v = JSON.parse(readFileSync(file, 'utf8')).from; return typeof v === 'string' && ID.test(v) ? v : null; } catch { return null; }
}
export function writeFrom(id: string, file = fromFile()): void { writeFileSync(file, `${JSON.stringify({ from: id, at: new Date().toISOString() }, null, 1)}\n`); }

// ---------- the ssh tunnel to a station on another Mac ----------
// One `ssh -N -L` per station, loopback on both ends. It outlives a dev-server restart (the next server finds the ports
// answering and leaves it be); a dead one is started again on the next request, at most once every 10 s.
const tried = new Map<string, number>();
async function answers(url: string): Promise<boolean> {
  try { await fetch(url, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}
export async function ensureTunnel(s: Station): Promise<boolean> {
  if (!s.ssh || !s.tunnel) return true;
  const r = reach(s);
  if (await answers(`${r.manager}/streams`)) return true;
  if (Date.now() - (tried.get(s.id) ?? 0) < 10_000) return false;
  tried.set(s.id, Date.now());
  Bun.spawn(['ssh', '-N', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-L', `127.0.0.1:${s.tunnel.manager}:127.0.0.1:${s.manager}`, '-L', `127.0.0.1:${s.tunnel.server}:127.0.0.1:${s.server}`, '--', s.ssh], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).unref();
  for (let i = 0; i < 20; i++) { await Bun.sleep(250); if (await answers(`${r.manager}/streams`)) return true; }
  return false;
}

/** A station's live streams, or null when it doesn't answer. */
export async function stationLive(s: Station): Promise<string[] | null> {
  // a manager on this Mac that doesn't answer runs no streams; another Mac that doesn't answer might still be live
  if (!(await ensureTunnel(s))) return null;
  try { const r = await fetch(`${reach(s).manager}/streams`, { signal: AbortSignal.timeout(5000) }); return r.ok ? liveIds(await r.json()) : null; } catch { return s.ssh ? null : []; }
}
