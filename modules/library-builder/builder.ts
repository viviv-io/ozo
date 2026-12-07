// bilib in the browser: runs a plan (render on the audio thread, finish in a Worker), keeps what it made in
// IndexedDB so the library survives a reload, brings captures in tagged, exports packs (folder or zip), and on the
// dev server sends a batch to Staging. Small batches by default: the machine is often busy.
import { measure, tagsFrom } from './measure';
import { blocked, makeKit, packFiles, zip, type PackMeta } from './pack';
import { noteName, OWN_ENGINES } from './plan';
import { sha256 } from './post';
import { SR, renderRaw } from './render';
import type { BuiltItem, Category, ItemSpec, Kit, Sidecar } from './types';

export interface Progress { done: number; total: number; current: string; failed: { name: string; error: string }[] }

// ---------- running a batch ----------

let worker: Worker | null = null;
const waiting = new Map<number, { ok: (b: BuiltItem) => void; no: (e: Error) => void }>();
let jobN = 0;
function pool(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ n: number; item?: BuiltItem; error?: string }>) => {
    const w = waiting.get(e.data.n);
    waiting.delete(e.data.n);
    if (!w) return;
    if (e.data.item) w.ok(e.data.item); else w.no(new Error(e.data.error ?? 'worker failed'));
  };
  return worker;
}

/** Render, finish and keep one spec. */
export async function makeItem(spec: ItemSpec): Promise<BuiltItem> {
  const raw = await renderRaw(spec);
  const n = ++jobN;
  return new Promise((ok, no) => {
    waiting.set(n, { ok, no });
    pool().postMessage({ n, spec, left: raw.left, right: raw.right, sampleRate: raw.sampleRate, createdAt: new Date().toISOString() }, [raw.left.buffer, raw.right.buffer]);
  });
}

/** Every spec in turn; stops between items when `signal` aborts. Each finished item is saved and reported. */
export async function runBatch(specs: readonly ItemSpec[], o: { signal?: AbortSignal; onProgress?: (p: Progress) => void; onItem?: (b: BuiltItem) => void } = {}): Promise<BuiltItem[]> {
  const out: BuiltItem[] = [];
  const p: Progress = { done: 0, total: specs.length, current: '', failed: [] };
  for (const s of specs) {
    if (o.signal?.aborted) break;
    p.current = s.name; o.onProgress?.({ ...p });
    try {
      const b = await makeItem(s);
      await save(b);
      out.push(b); o.onItem?.(b);
    } catch (e) { p.failed.push({ name: s.name, error: e instanceof Error ? e.message : String(e) }); }
    p.done++; o.onProgress?.({ ...p, current: '' });
  }
  return out;
}

/** vovov's style ids, for the planner (loaded on demand: the style table is big). */
export async function voxStyleIds(): Promise<string[]> {
  const { STYLES } = await import('../vox/data.gen');
  return STYLES.map((s: { id: string }) => s.id);
}

// ---------- the store (IndexedDB) ----------

const DB = 'ozo-bilib', STORE = 'items';
function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'spec.id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, no) => { const r = f(d.transaction(STORE, mode).objectStore(STORE)); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}
export const save = (b: BuiltItem) => tx('readwrite', (s) => s.put(b));
export const loadAll = () => tx<BuiltItem[]>('readonly', (s) => s.getAll() as IDBRequest<BuiltItem[]>);
/** Forget items from this browser's list (the files you exported or staged stay where they are). */
export const forget = (ids: readonly string[]) => Promise.all(ids.map((id) => tx('readwrite', (s) => s.delete(id))));

// ---------- captures flow in ----------

interface SoundRow { id: string; path: string; name: string; pool: string; tags: string[]; bpm: number | null; key: string }

/** A capture's category from what it measures (and its sidecar's tempo). */
export function guessCategory(m: ReturnType<typeof measure>, tempo: number | null): Category {
  if (tempo && m.seconds > 1.5 && m.onsets >= 4) return m.pitchHz ? 'loop' : 'drum-loop';
  if (!m.pitchHz && m.seconds < 1.5) return 'drum-hit';
  if (m.seconds > 5) return 'texture';
  if (m.pitchHz && m.pitchHz < 160) return 'bass';
  return 'lead';
}

