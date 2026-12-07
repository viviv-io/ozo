// Sampler kits and the pool list, as plain data. A kit names its sounds by id (vt ids, or stg ids when staged items
// were included) and keeps the engine's settings; it never holds audio, so saving or sharing a kit copies no sound.
import type { Zone } from './dsp';

/** One sound the sampler may list: an approved Pool item, or a staged one when "include staged" is on. */
export interface PoolItem {
  /** vt-… for the Pool, stg-… for staging. */
  id: string;
  name: string;
  kind: string;
  tags: string[];
  moods: string[];
  bpm: number | null;
  key: string;
  seconds: number | null;
  /** True for Pool items the owner approved; false for staged items (shown with their stg id). */
  approved: boolean;
}

/** The rows the sound list carries before filtering: the library's Sound model (pool and staging sources). */
export interface SourceRow { id: string; pool: string; status: string; name: string; kind: string; tags: string[]; bpm: number | null; key: string; seconds: number | null }

/** Approved Pool items only, unless staged items are asked for; then waiting staged items too (never rejected ones). */
export function listable(rows: readonly SourceRow[], includeStaged = false, moodWords: ReadonlySet<string> = new Set()): PoolItem[] {
  const out: PoolItem[] = [];
  for (const r of rows) {
    const pool = r.pool === 'pool' && /^vt-/.test(r.id) && (r.status === 'approved' || r.status === '');
    const staged = includeStaged && r.pool === 'staging' && /^stg-\d+$/.test(r.id) && r.status === 'waiting';
    if (!pool && !staged) continue;
    out.push({ id: r.id, name: r.name, kind: r.kind, tags: r.tags, moods: r.tags.filter((t) => moodWords.has(t)), bpm: r.bpm, key: r.key, seconds: r.seconds, approved: pool });
  }
  return out;
}

/** Search across id, name, kind and tags; every word must match somewhere. */
export function search(items: readonly PoolItem[], q: string, kind = '', tags: readonly string[] = []): PoolItem[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((it) => {
    if (kind && it.kind !== kind) return false;
    if (tags.length && !tags.every((t) => it.tags.includes(t))) return false;
    const hay = `${it.id} ${it.name} ${it.kind} ${it.tags.join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export interface KitSound { id: string; root: number; rootFrom: string; slices?: number[] }

export interface Kit {
  format: 'ozo-sampler-kit';
  version: 1;
  name: string;
  saved: string;
  /** Every sound by id, with the root it plays at and, for loops, the slice points (frames). */
  sounds: KitSound[];
  zones: Zone[];
  /** The sound the Slices mode cuts up. */
  sliceSound: string | null;
  /** Engine values by param id (only numbers). */
  params: Record<string, number>;
}

export const SOUND_ID = /^(vt-[a-z]+-\d{4}|stg-\d{4,})$/;
const MAX_BYTES = 256 * 1024;

/** A file-safe kit name: letters, digits, spaces, dashes and underscores, at most 60 characters. */
export const kitSlug = (name: string): string => name.replace(/[^\w \-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

/**
 * Checks a kit before it is saved or loaded: the known fields only, ids that look like vt or stg ids, numbers that are
 * numbers. Anything else (audio data, paths, extra fields) is refused, so a kit can't carry sound or private paths.
 */
export function validateKit(k: unknown): Kit {
  if (JSON.stringify(k ?? null).length > MAX_BYTES) throw new Error('kit too big');
  const o = k as Record<string, unknown>;
  if (!o || typeof o !== 'object' || o.format !== 'ozo-sampler-kit' || o.version !== 1) throw new Error('not a sampler kit');
  const allowed = new Set(['format', 'version', 'name', 'saved', 'sounds', 'zones', 'sliceSound', 'params']);
  for (const key of Object.keys(o)) if (!allowed.has(key)) throw new Error(`unknown field ${key}`);
  const name = kitSlug(String(o.name ?? ''));
  if (!name) throw new Error('kit needs a name');
  const num = (v: unknown, what: string) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} is not a number`); return v; };
  const id = (v: unknown) => { if (typeof v !== 'string' || !SOUND_ID.test(v)) throw new Error(`bad sound id ${String(v)}`); return v; };
  if (!Array.isArray(o.sounds) || !Array.isArray(o.zones)) throw new Error('sounds and zones are lists');
  const sounds: KitSound[] = o.sounds.map((s: Record<string, unknown>) => ({
    id: id(s.id), root: num(s.root, 'root'), rootFrom: String(s.rootFrom ?? 'manual').slice(0, 12),
    ...(s.slices !== undefined ? { slices: (s.slices as unknown[]).slice(0, 128).map((x) => num(x, 'slice')) } : {}),
  }));
  const zones: Zone[] = o.zones.slice(0, 128).map((z: Record<string, unknown>) => ({
    sound: id(z.sound), lo: num(z.lo, 'lo'), hi: num(z.hi, 'hi'), root: num(z.root, 'root'), velLo: num(z.velLo, 'velLo'), velHi: num(z.velHi, 'velHi'),
  }));
  const params: Record<string, number> = {};
  for (const [k2, v] of Object.entries((o.params ?? {}) as Record<string, unknown>)) {
    if (!/^[a-z][\w.]{0,30}$/i.test(k2)) throw new Error(`bad param ${k2}`);
    params[k2] = num(v, k2);
  }
  return { format: 'ozo-sampler-kit', version: 1, name, saved: String(o.saved ?? '').slice(0, 32), sounds, zones, sliceSound: o.sliceSound == null ? null : id(o.sliceSound), params };
}

/** Sound ids a kit uses that are staged (not approved): shown on the page so it's clear what isn't in the Pool. */
export const stagedIn = (k: Kit): string[] => [...new Set([...k.sounds.map((s) => s.id), ...k.zones.map((z) => z.sound)].filter((x) => x.startsWith('stg-')))];
