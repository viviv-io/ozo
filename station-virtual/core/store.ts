// The stream list's edits (add, duplicate, remove, change) and a safe write. Pure apart from writeJson; the app checks
// each stream's fields (which themes and genres exist) with its own validate().
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Spec } from './types';

export const ID = /^[a-z0-9-]{1,24}$/;

/** The first free id from a base: base, base-2, base-3 … (kept to 24 characters). */
export function freeId(taken: readonly string[], base: string): string {
  const b = (base.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'stream').slice(0, 24);
  if (!taken.includes(b)) return b;
  const root = b.replace(/-\d+$/, '');
  for (let n = 2; n < 1000; n++) { const id = `${root.slice(0, 24 - String(n).length - 1)}-${n}`; if (!taken.includes(id)) return id; }
  throw new Error('no free id');
}

export function addSpec<S extends Spec>(list: readonly S[], s: S): S[] {
  if (!ID.test(s.id)) throw new Error('id: a-z, 0-9 and -, up to 24');
  if (list.some((x) => x.id === s.id)) throw new Error(`there is already a stream ${s.id}`);
  return [...list, s];
}
export function duplicateSpec<S extends Spec>(list: readonly S[], id: string): { list: S[]; copy: S } {
  const s = list.find((x) => x.id === id); if (!s) throw new Error(`no stream ${id}`);
  const copy = { ...s, id: freeId(list.map((x) => x.id), id) };
  const at = list.indexOf(s) + 1;
  return { list: [...list.slice(0, at), copy, ...list.slice(at)], copy };
}
export function removeSpec<S extends Spec>(list: readonly S[], id: string): S[] {
  if (!list.some((x) => x.id === id)) throw new Error(`no stream ${id}`);
  return list.filter((x) => x.id !== id);
}
/** The fields a picker may change while a stream runs. */
export const LIVE_FIELDS = ['theme', 'lockup', 'look', 'genre', 'mood', 'hide', 'folof', 'drift', 'capture'] as const;
export type LiveField = (typeof LIVE_FIELDS)[number];
export function patchSpec<S extends Spec>(list: readonly S[], id: string, patch: Partial<Record<LiveField, string | null>>): { list: S[]; next: S } {
  const s = list.find((x) => x.id === id); if (!s) throw new Error(`no stream ${id}`);
  const clean: Partial<Spec> = {};
  for (const k of LIVE_FIELDS) if (k in patch) (clean as Record<string, unknown>)[k] = patch[k] ?? null;
  const next = { ...s, ...clean } as S;
  return { list: list.map((x) => (x.id === id ? next : x)), next };
}

/** Writes JSON through a temporary file and a rename, so a reader never sees half a file. */
export function writeJson(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, file);
}
