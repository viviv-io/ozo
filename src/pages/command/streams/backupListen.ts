// Emergency backup listen for Streams / owner monitors.
// Manual switch local ↔ backup; pick a station (fm.ozo presets) or a custom editable URL.
// Stored on this machine only (localStorage). No secrets.

export const BACKUP_URL_KEY = 'ozo.streams.backupListenUrl';
export const BACKUP_STATION_KEY = 'ozo.streams.backupListenStation';
export const BACKUP_MODE_KEY = 'ozo.streams.backupListenMode';
/** @deprecated read via BACKUP_URL_KEY — kept so older Set URL values still load */
export const BACKUP_LISTEN_KEY = BACKUP_URL_KEY;

export const FM_ORIGIN = 'https://fm.ozo.viviv.io';
export const DEFAULT_BACKUP_LISTEN_URL = FM_ORIGIN;
export const DEFAULT_BACKUP_STATION = 'ozo-live';

export type BackupMode = 'local' | 'backup';

export type BackupStationId = 'fm-home' | 'ozo-live' | 'void-token' | 'custom';

export type BackupStation = {
  id: BackupStationId;
  label: string;
  /** null = use the custom/editable URL field */
  path: string | null;
  note: string;
};

/** Curated emergency listen targets (fm.ozo + custom). */
export const BACKUP_STATIONS: readonly BackupStation[] = [
  { id: 'fm-home', label: 'Ozo FM home', path: '/', note: 'Stations grid (PIN-gated)' },
  { id: 'ozo-live', label: 'ozo live', path: '/live/ozo-live', note: 'Simulcast radio HLS' },
  { id: 'void-token', label: 'Studio songs', path: '/live/void-token', note: 'Cleared songs rotation' },
  { id: 'custom', label: 'Custom URL', path: null, note: 'Any http(s) listen page' },
] as const;

export function isBackupStationId(v: string): v is BackupStationId {
  return BACKUP_STATIONS.some((s) => s.id === v);
}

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
  return u.toString();
}

function storageGet(storage: Pick<Storage, 'getItem'> | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function storageSet(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, key: string, value: string | null): void {
  try {
    if (value == null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {
    /* private mode */
  }
}

export function readBackupMode(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): BackupMode {
  return storageGet(storage, BACKUP_MODE_KEY) === 'backup' ? 'backup' : 'local';
}

export function writeBackupMode(
  mode: BackupMode,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): BackupMode {
  storageSet(storage, BACKUP_MODE_KEY, mode === 'backup' ? 'backup' : null);
  return mode;
}

export function readBackupStation(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): BackupStationId {
  const raw = storageGet(storage, BACKUP_STATION_KEY);
  if (raw && isBackupStationId(raw)) return raw;
  return DEFAULT_BACKUP_STATION;
}

export function writeBackupStation(
  id: BackupStationId,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): BackupStationId {
  storageSet(storage, BACKUP_STATION_KEY, id === DEFAULT_BACKUP_STATION ? null : id);
  return id;
}

export function readBackupListenUrl(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): string {
  const raw = storageGet(storage, BACKUP_URL_KEY);
  if (typeof raw === 'string') {
    const ok = normalizeBackupListenUrl(raw);
    if (ok) return ok;
  }
  return DEFAULT_BACKUP_LISTEN_URL;
}

export function writeBackupListenUrl(
  raw: string,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): string {
  const ok = normalizeBackupListenUrl(raw) ?? DEFAULT_BACKUP_LISTEN_URL;
  storageSet(storage, BACKUP_URL_KEY, ok === DEFAULT_BACKUP_LISTEN_URL ? null : ok);
  return ok;
}

/** Resolve the listen URL from station pick + custom field. */
export function resolveBackupListenUrl(
  stationId: BackupStationId = readBackupStation(),
  customUrl: string = readBackupListenUrl(),
): string {
  const station = BACKUP_STATIONS.find((s) => s.id === stationId) ?? BACKUP_STATIONS.find((s) => s.id === DEFAULT_BACKUP_STATION)!;
  if (station.path != null) {
    try {
      return new URL(station.path, FM_ORIGIN).toString();
    } catch {
      return DEFAULT_BACKUP_LISTEN_URL;
    }
  }
  return normalizeBackupListenUrl(customUrl) ?? DEFAULT_BACKUP_LISTEN_URL;
}

/** Open the current backup target in a dedicated window/tab. */
export function openBackupListen(
  stationId: BackupStationId = readBackupStation(),
  customUrl: string = readBackupListenUrl(),
): string {
  const target = resolveBackupListenUrl(stationId, customUrl);
  if (typeof window !== 'undefined') {
    window.open(target, 'ozo-backup-listen', 'noopener,noreferrer');
  }
  return target;
}
