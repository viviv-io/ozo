import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adoptLegacyEnv, configFile, keychainNames, LEGACY } from './names';
import { legacyDbName, migrateStorage } from './storage';

test('legacy env: old variables fill the new names, never over a set one', () => {
  const env: Record<string, string | undefined> = { AVA_PORT: '1', AVA_SETTINGS: '/x', OZO_SETTINGS: '/y', OTHER: 'z' };
  expect(adoptLegacyEnv(env).sort()).toEqual(['OZO_PORT']);
  expect(env.OZO_PORT).toBe('1');
  expect(env.OZO_SETTINGS).toBe('/y');
  expect(env.AVA_PORT).toBe('1'); // the old one stays
});

test('legacy config: the old file is copied (not moved) with its permissions, once', () => {
  const home = mkdtempSync(join(tmpdir(), 'ozo-legacy-'));
  const env = {};
  mkdirSync(join(home, '.config', LEGACY), { recursive: true });
  const old = join(home, '.config', LEGACY, 'virtual.json');
  writeFileSync(old, '{"a":1}', { mode: 0o600 });
  const file = configFile('virtual.json', env, home);
  expect(file).toBe(join(home, '.config', 'ozo', 'virtual.json'));
  expect(readFileSync(file, 'utf8')).toBe('{"a":1}');
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(existsSync(old)).toBe(true);
  writeFileSync(file, '{"a":2}');
  configFile('virtual.json', env, home); // a second call never copies over the new file
  expect(readFileSync(file, 'utf8')).toBe('{"a":2}');
  expect(existsSync(configFile('none.json', env, home))).toBe(false);
});

test('legacy Keychain: the new name first, then the old one', () => {
  expect(keychainNames('ozo-twitch-stream-key')).toEqual(['ozo-twitch-stream-key', `${LEGACY}-twitch-stream-key`]);
  expect(keychainNames('viviv-records-backup')).toEqual(['viviv-records-backup']);
});

class Mem implements Storage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, v); }
}

test('legacy storage: old keys copied to ozo keys, old ones kept, newer ozo values win, runs once', () => {
  const s = new Mem();
  s.setItem(`${LEGACY}.dock.v1`, 'dock'); s.setItem(`${LEGACY}:theme`, 'dark'); s.setItem(`${LEGACY}.tier`, 'old');
  s.setItem('ozo.tier', 'new'); s.setItem(`${LEGACY}lanche`, 'not a prefix'); s.setItem('other', 'x');
  expect(migrateStorage(s)).toBe(2);
  expect(s.getItem('ozo.dock.v1')).toBe('dock');
  expect(s.getItem('ozo:theme')).toBe('dark');
  expect(s.getItem('ozo.tier')).toBe('new');
  expect(s.getItem('ozolanche')).toBeNull();
  expect(s.getItem(`${LEGACY}.dock.v1`)).toBe('dock');
  s.removeItem('ozo.dock.v1');
  expect(migrateStorage(s)).toBe(0); // already done: a key cleared on purpose stays cleared
  expect(s.getItem('ozo.dock.v1')).toBeNull();
  expect(legacyDbName('ozo.lopol')).toBe(`${LEGACY}.lopol`);
});
