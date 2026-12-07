// Tags and taste: the TypeScript twin of Staging/tags.py on one file, Staging/tags.json (see Staging/tags.md).
// Reading applies the overlay; writes of bans, merges, removals and additions go through tags.py (one writer, its lock).
// The look of tags (colour, glyph, family, parent) lives in the same file under "look", written here with the same lock.

import { existsSync, openSync, closeSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Source = 'measured' | 'local model' | 'pack' | 'batch' | 'catalog' | 'you' | (string & {});
export interface TagLook { color?: string; glyph?: string; family?: string; parent?: string }
export interface Overlay {
  version: number; bans: string[]; merges: Record<string, string>;
  removed: Record<string, string[]>; added: Record<string, string[]>;
  look?: Record<string, TagLook>;
  log: { at: string; op: string; tag?: string; to?: string; key?: string; look?: TagLook; was?: TagLook }[];
}

export const FAMILIES: { id: string; label: string; color: string; words: string[] }[] = [
  { id: 'character', label: 'Character', color: '#8fb3ff', words: ['dark', 'bright', 'sub-heavy', 'wide', 'mono', 'warm', 'thick', 'heavy', 'soft', 'airy', 'tight', 'loose', 'dry', 'wet', 'smooth', 'clean', 'thin'] },
  { id: 'mood', label: 'Mood', color: '#c79bff', words: ['tense', 'eerie', 'dreamy', 'mysterious', 'creepy', 'menacing', 'uplifting', 'playful', 'chaotic', 'unhinged', 'cinematic', 'dissonant', 'psychedelic'] },
  { id: 'texture', label: 'Texture', color: '#7fe0d0', words: ['static', 'fuzzy', 'zappy', 'glitch', 'glitchy', 'gritty', 'crunchy', 'dusty', 'distorted', 'noisy', 'tape', 'lo-fi', 'bitcrushed', 'metallic', 'glassy', 'resonant', 'squelchy', 'warpy', 'warped', 'evolving', 'choppy', 'grainy'] },
  { id: 'use', label: 'Use', color: '#ffc97a', words: ['drop', 'riser', 'bed', 'floor', 'build', 'intro', 'outro', 'transition', 'hook', 'impact', 'one-shot', 'stop', 'tension', 'break', 'loop'] },
  { id: 'genre', label: 'Genre', color: '#ff9fb8', words: ['halftime', 'dubstep', 'riddim', 'tearout', 'jungle', 'dnb', 'neurofunk', 'idm', 'psybass', 'experimental bass', 'ambient', 'chiptune', 'trap', 'footwork', 'techno', 'acid techno', 'deep tech', 'cyberpunk', 'darksynth', 'acid'] },
  { id: 'source', label: 'Source', color: '#b8c4a8', words: ['sub37', 'own song', 'library', 'resample', 'hardware', 'drums', 'kick', 'snare', 'hat', 'perc', 'bass', 'vocal', 'fx'] },
];
/** The glyph set: simple line icons drawn for ozo (keys of GLYPHS in the UI). */
export const GLYPH_IDS = ['dot', 'spark', 'wave', 'saw', 'square', 'noise', 'drop', 'rise', 'fall', 'ring', 'grid', 'shard', 'moon', 'sun', 'eye', 'bolt', 'tape', 'glitch', 'floor', 'star'];
const DEFAULT_GLYPH: Record<string, string> = {
  dark: 'moon', bright: 'sun', 'sub-heavy': 'floor', wide: 'ring', static: 'noise', fuzzy: 'noise', zappy: 'bolt', glitch: 'glitch', glitchy: 'glitch',
  tape: 'tape', drop: 'drop', riser: 'rise', build: 'rise', stop: 'fall', bed: 'floor', floor: 'floor', tense: 'eye', eerie: 'eye', acid: 'saw', sub37: 'saw', loop: 'ring',
};

import { STAGING } from '../library';
const FILE = () => process.env.TAGS_FILE ?? join(STAGING, 'tags.json');
const EMPTY: Overlay = { version: 1, bans: [], merges: {}, removed: {}, added: {}, log: [] };

export function load(): Overlay {
  try { return { ...EMPTY, ...JSON.parse(readFileSync(FILE(), 'utf8')) }; } catch { return { ...EMPTY }; }
}

const STRIP = ' \t\r\n.,;:!?"\'`()[]{}<>*_/\\|~-–—‘’“”';
export function normalize(t: string): string {
  let s = String(t).toLowerCase().replace(/\s+/g, ' ');
  let a = 0, b = s.length;
  while (a < b && STRIP.includes(s[a])) a++;
  while (b > a && STRIP.includes(s[b - 1])) b--;
  return s.slice(a, b);
}
export function resolve(t: string, d: Overlay): string {
  const seen = new Set<string>();
  while (d.merges[t] && !seen.has(t)) { seen.add(t); t = d.merges[t]; }
  return t;
}

/** The overlay applied to one item's raw tags (same steps as tags.py apply). */
export function apply(key: string, raw: [string, Source][], d: Overlay = load()): [string, Source][] {
  const bans = new Set(d.bans), out: [string, Source][] = [], seen = new Set<string>();
  const removed = new Set((d.removed[key] ?? []).map((t) => resolve(normalize(t), d)));
  for (const [t0, src] of raw) {
    const n = normalize(t0); if (!n) continue;
    const t = resolve(n, d);
    if (bans.has(t) || seen.has(t) || removed.has(t)) continue;
    seen.add(t); out.push([t, src]);
  }
  for (const t0 of d.added[key] ?? []) {
    const t = resolve(normalize(t0), d);
    if (!t || bans.has(t) || seen.has(t)) continue;
    seen.add(t); out.push([t, 'you']);
  }
  return out;
}

export function familyOf(tag: string, d: Overlay = load()): string {
  const l = d.look?.[tag];
  if (l?.family) return l.family;
  if (l?.parent) return familyOf(l.parent, d);
  if (/\d+\s?bpm$/.test(tag)) return 'source';
  return FAMILIES.find((f) => f.words.includes(tag))?.id ?? 'other';
}
export function lookOf(tag: string, d: Overlay = load()): Required<Pick<TagLook, 'color' | 'glyph' | 'family'>> & TagLook {
  const l = d.look?.[tag] ?? {};
  const family = familyOf(tag, d);
  return { ...l, family, color: l.color ?? FAMILIES.find((f) => f.id === family)?.color ?? '#9aa0a6', glyph: l.glyph ?? DEFAULT_GLYPH[tag] ?? 'dot' };
}

function locked<T>(f: (d: Overlay) => T): T {
  const lock = FILE() + '.lock';
  for (let i = 0; ; i++) {
    try { closeSync(openSync(lock, 'wx')); break; } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 30_000) { unlinkSync(lock); continue; } } catch { /* gone */ }
      if (i > 200) throw new Error('tags.json is locked');
      Bun.sleepSync(25);
    }
  }
  try {
    const d = load();
    const r = f(d);
    const tmp = FILE() + '.tmp-' + process.pid;
    writeFileSync(tmp, JSON.stringify(d, null, 1) + '\n');
    renameSync(tmp, FILE());
    return r;
  } finally { try { unlinkSync(lock); } catch { /* */ } }
}

