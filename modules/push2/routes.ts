// Push 2 support's one server route: is Ableton Live running? (GET /api/push2/live -> { liveRunning }). The page
// can't see other programs, and Live holding Push is the one conflict to explain rather than fight. Reads the process
// names only (ps -axco comm), loopback only like every ozo route, cached for two seconds.
import { isAbletonLiveProcess } from '@quasar/push-mapper';
import { json, type Ctx } from '../../server/http';

let cache: { at: number; running: boolean | null } = { at: 0, running: null };

/** Process names on this machine, or null when the list can't be read. Exported for tests. */
export function processNames(run: (cmd: string[]) => { exitCode: number; stdout: string } = (cmd) => {
  const r = Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'ignore' });
  return { exitCode: r.exitCode, stdout: r.stdout.toString() };
}): string[] | null {
  const cmd = process.platform === 'win32' ? ['tasklist', '/fo', 'csv', '/nh'] : ['ps', '-axco', 'comm'];
  try {
    const r = run(cmd);
    if (r.exitCode !== 0) return null;
    return r.stdout.split('\n').map((l) => (process.platform === 'win32' ? l.split('","')[0]!.replace(/^"/, '') : l).trim()).filter(Boolean);
  } catch { return null; }
}

export function liveRunning(names: string[] | null): boolean | null {
  return names ? names.some(isAbletonLiveProcess) : null;
}

export async function routes({ p, m }: Ctx): Promise<Response | null> {
  if (p !== '/api/push2/live' || m !== 'GET') return null;
  const now = Date.now();
  if (now - cache.at > 2000) cache = { at: now, running: liveRunning(processNames()) };
  return json({ liveRunning: cache.running });
}
