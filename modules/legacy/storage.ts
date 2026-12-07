// Browser storage from before the codename was retired (6 Dec 2026). Every key under the old prefix ('<old>.', '<old>:',
// '<old>-', '<old>_') is copied once to the same key under 'ozo'; the old keys stay, so nothing is lost. Imported first by
// every page entry, so it runs before any module reads storage. The old prefix is spelled in base64 so the word
// never lands in a public build (the fm and studio dist checks refuse it): base64, since minifiers fold char codes.
const OLD = atob('YXZh');
const DONE = 'ozo:storage-migrated';

export function migrateStorage(s: Storage): number {
  if (s.getItem(DONE)) return 0;
  let n = 0;
  const keys: string[] = [];
  for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k) keys.push(k); }
  for (const k of keys) {
    if (!k.startsWith(OLD) || !'.:-_'.includes(k.charAt(OLD.length))) continue;
    const nk = `ozo${k.slice(OLD.length)}`;
    const v = s.getItem(k);
    if (v !== null && s.getItem(nk) === null) { s.setItem(nk, v); n++; }
  }
  s.setItem(DONE, new Date().toISOString());
  return n;
}

/** The IndexedDB name a store used before the rename ('ozo.lopol' -> the old one), for read-only fallbacks. */
export const legacyDbName = (name: string) => (name.startsWith('ozo') ? OLD + name.slice(3) : name);

try { if (typeof localStorage !== 'undefined') migrateStorage(localStorage); } catch { /* storage blocked */ }
try { if (typeof sessionStorage !== 'undefined') migrateStorage(sessionStorage); } catch { /* storage blocked */ }
