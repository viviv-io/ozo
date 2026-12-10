import { describe, expect, test } from 'bun:test';
import {
  BACKUP_LISTEN_KEY,
  DEFAULT_BACKUP_LISTEN_URL,
  normalizeBackupListenUrl,
  readBackupListenUrl,
  writeBackupListenUrl,
} from './backupListen';

describe('normalizeBackupListenUrl', () => {
  test('keeps https FM default shape', () => {
    expect(normalizeBackupListenUrl('https://fm.ozo.viviv.io')).toBe('https://fm.ozo.viviv.io/');
    expect(normalizeBackupListenUrl('  https://fm.ozo.viviv.io/live/ozo-live  ')).toBe('https://fm.ozo.viviv.io/live/ozo-live');
  });
  test('rejects non-http schemes and empty', () => {
    expect(normalizeBackupListenUrl('')).toBeNull();
    expect(normalizeBackupListenUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeBackupListenUrl('data:text/html,hi')).toBeNull();
    expect(normalizeBackupListenUrl('not a url')).toBeNull();
  });
});

describe('read/writeBackupListenUrl', () => {
  test('defaults when missing or bad', () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    };
    expect(readBackupListenUrl(storage)).toBe(DEFAULT_BACKUP_LISTEN_URL);
    writeBackupListenUrl('javascript:x', storage);
    expect(readBackupListenUrl(storage)).toBe(DEFAULT_BACKUP_LISTEN_URL);
    expect(mem.has(BACKUP_LISTEN_KEY)).toBe(false);
  });
  test('persists a custom https URL', () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    };
    expect(writeBackupListenUrl('https://radio.example/live', storage)).toBe('https://radio.example/live');
    expect(mem.get(BACKUP_LISTEN_KEY)).toBe('https://radio.example/live');
    expect(readBackupListenUrl(storage)).toBe('https://radio.example/live');
  });
});
