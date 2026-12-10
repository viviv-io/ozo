import { describe, expect, test } from 'bun:test';
import {
  BACKUP_MODE_KEY,
  BACKUP_STATION_KEY,
  BACKUP_URL_KEY,
  DEFAULT_BACKUP_LISTEN_URL,
  DEFAULT_BACKUP_STATION,
  FM_ORIGIN,
  normalizeBackupListenUrl,
  readBackupListenUrl,
  readBackupMode,
  readBackupStation,
  resolveBackupListenUrl,
  writeBackupListenUrl,
  writeBackupMode,
  writeBackupStation,
} from './backupListen';

function mem() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    raw: m,
  };
}

describe('normalizeBackupListenUrl', () => {
  test('keeps https FM shape', () => {
    expect(normalizeBackupListenUrl('https://fm.ozo.viviv.io')).toBe('https://fm.ozo.viviv.io/');
    expect(normalizeBackupListenUrl('  https://fm.ozo.viviv.io/live/ozo-live  ')).toBe('https://fm.ozo.viviv.io/live/ozo-live');
  });
  test('rejects non-http schemes and empty', () => {
    expect(normalizeBackupListenUrl('')).toBeNull();
    expect(normalizeBackupListenUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeBackupListenUrl('data:text/html,hi')).toBeNull();
  });
});

describe('station + mode + resolve', () => {
  test('defaults', () => {
    const s = mem();
    expect(readBackupMode(s)).toBe('local');
    expect(readBackupStation(s)).toBe(DEFAULT_BACKUP_STATION);
    expect(readBackupListenUrl(s)).toBe(DEFAULT_BACKUP_LISTEN_URL);
  });
  test('persists mode and station', () => {
    const s = mem();
    expect(writeBackupMode('backup', s)).toBe('backup');
    expect(s.raw.get(BACKUP_MODE_KEY)).toBe('backup');
    expect(readBackupMode(s)).toBe('backup');
    writeBackupMode('local', s);
    expect(s.raw.has(BACKUP_MODE_KEY)).toBe(false);
    writeBackupStation('void-token', s);
    expect(s.raw.get(BACKUP_STATION_KEY)).toBe('void-token');
    expect(readBackupStation(s)).toBe('void-token');
  });
  test('resolve uses preset paths; custom uses editable URL', () => {
    expect(resolveBackupListenUrl('fm-home', 'https://ignored.example')).toBe(`${FM_ORIGIN}/`);
    expect(resolveBackupListenUrl('ozo-live')).toBe(`${FM_ORIGIN}/live/ozo-live`);
    expect(resolveBackupListenUrl('void-token')).toBe(`${FM_ORIGIN}/live/void-token`);
    expect(resolveBackupListenUrl('custom', 'https://radio.example/live')).toBe('https://radio.example/live');
    expect(resolveBackupListenUrl('custom', 'javascript:x')).toBe(DEFAULT_BACKUP_LISTEN_URL);
  });
  test('write custom URL', () => {
    const s = mem();
    writeBackupListenUrl('https://radio.example/listen', s);
    expect(s.raw.get(BACKUP_URL_KEY)).toBe('https://radio.example/listen');
    expect(readBackupListenUrl(s)).toBe('https://radio.example/listen');
  });
});
