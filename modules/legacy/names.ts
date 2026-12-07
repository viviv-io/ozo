// The codename was retired on 6 Dec 2026 ("lets rename it to ozo, and get rid of the internal code name everywhere").
// Until the owner has moved his Keychain entries and settings on every Mac, ozo still reads the old names as a fallback:
//   - environment variables: OZO_* first, then the old AVA_* (adoptLegacyEnv, run once at the top of each entry point);
//   - settings files: ~/.config/ozo/<file>; when only the old ~/.config/ava/<file> exists it is copied (never moved);
//   - Keychain services: ozo-<name> first, then the old ava-<name>. Values are never printed, copied or moved.
// A later slice removes this file once both Macs use the new names.
import { chmodSync, copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const LEGACY = 'ava';
const OLD_ENV = `${LEGACY.toUpperCase()}_`;

/** Copies every old AVA_* variable to its OZO_* name when the new one is not set. Returns the names adopted. */
export function adoptLegacyEnv(env: Record<string, string | undefined> = process.env): string[] {
  const adopted: string[] = [];
  for (const k of Object.keys(env)) {
    if (!k.startsWith(OLD_ENV)) continue;
    const nk = `OZO_${k.slice(OLD_ENV.length)}`;
    if (env[nk] === undefined && env[k] !== undefined) { env[nk] = env[k]; adopted.push(nk); }
  }
  return adopted;
}

/** ozo's settings folder: $XDG_CONFIG_HOME/ozo, else ~/.config/ozo. */
export const configDir = (env: Record<string, string | undefined> = process.env, home = homedir()) => join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'ozo');

/** The path of a settings file in ozo's folder. On first use, when only the old folder has it, the old file is copied
 *  across (same permissions) and the old one is left where it was. */
export function configFile(name: string, env: Record<string, string | undefined> = process.env, home = homedir()): string {
  const file = join(configDir(env, home), name);
  const old = join(env.XDG_CONFIG_HOME ?? join(home, '.config'), LEGACY, name);
  if (!existsSync(file) && existsSync(old)) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      copyFileSync(old, file);
      chmodSync(file, statSync(old).mode & 0o777);
    } catch { /* read-only home: the caller falls back to defaults */ }
  }
  return file;
}

/** The Keychain service names to try, new first: ozo-x, then the old ava-x. Any other name is tried as it is. */
export const keychainNames = (service: string): string[] =>
  service.startsWith('ozo-') ? [service, `${LEGACY}-${service.slice(4)}`] : [service];