/** Captures (the Captures folder the Keep button fills, and on the dev server Staging rows tagged capture) as items:
 *  decoded, measured and tagged like generated ones; their sidecar's engine, preset, key and tempo are kept. */
export async function importCaptures(limit = 24): Promise<BuiltItem[]> {
  const r = await fetch('/api/sounds?sources=root:captures,staging').then((x) => x.json()).catch(() => ({ sounds: [] })) as { sounds: SoundRow[] };
  const rows = r.sounds.filter((s) => s.path.startsWith('root:captures/') || s.tags.includes('capture')).filter((s) => /\.wav$/i.test(s.path)).slice(-limit);
  const out: BuiltItem[] = [];
  const dec = new OfflineAudioContext(2, 1, SR);
  for (const row of rows) {
    try {
      const bytes = new Uint8Array(await (await fetch(`/api/audio?p=${encodeURIComponent(row.path)}`)).arrayBuffer());
      const buf = await dec.decodeAudioData(bytes.slice().buffer);
      const a = { left: buf.getChannelData(0), right: buf.getChannelData(buf.numberOfChannels > 1 ? 1 : 0), sampleRate: buf.sampleRate };
      const side = await fetch(`/api/audio?p=${encodeURIComponent(row.path.replace(/\.wav$/i, '.json'))}`).then((x) => (x.ok ? x.json() : {})).catch(() => ({})) as { source?: { id?: string; name?: string }; preset?: string; tempo?: number; key?: string; tags?: string[]; genre?: string };
      const m = measure(a);
      const tempo = side.tempo ?? row.bpm ?? null;
      const category = guessCategory(m, tempo);
      const engine = side.source?.id ?? '';
      const spec: ItemSpec = {
        id: `cap-${(await sha256(bytes)).slice(0, 10)}`, category, genre: side.genre ?? '', engine, engineName: OWN_ENGINES[engine] ?? side.source?.name ?? 'capture',
        preset: side.preset ?? '', seed: 0, key: side.key ?? row.key ?? '', rootNote: m.midi != null ? Math.round(m.midi) : null, tempo, bars: null, notes: [],
        seconds: m.seconds, finish: 'oneshot', vary: 0, name: row.name, tags: ['capture', ...(side.tags ?? row.tags ?? [])],
      };
      const tags = tagsFrom(m, spec);
      const sidecar: Sidecar = {
        kind: 'ozo-library-item', version: 1, app: 'ozo', builder: 'bilib', id: spec.id, name: spec.name, category, engine, engineName: spec.engineName, preset: spec.preset,
        seed: 0, vary: 0, key: spec.key, rootNote: spec.rootNote, noteName: spec.rootNote != null ? noteName(spec.rootNote) : null, tempo, bars: null, genre: spec.genre, tags,
        loudness: { lufs: m.lufs, peakDb: m.peakDb }, measure: m,
        provenance: { madeWith: [`ozo capture of ${spec.engineName}`], sources: [], spec, licence: 'Your own capture from ozo.', createdAt: new Date().toISOString() },
      };
      const b: BuiltItem = { spec, measure: m, tags, wav: bytes, mid: null, sidecar, hash: await sha256(bytes) };
      await save(b); out.push(b);
    } catch { /* not decodable: skip */ }
  }
  return out;
}

// ---------- export ----------

/** The never-distribute globs (dev server; empty elsewhere). */
async function globs(): Promise<string[]> {
  try { return ((await fetch('/api/library-builder/never').then((r) => r.json())) as { globs: string[] }).globs ?? []; } catch { return []; }
}

export async function packOf(items: readonly BuiltItem[], kits: readonly Kit[], meta: PackMeta) {
  const files = packFiles(items, kits, meta);
  const g = await globs();
  const bad = files.filter((f) => blocked(f.path, g));
  if (bad.length) throw new Error(`refused: ${bad.length} file(s) match never-distribute (${bad[0]!.path})`);
  return files;
}

