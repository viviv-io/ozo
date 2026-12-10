// Emergency backup listen URL for Streams / owner monitors.
// Opens a configured HTTPS page (default Ozo FM) when local Hear/monitor is unavailable.
// Stored on this machine only (localStorage). No secrets.

export const BACKUP_LISTEN_KEY = 'ozo.streams.backupListenUrl';
export const DEFAULT_BACKUP_LISTEN_URL = 'https://fm.ozo.viviv.io';

/** Accept only http(s) absolute URLs with a host; reject javascript:, data:, etc. */
export function normalizeBackupListenUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!u.hostname) return null;
  // Drop hash/search noise from accidental pastes of long player URLs? Keep them — FM may use hash routes.
  return u.toString();
}

export function readBackupListenUrl(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): string {
  try {
    const raw = storage?.getItem(BACKUP_LISTEN_KEY);
    if (typeof raw === 'string') {
      const ok = normalizeBackupListenUrl(raw);
      if (ok) return ok;
    }
  } catch {
    /* private mode / unavailable */
  }
  return DEFAULT_BACKUP_LISTEN_URL;
}

export function writeBackupListenUrl(
  raw: string,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): string {
  const ok = normalizeBackupListenUrl(raw) ?? DEFAULT_BACKUP_LISTEN_URL;
  try {
    if (ok === DEFAULT_BACKUP_LISTEN_URL) storage?.removeItem(BACKUP_LISTEN_KEY);
    else storage?.setItem(BACKUP_LISTEN_KEY, ok);
  } catch {
    /* private mode */
  }
  return ok;
}

/** Open the backup listen URL in a dedicated window/tab. */
export function openBackupListen(url = readBackupListenUrl()): void {
  const target = normalizeBackupListenUrl(url) ?? DEFAULT_BACKUP_LISTEN_URL;
  window.open(target, 'ozo-backup-listen', 'noopener,noreferrer');
}
