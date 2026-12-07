// bilib's pack export: a folder layout (one folder per category, WAV + .mid + .json per item, kits, a readme, a
// licence and a manifest) and a zip of it (stored, no compression: WAVs barely shrink and storing keeps it fast).
// Nothing but built items goes in; paths matching the project's never-distribute globs are refused.
import { CATEGORY_FOLDER, CATEGORY_LABEL, type BuiltItem, type Kit } from './types';
import { LICENCE_LINE } from './post';

export interface PackFile { path: string; bytes: Uint8Array }
export interface PackMeta { title: string; key: string; genres: string[]; tempo: [number, number]; seed: number; size: string; createdAt: string; owner?: string }

const enc = new TextEncoder();
/** A safe file name: letters, digits, spaces, dots, dashes, #; at most 90 characters. */
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} #._()-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'item';

/** The stem of an item's files: its name, then the first 6 of its id (names repeat across variations). */
export const stemOf = (b: Pick<BuiltItem, 'spec'>) => `${safeName(b.spec.name)} ${b.spec.id.slice(0, 6)}`;

export function readme(m: PackMeta, items: readonly BuiltItem[], kits: readonly Kit[]): string {
  const by = new Map<string, number>();
  for (const b of items) by.set(b.spec.category, (by.get(b.spec.category) ?? 0) + 1);
  const engines = [...new Set(items.map((b) => b.spec.engineName))].sort();
  return [
    `# ${m.title}`, '',
    `${items.length} sounds in ${m.key}, ${m.tempo[0]} to ${m.tempo[1]} BPM, for ${m.genres.join(', ')}. Made on ${m.createdAt.slice(0, 10)} with ozo's library builder (bilib), seed ${m.seed}, size ${m.size}.`, '',
    '## What is in it', '',
    ...[...by].map(([c, n]) => `- ${CATEGORY_LABEL[c as keyof typeof CATEGORY_LABEL]}: ${n} (${CATEGORY_FOLDER[c as keyof typeof CATEGORY_FOLDER]}/)`),
    ...(kits.length ? [`- Kits: ${kits.length} (Kits/, each a kit.json mapping notes to files)`] : []), '',
    '## How it was made', '',
    `Every sound was rendered by ozo's own engines: ${engines.join(', ')}. No samples, loops or presets from anyone else went in.`,
    'Each WAV has a .json beside it with the engine, preset, seed, key, tempo, tags, loudness and the full recipe, so it can be made again exactly; loops and pitched sounds have a .mid of what was played.',
    'Loops are cut to exact bars at their tempo (in the file name) and loop without a gap. One-shots carry their root note in the name and the .json.', '',
    '## Licence', '', 'See LICENCE.txt.', '',
  ].join('\n');
}

export function licence(m: PackMeta): string {
  return [
    `${m.title}`, '',
    `These sounds are your own. They were generated on your machine by ozo from its own synthesis engines, with no third-party audio.`,
    `You may use, change, sell and release them in your music and your sound packs, royalty free, with no credit required.`,
    `${m.owner ? `Made by ${m.owner} with ozo.` : 'Made with ozo.'}`, '', LICENCE_LINE, '',
  ].join('\n');
}