const now = () => new Date().toLocaleString('sv-SE').replace(' ', 'T');
/** Colour, glyph, family or parent for a tag. Logged with what it was, so it can be undone. */
export function setLook(tag: string, look: TagLook) {
  const t = normalize(tag);
  return locked((d) => {
    d.look ??= {};
    const was = { ...(d.look[t] ?? {}) };
    const next = { ...was, ...look };
    for (const k of Object.keys(next) as (keyof TagLook)[]) if (!next[k]) delete next[k];
    if (next.parent && resolve(next.parent, d) === t) throw new Error('a tag cannot be its own parent');
    d.look[t] = next;
    const e = { at: now(), op: 'look', tag: t, look, was };
    d.log.push(e);
    return e;
  });
}

import { settings } from '../settings';
const PY = settings().python;
/** Bans, merges, removals and additions: through tags.py so there is one writer. */
export function py(args: string[]): unknown {
  const r = Bun.spawnSync([PY, 'tags.py', ...args, '--json'], { cwd: STAGING, env: { ...process.env, ...(process.env.TAGS_FILE ? { TAGS_FILE: process.env.TAGS_FILE } : {}) } });
  const out = r.stdout.toString().trim().split('\n').pop() ?? '';
  let j: { ok?: boolean; error?: string } = {};
  try { j = JSON.parse(out); } catch { throw new Error(r.stderr.toString() || out || 'tags.py failed'); }
  if (j.ok === false || r.exitCode !== 0) throw new Error(j.error ?? 'tags.py failed');
  return j;
}

/** The inverse of the last logged change (ban <-> unban, merge <-> unmerge, remove <-> add, look -> what it was). */
export function undo(): unknown {
  const d = load();
  const e = [...d.log].reverse().find((x) => !('undone' in x));
  if (!e) throw new Error('nothing to undo');
  switch (e.op) {
    case 'ban': return py(['unban', e.tag!]);
    case 'unban': return py(['ban', e.tag!]);
    case 'merge': return py(['unmerge', e.tag!]);
    case 'remove': return py(['add', e.key!, e.tag!]);
    case 'add': return py(['remove', e.key!, e.tag!]);
    case 'look': return locked((o) => { o.look ??= {}; o.look[e.tag!] = e.was ?? {}; o.log.push({ at: now(), op: 'look', tag: e.tag, look: e.was, was: e.look }); return { ok: true }; });
    default: throw new Error(`can't undo ${e.op}`);
  }
}
