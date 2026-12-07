// Secrets from the macOS Keychain, read at the moment they are needed and kept only in memory. The station never
// asks for a secret, never writes one to a file, and never returns one over HTTP. the owner adds them himself:
//   security add-generic-password -a "$USER" -s ozo-youtube-stream-key -w
//   security add-generic-password -a "$USER" -s ozo-twitch-stream-key -w   (Twitch)
//   security add-generic-password -a "$USER" -s ozo-kick-stream-key -w     (Kick; its Stream URL goes in the stream's url)
//   security add-generic-password -a "$USER" -s ozo-station-token -w        (remote Stop, optional)
//   security add-generic-password -a "$USER" -s ozo-r2-credentials -w       (radio upload: JSON {accountId, accessKeyId, secretAccessKey})
export const SERVICES = { youtube: 'ozo-youtube-stream-key', twitch: 'ozo-twitch-stream-key', kick: 'ozo-kick-stream-key', token: 'ozo-station-token', r2: 'ozo-r2-credentials' } as const;
export const addCommand = (service: string) => `security add-generic-password -a "$USER" -s ${service} -w`;

import { keychainNames } from '../legacy/names';

export type Runner = (argv: string[]) => { code: number; out: string };
const run: Runner = (argv) => {
  const r = Bun.spawnSync(argv, { stdout: 'pipe', stderr: 'ignore' });
  return { code: r.exitCode ?? 1, out: r.stdout.toString() };
};

/** The secret, or null when there is none (or not on a Mac). The value is never logged. */
export function readSecret(service: string, runner: Runner = run): string | null {
  if (process.platform !== 'darwin' && runner === run) return null;
  try {
    for (const name of keychainNames(service)) { // ozo-x, then the old name until the owner has moved it
      const r = runner(['security', 'find-generic-password', '-s', name, '-w']);
      const v = r.out.replace(/\r?\n$/, '');
      if (r.code === 0 && v) return v;
    }
    return null;
  } catch { return null; }
}
/** Whether it is there, without keeping the value. */
export const hasSecret = (service: string, runner: Runner = run) => readSecret(service, runner) !== null;