/** Every file of the pack, under one top folder. */
export function packFiles(items: readonly BuiltItem[], kits: readonly Kit[], m: PackMeta): PackFile[] {
  const top = safeName(m.title);
  const out: PackFile[] = [];
  const used = new Set<string>();
  const where = new Map<string, string>();
  for (const b of items) {
    let stem = `${top}/${CATEGORY_FOLDER[b.spec.category]}/${stemOf(b)}`;
    for (let k = 2; used.has(stem); k++) stem = `${top}/${CATEGORY_FOLDER[b.spec.category]}/${stemOf(b)} ${k}`;
    used.add(stem);
    where.set(b.spec.id, stem.slice(top.length + 1));
    out.push({ path: `${stem}.wav`, bytes: b.wav });
    if (b.mid) out.push({ path: `${stem}.mid`, bytes: b.mid });
    out.push({ path: `${stem}.json`, bytes: enc.encode(JSON.stringify(b.sidecar, null, 2)) });
  }
  for (const k of kits) {
    const kit = { kind: 'ozo-kit', version: 1, name: k.name, slots: k.slots.map((s) => ({ note: s.note, name: s.name, file: `../../${where.get(s.item) ?? ''}.wav`, item: s.item })) };
    out.push({ path: `${top}/Kits/${safeName(k.name)}/kit.json`, bytes: enc.encode(JSON.stringify(kit, null, 2)) });
  }
  const manifest = { kind: 'ozo-pack', version: 1, ...m, items: items.map((b) => ({ id: b.spec.id, file: `${where.get(b.spec.id)}.wav`, category: b.spec.category, engine: b.spec.engineName, preset: b.spec.preset, seed: b.spec.seed, key: b.spec.key, tempo: b.spec.tempo, tags: b.tags, lufs: b.measure.lufs, sha256: b.hash })) };
  out.push({ path: `${top}/manifest.json`, bytes: enc.encode(JSON.stringify(manifest, null, 2)) });
  out.push({ path: `${top}/README.md`, bytes: enc.encode(readme(m, items, kits)) });
  out.push({ path: `${top}/LICENCE.txt`, bytes: enc.encode(licence(m)) });
  return out;
}

/** "Make a kit from these": drums on their GM notes, the rest across the keys from C3 in the order given. */
export function makeKit(name: string, items: readonly BuiltItem[]): Kit {
  const taken = new Set<number>();
  const slots = items.map((b) => {
    let note = b.spec.category === 'drum-hit' ? b.spec.notes[0]?.note ?? 36 : 48;
    while (taken.has(note)) note++;
    taken.add(note);
    return { note, item: b.spec.id, name: b.spec.name };
  });
  return { name, slots: slots.sort((a, b) => a.note - b.note) };
}

// ---------- never-distribute ----------

/** The globs of the project's Docs/never-distribute.txt (one per line, reason after ' # ', a tab or ' | '). */
export function parseNeverDistribute(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split(/ # |\t| \| /)[0]!.trim()).filter(Boolean);
}
const globRe = (g: string) => new RegExp(`(^|/)${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\u0000/g, '.*')}(/.*)?$`, 'i');
/** True if a pack path matches any glob (fnmatch-style, '*' crosses folders, case ignored, anything under it). */
export function blocked(path: string, globs: readonly string[]): boolean {
  return globs.some((g) => globRe(g.replace(/^~\//, '')).test(path));
}

// ---------- zip ----------

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** A zip of the files, stored (method 0), UTF-8 names, fixed timestamp (so the same pack zips to the same bytes). */
export function zip(files: readonly PackFile[]): Uint8Array {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;
  for (const f of files) {
    const name = enc.encode(f.path), crc = crc32(f.bytes), size = f.bytes.length;
    const h = new Uint8Array(30 + name.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
    v.setUint16(10, DOS_TIME, true); v.setUint16(12, DOS_DATE, true); v.setUint32(14, crc, true); v.setUint32(18, size, true); v.setUint32(22, size, true);
    v.setUint16(26, name.length, true); v.setUint16(28, 0, true); h.set(name, 30);
    const c = new Uint8Array(46 + name.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true); w.setUint16(10, 0, true);
    w.setUint16(12, DOS_TIME, true); w.setUint16(14, DOS_DATE, true); w.setUint32(16, crc, true); w.setUint32(20, size, true); w.setUint32(24, size, true);
    w.setUint16(28, name.length, true); w.setUint32(42, offset, true); c.set(name, 46);
    parts.push(h, f.bytes); central.push(c);
    offset += h.length + size;
  }
  if (offset > 0xfffffff0) throw new Error('pack too big for one zip (4 GB); export the folder instead');
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}
