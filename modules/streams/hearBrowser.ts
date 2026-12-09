// Streams Hear it here: the speaker path is the virtual stream's headless Chromium (Brave/Chrome), not a cockpit tab.
// On = unmuted + ?monitor=1 (program bus → this Mac). Off = kill that browser tree and respawn muted + monitor=0.
// Quitting every windowed browser leaves Hear on until this runs — that is intended.
import { spawn, spawnSync } from 'node:child_process';

export const MUTE_FLAGS = ['--mute-audio', '--disable-audio-output'] as const;

export type StreamBrowser = { pid: number; url: string; bin: string; profile: string };

/** Parse `ps -ax` lines for the stream's headless browser (main process with virtual= + ingest=). */
export function findStreamBrowser(id: string, psOut: string): StreamBrowser | null {
  const needle = `virtual=${id}`;
  for (const line of psOut.split('\n')) {
    if (!line.includes(needle) || !line.includes('ingest=')) continue;
    if (!/Brave Browser|Google Chrome|Chromium|Microsoft Edge/.test(line)) continue;
    // Helpers also carry user-data-dir; only the main binary line has the broadcast URL.
    if (!line.includes('#/broadcast')) continue;
    const pid = Number(line.trim().split(/\s+/)[0]);
    const url = line.match(/https?:\/\/\S+#\/broadcast\?\S+/)?.[0];
    const profile = line.match(/--user-data-dir=(\S+)/)?.[1];
    const bin = line.includes('Brave Browser')
      ? '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
      : line.includes('Google Chrome')
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        : line.includes('Microsoft Edge')
          ? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
          : line.includes('Chromium')
            ? '/Applications/Chromium.app/Contents/MacOS/Chromium'
            : null;
    if (!pid || !url || !profile || !bin) continue;
    return { pid, url, bin, profile };
  }
  return null;
}

/** Every pid still holding this throwaway profile (main + helpers) — Hear off must silence all of them. */
export function pidsForProfile(profile: string, psOut: string): number[] {
  const needle = `--user-data-dir=${profile}`;
  const out: number[] = [];
  for (const line of psOut.split('\n')) {
    if (!line.includes(needle)) continue;
    if (!/Brave Browser|Google Chrome|Chromium|Microsoft Edge/.test(line)) continue;
    const pid = Number(line.trim().split(/\s+/)[0]);
    if (pid) out.push(pid);
  }
  return out;
}

/** Tip monitor= on the broadcast hash; serve from Vite so engine HMR applies. */
export function hearUrl(raw: string, on: boolean, vitePort = Number(process.env.OZO_VITE_PORT ?? 5847)): string {
  const hash = raw.includes('#') ? raw.slice(raw.indexOf('#') + 1) : raw;
  const [path, qs = ''] = hash.split('?');
  const q = new URLSearchParams(qs);
  q.set('monitor', on ? '1' : '0');
  return `http://127.0.0.1:${vitePort}/#${path}?${q}`;
}

const psAx = (): string => spawnSync('/bin/ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout ?? '';

/** SIGTERM then SIGKILL every process on the profile; wait until gone (or timeout). */
export async function killProfileBrowsers(profile: string, waitMs = 2500): Promise<void> {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const pids = pidsForProfile(profile, psAx());
    if (!pids.length) return;
    for (const pid of pids) {
      try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
    }
    await new Promise((r) => setTimeout(r, 200));
    const left = pidsForProfile(profile, psAx());
    for (const pid of left) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** Relaunch the stream browser muted (off) or unmuted with program-bus monitor (on). */
export async function relaunchHear(id: string, on: boolean): Promise<{ ok: true; say: string; monitor: boolean } | { ok: false; error: string }> {
  if (!/^[a-z0-9-]{1,24}$/.test(id)) return { ok: false, error: 'bad stream id' };
  const found = findStreamBrowser(id, psAx());
  if (!found) return { ok: false, error: `${id}'s stream browser is not running` };
  const url = hearUrl(found.url, on);
  await killProfileBrowsers(found.profile);
  const audioFlags = on ? [] : [...MUTE_FLAGS];
  const args = [
    '--headless=new', `--user-data-dir=${found.profile}`, '--window-size=1920,1080', '--force-device-scale-factor=1',
    '--autoplay-policy=no-user-gesture-required', ...audioFlags,
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-component-update',
    '--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist',
    '--disable-background-networking', '--disable-domain-reliability', '--no-pings',
    '--proxy-server=127.0.0.1:9', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1, EXCLUDE localhost',
    url,
  ];
  spawn(found.bin, args, { detached: true, stdio: 'ignore' }).unref();
  return {
    ok: true,
    monitor: on,
    say: on
      ? `${id}: Hear it here on — headless stream browser unmuted (program bus; quitting cockpit tabs leaves this playing)`
      : `${id}: Hear it here off — headless stream browser muted again (--mute-audio)`,
  };
}