export async function downloadZip(items: readonly BuiltItem[], kits: readonly Kit[], meta: PackMeta): Promise<number> {
  const z = zip(await packOf(items, kits, meta));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([z as Uint8Array<ArrayBuffer>], { type: 'application/zip' }));
  a.download = `${meta.title}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  return z.length;
}

/** Write the pack into a folder you pick (File System Access API; Chromium). */
export async function exportFolder(items: readonly BuiltItem[], kits: readonly Kit[], meta: PackMeta): Promise<number> {
  const pick = (window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  if (!pick) throw new Error('this browser can only download a zip');
  const root = await pick({ mode: 'readwrite' });
  const files = await packOf(items, kits, meta);
  for (const f of files) {
    const parts = f.path.split('/');
    let dir = root;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const h = await dir.getFileHandle(parts.at(-1)!, { create: true });
    const w = await h.createWritable();
    await w.write(f.bytes as Uint8Array<ArrayBuffer>); await w.close();
  }
  return files.length;
}

export { makeKit };

// ---------- dev: Staging ----------

/** Send items to Staging as one batch (dev server: stage.py add, kind sound, why "starter library <genre>"). */
export async function stageBatch(items: readonly BuiltItem[], batch: string): Promise<{ staged: { id: string; stg: string }[]; failed: string[] }> {
  const staged: { id: string; stg: string }[] = [], failed: string[] = [];
  for (const b of items) {
    const f = new FormData();
    f.append('file', new Blob([b.wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }), 'item.wav');
    if (b.mid) f.append('file', new Blob([b.mid as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }), 'item.mid');
    f.append('file', new Blob([JSON.stringify(b.sidecar)], { type: 'application/json' }), 'item.json');
    f.append('info', JSON.stringify({ batch, name: b.spec.name, genre: b.spec.genre, engine: b.spec.engineName, tags: b.tags, tempo: b.spec.tempo, key: b.spec.key }));
    const r = await fetch('/api/library-builder/stage', { method: 'POST', body: f });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.id) staged.push({ id: b.spec.id, stg: j.id }); else failed.push(`${b.spec.name}: ${j.error ?? r.status}`);
  }
  return { staged, failed };
}

/** Names from the local model (checked on the server and again here). */
export async function modelNames(items: readonly BuiltItem[]): Promise<{ names: Record<string, string>; host: string; error?: string }> {
  const { nameItems } = await import('./names');
  const r = await fetch('/api/library-builder/names', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: nameItems(items) }) });
  return r.json();
}

// ---------- drag out ----------

/** The drag format other ozo pages read (Keys, lupul, the Playground, Generate): application/x-ozo-sound, JSON. */
export const DRAG_TYPE = 'application/x-ozo-sound';
export interface OzoDrag { name: string; url: string; midiUrl: string | null; category: Category; engine: string; preset: string; rootNote: number | null; tempo: number | null; key: string; tags: string[] }

const urls = new Map<string, { wav: string; mid: string | null }>();
export function urlsOf(b: BuiltItem) {
  let u = urls.get(b.spec.id);
  if (!u) {
    u = { wav: URL.createObjectURL(new Blob([b.wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' })), mid: b.mid ? URL.createObjectURL(new Blob([b.mid as Uint8Array<ArrayBuffer>], { type: 'audio/midi' })) : null };
    urls.set(b.spec.id, u);
  }
  return u;
}
/** Fill a dragstart: the ozo payload, a DownloadURL (drop on Finder or a DAW to get the WAV) and the name. */
export function dragItem(e: DragEvent | { dataTransfer: DataTransfer | null }, b: BuiltItem): void {
  const dt = e.dataTransfer;
  if (!dt) return;
  const u = urlsOf(b);
  const payload: OzoDrag = { name: b.spec.name, url: u.wav, midiUrl: u.mid, category: b.spec.category, engine: b.spec.engine, preset: b.spec.preset, rootNote: b.spec.rootNote, tempo: b.spec.tempo, key: b.spec.key, tags: b.tags };
  dt.effectAllowed = 'copy';
  dt.setData(DRAG_TYPE, JSON.stringify(payload));
  dt.setData('DownloadURL', `audio/wav:${b.spec.name}.wav:${new URL(u.wav, location.href).href}`);
  dt.setData('text/plain', b.spec.name);
}
/** For drop targets: the ozo sound in a drop, or null. */
export function readDrag(dt: DataTransfer | null): OzoDrag | null {
  try { const s = dt?.getData(DRAG_TYPE); return s ? (JSON.parse(s) as OzoDrag) : null; } catch { return null; }
}
